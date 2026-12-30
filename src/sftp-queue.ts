import { lanRequest } from './lan-api';
import { downloadBlob } from './files';
import {
  BrowserSite,
  browserFileError,
  webFileLimit,
  HostDiskSite,
  SharedSite,
  childPath,
  validName,
  webDownload,
  webUpload,
  type Entry,
  type Side,
  type Site,
} from './sftp-sites';

export type Decision = { action: 'skip' | 'overwrite' | 'rename'; name?: string; all?: boolean };
type TransferNotice = {
  outcome: 'completed-with-warning' | 'needs-review';
  message: string;
  destination: string;
  backupPath: string;
};
function transferNotice(value: unknown): TransferNotice | undefined {
  const result = value as Partial<TransferNotice> | null;
  if (
    (result?.outcome === 'completed-with-warning' || result?.outcome === 'needs-review') &&
    typeof result.message === 'string' &&
    typeof result.destination === 'string' &&
    typeof result.backupPath === 'string'
  ) {
    return {
      outcome: result.outcome,
      message: result.message,
      destination: result.destination,
      backupPath: result.backupPath,
    };
  }
}
type State = 'review' | 'held' | 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';
export type Job = {
  browserDownload?: string;
  browserTarget?: string;
  origin?: string;
  id: number;
  side: Side;
  source: Entry;
  from: string;
  to: string;
  state: State;
  bytes: number;
  total: number;
  current: string;
  count: number;
  files: number;
  skipped: number;
  speed: number;
  fileBytes: number;
  fileSize: number;
  error: string;
  notices?: TransferNotice[];
};
type Part = { entry: Entry; parent: string; relative: string; parentRelative: string };
type Active = { job: Job; controller: AbortController; transferId?: string; single: boolean };
type PortalSite = BrowserSite | SharedSite | HostDiskSite;

export class SftpQueue {
  jobs: Job[] = [];
  paused = false;
  private sequence = 0;
  private active?: Active;
  private parked?: { task: Active; resume: () => void };
  private disposed = false;
  private contexts = new Map<number, PortalSite | undefined>();
  private completed = new Map<number, Set<string>>();
  private id = '';
  private sites!: Record<Side, Site>;
  constructor(
    private changed: () => void,
    private refresh: (side: Side) => void,
    private conflict: (name: string, signal: AbortSignal, target: string) => Promise<Decision>,
  ) {}

