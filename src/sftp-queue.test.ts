import { describe, expect, it, vi } from 'vitest';
import { lanRequest } from './lan-api';
import { SftpQueue } from './sftp-queue';
import { BrowserSite, browserFileError, HostDiskSite, SharedSite, webDownload, webFileLimit, type Entry, type Site } from './sftp-sites';

vi.mock('./lan-api', () => ({ lanRequest: vi.fn() }));
const folder: Entry = { path: '/local/folder', name: 'folder', kind: 'directory' };
const children: Entry[] = ['one', 'two'].map((name) => ({
  path: folder.path + '/' + name,
  name,
  kind: 'file',
  size: 4,
}));
function setup() {
  const local: Site = {
    list: async () => ({ directory: folder.path, parent: '/local', entries: children }),
    mkdir: vi.fn(),
    remove: vi.fn(),
    rename: vi.fn(),
  };
  const remote: Site = { ...local, mkdir: vi.fn(async (path, name) => path + '/' + name) };
  const queue = new SftpQueue(
    () => {},
    () => {},
    async () => ({ action: 'skip' }),
  );
  const sites = { local, remote };
  queue.attach('first', sites);
  return { queue, sites };
}
describe('SFTP 传输队列', () => {
  it('损坏、缺失或冲突的文件夹层级不会被扁平化或部分加入选区', async () => {
    const site = new BrowserSite();
    const nested = Object.assign(new File(['内容'], 'a.txt'), { webkitRelativePath: '资料/文档/a.txt' });
    expect(() => site.add([], true)).toThrow('空目录');
    expect(() => site.add([nested, new File([''], 'b.txt')], true)).toThrow('完整目录层级');
    expect(() => site.add([nested, nested], true)).toThrow('同名项');
    expect(site.empty).toBe(true);
    expect(site.add([nested], true)).toBe('/资料');
    const next = site.snapshot();
    next.add([Object.assign(new File(['其他'], 'b.txt'), { webkitRelativePath: '资料/文档/b.txt' })], true);
    expect((await next.list('/资料/文档')).entries).toHaveLength(2);
    expect((await site.list('/资料/文档')).entries).toHaveLength(1);
  });
  it('浏览器不能构造转换流时仍可下载，权限或空间不足时给出处理办法', async () => {
    vi.stubGlobal('fetch', async () => new Response('abc'));
    vi.stubGlobal('TransformStream', undefined);
    try {
      const blob = await webDownload('id', '/demo', new AbortController().signal, vi.fn());
      expect(await blob?.text()).toBe('abc');
      expect(browserFileError(new DOMException('', 'NotAllowedError'))).toContain('重新选择');
      expect(browserFileError(new DOMException('', 'QuotaExceededError'))).toContain('可用空间不足');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('传输前发现超限单文件和目录 ZIP，不写目标也不发起下载', async () => {
    const { queue, sites } = setup();
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    try {
      sites.remote.list = async () => ({ directory: folder.path, parent: '/local', entries: [
        ...children.map(entry => ({ ...entry, size: webFileLimit })), { ...children[0], name: 'three' },
      ] });
      queue.add('remote', [folder], '/', '/', false, new BrowserSite());
      queue.add('local', [{ ...children[0], size: webFileLimit + 1 }], '/', '/', false, new BrowserSite());
      await vi.waitFor(() => expect(queue.jobs.map(job => job.state)).toEqual(['failed', 'failed']));
      expect(queue.jobs[0].browserTarget).toBe('浏览器下载位置（ZIP）');
      expect(queue.jobs[0].error).toContain('256 MiB');
      expect(queue.jobs[1].error).toContain('128 MiB');
      expect(fetch).not.toHaveBeenCalled();
      expect(sites.remote.mkdir).not.toHaveBeenCalled();
    } finally {
      queue.dispose();
      vi.unstubAllGlobals();
    }
  });
  it('主机磁盘双向传输文件夹经原队列，重连后更新会话且不经过访客浏览器下载', async () => {
    const { queue, sites } = setup();
    const disk = new HostDiskSite('first');
    const calls: { route: string; id: string; localDirectory?: string; localName?: string }[] = [];
    vi.stubGlobal('fetch', async (route: string, options: RequestInit) => {
      const input = JSON.parse(String(options.body));
      calls.push({ route, ...input });
      return Response.json(route.endsWith('host-list')
        ? { directory: folder.path, parent: '/local', entries: children, hidden: 1 }
        : route.endsWith('host-mkdir') ? input.path + '/' + input.name : {});
    });
    try {
      queue.add('local', [folder], '/local', '/dest', true, disk);
      queue.add('remote', [folder], '/remote', '/saved', true, disk);
      queue.attach('second', sites);
      queue.process();
      await vi.waitFor(() => expect(queue.jobs.map(job => job.state)).toEqual(['done', 'done']));
      expect(queue.jobs[0].skipped).toBe(1);
      expect(calls.every(input => input.id === 'second')).toBe(true);
      expect(calls.map(input => input.route)).toEqual([
        'host-list', 'host-upload', 'host-upload', 'host-mkdir', 'host-download', 'host-download',
      ].map(action => '/api/lan-hosts/' + action));
      expect(calls[2]).toMatchObject({ localDirectory: '/local/folder', localName: 'two' });
      expect(calls[5]).toMatchObject({ localDirectory: '/saved/folder', localName: 'two' });
    } finally {
      queue.dispose();
      vi.unstubAllGlobals();
    }
  });
  it('保留驱动的逐文件备份回执，结果不确定时禁止重试并暂停队列', async () => {
    const { queue } = setup();
    const receipt = { message: '请核对', destination: '/dest/two', backupPath: '/old/two' };
    const sent: string[] = [];
    vi.mocked(lanRequest).mockImplementation(async (_action, input) => {
      sent.push((input as { name: string }).name);
      return sent.length === 1
        ? { ...receipt, destination: '/dest/one', backupPath: '/old/one', outcome: 'completed-with-warning' }
        : { ...receipt, outcome: 'needs-review' };
    });
    queue.add('local', [folder, children[1]], '/local', '/dest', false);
    await vi.waitFor(() => expect(queue.jobs[0].state).toBe('review'));
    expect(queue.jobs[0].notices?.map((row) => row.backupPath)).toEqual(['/old/one', '/old/two']);
    expect(queue.paused).toBe(true);
    queue.retry(queue.jobs[0]);
    expect(sent).toEqual(['one', 'two']);
    expect(queue.jobs[1].state).toBe('waiting');
  });
  it('仅重试失败项，不自动开始其他等待和暂存任务，继续时按范围处理', async () => {
    const { queue } = setup();
    const sent: string[] = [];
    vi.mocked(lanRequest).mockImplementation(async (action, input) => {
      if (action === 'sftp-upload') {
        sent.push((input as { name: string }).name);
        if (sent.length === 1) {
          queue.pause();
          throw new Error('传输中断');
        }
      }
      return {};
    });
    queue.add('local', children, folder.path, '/remote', false);
    queue.add('local', [{ ...children[0], name: 'three' }], folder.path, '/remote', true);
    const states = () => queue.jobs.map((j) => j.state);
    await vi.waitFor(() => expect(states()).toEqual(['failed', 'waiting', 'held']));
    queue.retry(queue.jobs[0]);
    await vi.waitFor(() => expect(states()).toEqual(['done', 'waiting', 'held']));
    expect(queue.paused).toBe(true);
    expect(sent).toEqual(['one', 'one']);
    queue.add('local', [{ ...children[0], name: 'four' }], folder.path, '/remote', false);
    expect(queue.paused).toBe(true);
    queue.process(false);
    await vi.waitFor(() => expect(states()).toEqual(['done', 'done', 'held', 'done']));
    expect(sent).toEqual(['one', 'one', 'two', 'four']);
    queue.process();
    await vi.waitFor(() => expect(states()).toEqual(['done', 'done', 'done', 'done']));
    expect(sent.at(-1)).toBe('three');
    queue.dispose();
  });

  it('目录在文件间暂停时可以仅重试其他项，再继续不会重复已完成文件', async () => {
    const { queue } = setup();
    const sent: string[] = [];
    vi.mocked(lanRequest).mockImplementation(async (action, input) => {
      if (action === 'sftp-upload') {
        const name = (input as { name: string }).name;
        sent.push(name);
        if (sent.length === 1) throw new Error('传输中断');
        if (name === 'one') queue.pause();
      }
      return {};
    });
    queue.add('local', [{ ...children[0], name: 'other' }, folder], '/local', '/remote', false);
    const states = () => queue.jobs.map((j) => j.state);
    await vi.waitFor(() => expect(states()).toEqual(['failed', 'waiting']));
    queue.retry(queue.jobs[0]);
    await vi.waitFor(() => expect(states()).toEqual(['done', 'waiting']));
    expect(queue.paused).toBe(true);
    expect(sent).toEqual(['other', 'one', 'other']);
    queue.process(false);
    await vi.waitFor(() => expect(states()).toEqual(['done', 'done']));
    expect(sent).toEqual(['other', 'one', 'other', 'two']);
    queue.dispose();
  });
  it('预演任务等待手动启动，失败后只替换该项且再次等待确认', async () => {
    const { queue } = setup();
    const calls: unknown[] = [];
    vi.mocked(lanRequest).mockImplementation(async (action, value) => {
      if (action === 'sftp-upload') {
        calls.push(value);
        if (calls.length === 1) throw Error('预演后目录或文件已变化');
      }
      return {};
    });
    const preview = {
      plan: 'old',
      item: 'selected',
      relative: 'sub/one',
      from: '/local/sub',
      to: '/remote/sub',
      local: '/local',
      remote: '/remote',
    };
    const file = { ...children[0], preview };
    queue.add('local', [file], '/local', '/remote', true);
    expect(calls).toHaveLength(0);
    queue.process();
    await vi.waitFor(() => expect(queue.jobs[0].state).toBe('failed'));
    expect(calls[0]).toMatchObject({
      path: '/remote/sub',
      localDirectory: '/local/sub',
      overwrite: false,
      preview: { plan: 'old', item: 'selected' },
    });
    queue.replacePreview(queue.jobs[0], { ...file, preview: { ...preview, plan: 'fresh' } });
    expect(queue.jobs[0].state).toBe('held');
    expect(calls).toHaveLength(1);
    queue.process();
    await vi.waitFor(() => expect(queue.jobs[0].state).toBe('done'));
    expect(calls[1]).toMatchObject({ preview: { plan: 'fresh', item: 'selected' } });
    queue.dispose();
  });
  it('选择文件夹后直接打开，随后选择的独立文件在选区根目录显示', async () => {
    const site = new BrowserSite();
    expect(site.empty).toBe(true);
    const file = Object.assign(new File(['contents'], '说明.txt'), { webkitRelativePath: '资料/说明.txt' });
    const path = site.add([file]);
    expect(path).toBe('/资料');
    expect(site.empty).toBe(false);
    expect((await site.list(path)).entries[0].name).toBe('说明.txt');
    const next = site.add([new File(['a'], '补充.txt')]);
    expect(next).toBe('/');
    expect((await site.list(next)).entries.map((e) => e.name)).toEqual(['资料', '补充.txt']);
    expect(await site.file('/资料', '说明.txt')).toBe(file);
  });
  it('排队后切换来源，上传仍使用原共享位置，整个文件夹只发送相对路径', async () => {
    const { queue } = setup();
    const site = (id: string) => new SharedSite({ id, label: '文档', share: '共享', directory: true });
    const calls: { route: string; root: string; source: string }[] = [];
    vi.stubGlobal('fetch', async (route: string, options: RequestInit) => {
      const input = JSON.parse(String(options.body));
      calls.push({ route, root: input.root, source: input.source });
      return Response.json(route.endsWith('sftp-list') ? [{ name: '说明.txt', kind: 'file', size: 3 }] : {});
    });
    try {
      const a = site('first');
      await expect(a.remove()).rejects.toThrow(/仅供读取/);
      queue.add('local', [{ ...folder, path: '/folder' }], '/', '/remote', true, a);
      queue.add('local', [{ ...children[0], path: '/one' }], '/', '/remote', true, site('second'));
      expect(calls).toEqual([]);
      queue.process();
      await vi.waitFor(() => expect(queue.jobs.map((j) => j.state)).toEqual(['done', 'done']));
      expect(calls).toEqual([
        { route: '/api/file-shares/sftp-list', root: 'first', source: '/folder' },
        { route: '/api/file-shares/sftp-upload', root: 'first', source: '/folder/说明.txt' },
        { route: '/api/file-shares/sftp-upload', root: 'second', source: '/one' },
      ]);
    } finally {
      queue.dispose();
      vi.unstubAllGlobals();
    }
  });
  it('加入队列等待启动，断线后在新会话中只重试未完成的文件', async () => {
    const { queue, sites } = setup();
    const calls: string[] = [];
    vi.mocked(lanRequest).mockImplementation(async (action, input) => {
      const value = input as { name: string; id: string };
      if (action === 'sftp-upload') {
        calls.push(value.id + ':' + value.name);
        if (value.id === 'first' && value.name === 'two') throw new Error('连接中断');
      }
      return {};
    });
    queue.add('local', [folder], '/local', '/remote', true);
    expect(queue.jobs[0].state).toBe('held');
    expect(calls).toEqual([]);
    queue.process();
    await vi.waitFor(() => expect(queue.jobs[0].state).toBe('failed'));
    queue.dispose();
    queue.attach('', sites);
    queue.attach('second', sites);
    queue.retry(queue.jobs[0]);
    await vi.waitFor(() => expect(queue.jobs[0].state).toBe('done'));
    expect(calls).toEqual(['first:one', 'first:two', 'second:two']);
    expect(queue.jobs[0]).toMatchObject({ bytes: 8, total: 8, files: 2, count: 2 });
    queue.dispose();
  });
  it('暂停期间取消待传文件不会访问目标', () => {
    const { queue } = setup();
    queue.add('local', children, folder.path, '/remote', true);
    queue.pause();
    queue.cancel(queue.jobs[0]);
    expect(queue.jobs.map((j) => j.state)).toEqual(['cancelled', 'held']);
    queue.clear(['cancelled']);
    expect(queue.jobs.map((j) => j.source.name)).toEqual(['two']);
    queue.dispose();
  });
});
