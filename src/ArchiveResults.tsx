import { useState } from 'react';
import {
  Archive,
  Box,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  Download,
  FileArchive,
  FileText,
  FolderSearch,
  ListFilter,
  Search,
} from 'lucide-react';
import SegmentedControl from './SegmentedControl';
import { Modal } from './project-components';

export type Job = {
  id: string;
  label: string;
  status: string;
  bytes: number;
  total: number;
  files: number;
  omitted: number;
  error?: string;
  saved?: string;
  finished?: number;
  created: number;
  products: { name: string; size: number }[];
};
export type Preview = {
  bytes: number;
  files: number;
  entryCount: number;
  names: string[];
  omitted: number;
  skipped: { name: string; reason: string }[];
};
export const bytes = (n: number) =>
  n >= 1048576 ? (n / 1048576).toFixed(1) + ' MiB' : n >= 1024 ? (n / 1024).toFixed(1) + ' KiB' : n + ' B';

export function ArchiveSearch({
  label,
  value,
  change,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
}) {
  return (
    <label className="ar-search">
      <Search size={16} aria-hidden />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
}

export function ArchivePreview({ data }: { data: Preview }) {
  const [group, setGroup] = useState<'included' | 'skipped'>('included');
  const [query, setQuery] = useState('');
  const entries = group === 'included' ? data.names.map((name) => ({ name, reason: '' })) : data.skipped;
  const matches = entries.filter((e) => (e.name + ' ' + e.reason).toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="ar-preview">
      <div className="ar-stats">
        <div>
          <small>打包文件</small>
          <strong>{data.files.toLocaleString()}</strong>
        </div>
        <div>
          <small>源文件大小</small>
          <strong>{bytes(data.bytes)}</strong>
        </div>
        <div>
          <small>已排除</small>
          <strong>{data.omitted.toLocaleString()} 项</strong>
        </div>
      </div>
      <SegmentedControl
        label="预览内容"
        value={group}
        onChange={setGroup}
        options={[
          { value: 'included', label: '包内条目' },
          { value: 'skipped', label: '已排除' },
        ]}
      />
      <ArchiveSearch
        label={group === 'included' ? '搜索预览路径' : '搜索路径或排除原因'}
        value={query}
        change={setQuery}
      />
      <small>
        匹配 {matches.length} 项 · 已载入 {entries.length} / {group === 'included' ? data.entryCount : data.omitted}{' '}
        项
      </small>
      <div className="ar-scroll ar-file-list" key={group + query} tabIndex={0} aria-label="预览路径列表">
        {matches.map((entry) => (
          <div key={entry.name} className="ar-path">
            {group === 'included' ? <FileText /> : <ListFilter />}
            <code>{entry.name}</code>
            {entry.reason && <small>{entry.reason}</small>}
          </div>
        ))}
        {!matches.length && <p className="ar-empty">没有匹配的条目</p>}
      </div>
    </div>
  );
}
function JobStatus({ job }: { job: Job }) {
  const done = job.status === '完成';
  const Icon = done ? CheckCircle2 : job.finished ? CircleAlert : Clock3;
  return (
    <span className={'ar-status ' + (done ? 'done' : job.finished ? 'stopped' : '')}>
      <Icon size={14} />
      {job.status}
    </span>
  );
}

export function ArchiveJobs({
  jobs,
  create,
  download,
  admin,
  busy,
  action,
  active,
  error,
}: {
  jobs: Job[];
  create: boolean;
  download: boolean;
  admin: boolean;
  busy: boolean;
  active: boolean;
  error: string;
  action: (type: string, id: string, name?: string) => void;
}) {
  const [selected, setSelected] = useState('');
  const [query, setQuery] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const job = jobs.find((j) => j.id === selected);
  const matches = jobs.filter((j) => (j.label + ' ' + j.status).toLowerCase().includes(query.trim().toLowerCase()));
  const products =
    job?.products.filter((p) => p.name.toLowerCase().includes(productFilter.trim().toLowerCase())) ?? [];
  return (
    <section className="ar-card ar-jobs">
      <div className="ar-card-heading">
        <span className="ar-icon">
          <Archive />
        </span>
        <h2>打包任务</h2>
        <small>{jobs.length} 项</small>
      </div>
      {jobs.length > 0 && <ArchiveSearch label="按任务名称或状态筛选" value={query} change={setQuery} />}
      <div className="ar-scroll ar-job-list">
        {matches.map((j) => (
          <button
            className="ar-job-row"
            key={j.id}
            onClick={() => {
              setSelected(j.id);
              setProductFilter('');
            }}
          >
            <span className="ar-icon">
              <Box />
            </span>
            <span className="ar-job-name">
              <strong>{j.label}</strong>
              <small>
                {new Date(j.created).toLocaleString()} · {j.files} 个文件 · {j.products.length} 个成品
              </small>
            </span>
            <JobStatus job={j} />
            <ChevronRight size={16} />
          </button>
        ))}
      </div>
      {!matches.length && (
        <div className="ar-empty">
          <FolderSearch />
          <p>{jobs.length ? '没有匹配的任务' : '暂无打包任务'}</p>
        </div>
      )}
      {job && (
        <Modal
          title="任务详情"
          description={job.label}
          closeLabel="关闭任务详情"
          active={active}
          close={() => setSelected('')}
          className="ar-modal"
          icon={<FileArchive />}
          footer={
            <footer>
              <JobStatus job={job} />
              {!job.finished && create && (
                <button disabled={busy} onClick={() => action('cancel', job.id)}>
                  取消任务
                </button>
              )}
              {job.status === '保存失败' && create && (
                <button disabled={busy} onClick={() => action('retry-output', job.id)}>
                  重试保存
                </button>
              )}
            </footer>
          }
        >
          {error && (
            <p className="ar-alert" role="alert">
              {error}
            </p>
          )}
          <div className="ar-stats">
            <div>
              <small>源文件</small>
              <strong>{job.files}</strong>
            </div>
            <div>
              <small>处理大小</small>
              <strong>{bytes(job.bytes)}</strong>
            </div>
            <div>
              <small>排除项</small>
              <strong>{job.omitted}</strong>
            </div>
          </div>
          {!job.finished && (
            <label>
              已处理 {bytes(job.bytes)} / {bytes(job.total)}
              <progress max={Math.max(1, job.total)} value={job.total ? job.bytes : undefined} />
            </label>
          )}
          {job.error && <p role="alert">{job.error}</p>}
          {job.saved && (
            <p>
              已保存到 <code>{job.saved}</code>
            </p>
          )}
          <h3>
            打包成品 <small>{job.products.length}</small>
          </h3>
          {job.products.length > 8 && (
            <ArchiveSearch label="筛选成品名称" value={productFilter} change={setProductFilter} />
          )}
          <div className="ar-scroll ar-products">
            {products.map((p) => (
              <div className="ar-product" key={p.name}>
                <span className="ar-icon">
                  <FileArchive />
                </span>
                <div>
                  <strong>{p.name}</strong>
                  <small>{bytes(p.size)}</small>
                </div>
                {download &&
                  (admin ? (
                    <button
                      aria-label={'下载 ' + p.name}
                      disabled={busy}
                      onClick={() => action('download', job.id, p.name)}
                    >
                      <Download />
                    </button>
                  ) : (
                    <a
                      aria-label={'下载 ' + p.name}
                      download
                      href={'/api/project-archive/download?' + new URLSearchParams({ id: job.id, name: p.name })}
                    >
                      <Download />
                    </a>
                  ))}
              </div>
            ))}
          </div>
          {!products.length && <p className="ar-empty">{productFilter ? '没有匹配的成品' : '暂无可下载成品'}</p>}
        </Modal>
      )}
    </section>
  );
}