  add(side: Side, entries: Entry[], from: string, to: string, hold: boolean, browser?: PortalSite) {
    const jobs = entries
      .filter((entry) => entry.kind !== 'other')
      .map((source) => ({
        id: ++this.sequence,
        browserTarget: side === 'remote' && browser instanceof BrowserSite
          ? browser.root ? browser.root.name + (to === '/' ? '' : to)
            : '浏览器下载位置' + (source.kind === 'directory' ? '（ZIP）' : '')
          : undefined,
        origin: source.preview
          ? '差异预演'
          : browser instanceof SharedSite
            ? '共享主机 · ' + browser.source.share + ' / ' + browser.source.label
            : browser instanceof HostDiskSite ? '共享主机磁盘' : browser ? '我的设备' : undefined,
        side,
        source,
        from: source.preview?.from ?? from,
        to: source.preview?.to ?? to,
        state: (hold ? 'held' : 'waiting') as State,
        bytes: 0,
        total: source.size || 0,
        current: '',
        count: 0,
        files: 0,
        skipped: 0,
        speed: 0,
        fileBytes: 0,
        fileSize: 0,
        error: '',
      }));
    for (const job of jobs) this.contexts.set(job.id, browser);
    this.jobs.push(...jobs);
    this.changed();
    void this.pump();
  }
  get retryingWhilePaused() {
    return !!this.active?.single;
  }
  process(includeHeld = true) {
    if (this.retryingWhilePaused) return;
    this.paused = false;
    if (includeHeld) for (const job of this.jobs) if (job.state === 'held') job.state = 'waiting';
    this.changed();
    void this.pump();
  }
  pause() {
    this.paused = true;
    this.changed();
  }
  cancel(job: Job) {
    if (this.parked?.task.job === job) {
      this.parked.task.controller.abort();
      this.parked.resume();
      this.parked = undefined;
      job.state = 'running';
    } else if (this.active?.job === job) {
      this.active.controller.abort();
      if (this.active.transferId)
        void lanRequest('file-cancel', { id: this.id, transferId: this.active.transferId }).catch(() => {});
    } else job.state = 'cancelled';
    this.changed();
  }
  replacePreview(job: Job, source: Entry) {
    const ref = source.preview;
    if (!ref || !job.source.preview || !['failed', 'cancelled'].includes(job.state)) return;
    this.completed.delete(job.id);
    Object.assign(job, {
      source,
      from: ref.from,
      to: ref.to,
      state: 'held',
      total: source.size || 0,
      bytes: 0,
      error: '',
      current: '',
      skipped: 0,
      count: 0,
    });
    this.changed();
  }
  retry(job: Job) {
    if (job.source.preview || !this.jobs.includes(job) || !['failed', 'cancelled'].includes(job.state)) return;
    void this.pump(job);
  }
  clear(states: State[]) {
    for (const job of this.jobs.filter((job) => states.includes(job.state))) {
      this.completed.delete(job.id);
      this.contexts.delete(job.id);
    }
    this.jobs = this.jobs.filter((job) => !states.includes(job.state));
    this.changed();
  }
  attach(id: string, sites: Record<Side, Site>) {
    this.disposed = false;
    if (id !== this.id && this.jobs.some((job) => ['held', 'waiting', 'running'].includes(job.state))) this.paused = true;
    this.id = id;
    this.sites = sites;
  }
  dispose() {
    this.disposed = true;
    if (this.active) this.cancel(this.active.job);
    if (this.parked) this.cancel(this.parked.task.job);
  }
  private async pump(only?: Job) {
    if (!this.id || this.disposed || (this.paused && !only) || this.active) return;
    if (!only && this.parked) {
      this.active = this.parked.task;
      this.active.job.state = 'running';
      this.parked.resume();
      this.parked = undefined;
      this.changed();
      return;
    }
    const job = only ?? this.jobs.find((job) => job.state === 'waiting');
    if (!job) return;
    const controller = new AbortController();
    this.active = { job, controller, single: !!only && this.paused };
    Object.assign(job, {
      state: 'running',
      error: '',
      current: '正在读取文件清单',
      bytes: 0,
      total: 0,
      count: 0,
      files: 0,
      skipped: 0,
      speed: 0,
      fileBytes: 0,
      fileSize: 0,
    });
    this.changed();
    try {
      await this.copy(job, controller.signal);
      job.state = job.notices?.some((row) => row.outcome === 'needs-review') ? 'review' : 'done';
      this.completed.delete(job.id);
      this.contexts.delete(job.id);
    } catch (error) {
      job.state = controller.signal.aborted ? 'cancelled' : 'failed';
      job.error = controller.signal.aborted ? '已取消' : this.contexts.get(job.id) instanceof BrowserSite
        ? browserFileError(error) : (error as Error).message;
    } finally {
      if (this.active?.job === job) this.active = undefined;
      if (!this.disposed) {
        this.changed();
        this.refresh(job.side === 'local' ? 'remote' : 'local');
        void this.pump();
      }
    }
  }
  private async copy(job: Job, signal: AbortSignal) {
    const browser = this.contexts.get(job.id),
      local = browser instanceof HostDiskSite ? new HostDiskSite(this.id) : browser || this.sites.local;
    const uploading = job.side === 'local',
      source = uploading ? local : this.sites.remote,
      dest = uploading ? this.sites.remote : local;
    const systemDownload = !uploading && (browser instanceof SharedSite || browser instanceof BrowserSite && !browser.root);
    const zip = systemDownload && job.source.kind === 'directory';
    const archiveLimit = 256 * 1024 * 1024;
    const archiveError = '浏览器目录打包超过 256 MiB，请分批下载、选择可写目录或使用桌面端。';
    const plan: Part[] = [];
    const visited = new Set<string>();
    async function scan(entry: Entry, parent: string, parentRelative: string) {
      signal.throwIfAborted();
      const relative = parentRelative ? childPath(parentRelative, entry.name) : validName(entry.name);
      if (entry.kind === 'other') {
        job.skipped++;
        return;
      }
      plan.push({ entry, parent, relative, parentRelative });
      if (entry.kind === 'directory') {
        const listing = await source.list(entry.path);
        job.skipped += listing.hidden ?? 0;
        if (visited.has(listing.directory)) throw new Error('目录出现循环：' + entry.path);
        visited.add(listing.directory);
        for (const child of listing.entries) await scan(child, listing.directory, relative);
      } else {
        if ((browser instanceof BrowserSite || systemDownload) && (entry.size || 0) > webFileLimit)
          throw new Error(relative + ' 超过网页单文件上限 128 MiB，请使用桌面端。');
        job.files++;
        job.total += entry.size || 0;
        if (zip && job.total > archiveLimit) throw new Error(archiveError);
      }
    }
    await scan(job.source, job.from, '');
    signal.throwIfAborted();
    const archive = zip ? new (await import('jszip')).default() : undefined;
    let zipBytes = 0;
    const dirs = new Map([['', job.to]]);
    const completed = systemDownload ? new Set<string>() : this.completed.get(job.id) || new Set<string>();
    this.completed.set(job.id, completed);
    let policy: Decision | undefined;
    for (const { entry, parent, relative, parentRelative } of plan) {
      signal.throwIfAborted();
      if (this.paused && !this.active?.single) {
        // Yield the transfer slot at a file boundary. Keep the directory scan,
        // completed paths, conflict policy and any partially built archive alive.
        await new Promise<void>((resume) => {
          this.parked = { task: this.active!, resume };
          this.active = undefined;
          job.state = 'waiting';
          job.current = '队列已暂停';
          this.changed();
        });
      }
      signal.throwIfAborted();
      job.fileSize = entry.kind === 'file' ? entry.size || 0 : 0;
      job.fileBytes = 0;
      job.speed = 0;
      job.current = relative;
      this.changed();
      const target = dirs.get(parentRelative)!;
      if (entry.kind === 'directory') {
        if (archive) {
          archive.folder(relative);
          dirs.set(relative, relative);
        } else dirs.set(relative, await dest.mkdir(target, entry.name, true));
        continue;
      }
      const size = entry.size || 0,
        before = job.bytes,
        start = performance.now();
      if (completed.has(relative)) {
        job.count++;
        job.bytes += size;
        continue;
      }
      let lastUpdate = 0,
        name = entry.name,
        overwrite = false;
      const progress = (bytes: number) => {
        if (archive && zipBytes + bytes > archiveLimit) throw new Error(archiveError);
        job.fileBytes = bytes;
        job.bytes = before + bytes;
        const now = performance.now();
        job.speed = (bytes * 1000) / Math.max(1, now - start);
        if (now - lastUpdate > 140) {
          lastUpdate = now;
          this.changed();
        }
      };
      for (;;) {
        signal.throwIfAborted();
        try {
          if (systemDownload) {
            const blob = await webDownload(this.id, entry.path, signal, progress);
            signal.throwIfAborted();
            if (archive) {
              zipBytes += blob!.size;
              archive.file(relative, blob!);
            } else job.browserDownload = downloadBlob(blob!, name);
          } else {
            const notice = transferNotice(
              await this.transfer(job, entry, parent, target, name, overwrite, signal, progress),
            );
            if (notice) {
              (job.notices ??= []).push(notice);
              if (notice.outcome === 'needs-review') {
                // Never overwrite either path automatically when the destination is uncertain.
                this.paused = true;
                job.error = '请先核对目标和备份。此项已停止，剩余文件请核对后重新选择。';
                return;
              }
            }
          }
          completed.add(relative);
          break;
        } catch (error) {
          signal.throwIfAborted();
          if (!/目标已有同名文件/.test((error as Error).message) && (error as { status?: number }).status !== 409)
            throw error;
          const decision = policy || (await this.conflict(name, signal, target));
          if (decision.all && decision.action !== 'rename') policy = decision;
          if (decision.action === 'skip') {
            job.skipped++;
            break;
          }
          if (decision.action === 'overwrite' && overwrite) throw error;
          overwrite = decision.action === 'overwrite';
          if (!overwrite) name = validName(decision.name || '');
        }
      }
      job.bytes = before + size;
      job.count++;
      this.changed();
    }
    if (archive) {
      job.current = '正在生成 ZIP';
      this.changed();
      const zip = await archive.generateAsync({ type: 'blob' }, () => signal.throwIfAborted());
      signal.throwIfAborted();
      job.browserDownload = downloadBlob(zip, job.source.name + '.zip');
    }
  }
  private async transfer(
    job: Job,
    entry: Entry,
    parent: string,
    target: string,
    name: string,
    overwrite: boolean,
    signal: AbortSignal,
    progress: (bytes: number) => void,
  ) {
    const uploading = job.side === 'local';
    const browser = this.contexts.get(job.id);
    if (browser instanceof BrowserSite && !uploading) {
      const dir = await browser.handle(target);
      const exists = await browser.exists(dir, name);
      if (exists && !overwrite) throw new Error('目标已有同名文件。');
      signal.throwIfAborted();
      const handle = await dir.getFileHandle(name, { create: true });
      const sink = await handle.createWritable();
      try {
        await webDownload(this.id, entry.path, signal, progress, sink);
      } catch (error) {
        await sink.abort().catch(() => {});
        if (!exists) await dir.removeEntry(name).catch(() => {});
        throw error;
      }
      return;
    }
    const transferId = String(job.id) + '-' + ++this.sequence;
    const active = this.active!;
    active.transferId = transferId;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const result = await lanRequest<{ transfer?: { id: string; bytes: number } }>('file-status', { id: this.id });
        if (active.transferId === transferId && result.transfer?.id === transferId) progress(result.transfer.bytes);
      } catch {
        /* The copy request reports connection errors. */
      }
      if (active.transferId === transferId && !signal.aborted) timer = setTimeout(poll, 250);
    };
    timer = setTimeout(poll, 200);
    try {
      if (browser instanceof SharedSite) {
        if (!uploading) throw new Error('共享主机文件仅供读取。');
        return await browser.upload(this.id, entry.path, target, name, transferId, overwrite, signal);
      } else if (browser instanceof BrowserSite)
        return await webUpload(this.id, target, name, await browser.file(parent, entry.name), transferId, overwrite, signal);
      const payload = {
        id: this.id,
        transferId,
        overwrite,
        localDirectory: uploading ? parent : target,
        localName: uploading ? entry.name : name,
        path: uploading ? target : entry.path,
        name,
        ...(entry.preview && { preview: { plan: entry.preview.plan, item: entry.preview.item } }),
      };
      if (browser instanceof HostDiskSite) return await browser.transfer(uploading, { ...payload, size: entry.size }, signal);
      return await lanRequest(uploading ? 'sftp-upload' : 'sftp-download', payload);
    } finally {
      active.transferId = undefined;
      clearTimeout(timer);
    }
  }
}
