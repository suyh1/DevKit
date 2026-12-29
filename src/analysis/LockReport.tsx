import { useMemo, useState } from 'react';
import { csv } from './csv';
import { Copy } from 'lucide-react';
import { TextInput } from '../TextControl';
import { EditLink, ExportReport, PairFiles, ReportCard, usePages } from './ReportControls';
import { reportTable } from './report-model';
import { dependencyGroups, lockSnapshot, packageExcerpt, rootPath, type Dependency } from './lock-files';
import SourceLines from './SourceLines';
import { useReport } from './report-context';
import './comparison.css';

const fileLabels: [string, string] = ['旧锁文件', '新锁文件'];
function metrics(value: ReturnType<typeof lockSnapshot>, text: string) {
  return value
    ? '版本 ' + value.format + ' · ' + value.map.size.toLocaleString() + ' 个依赖'
    : text
      ? '格式待核对'
      : '选择或粘贴 package-lock.json';
}
function LockGroup({
  group,
  status,
  files,
}: {
  group: Dependency;
  status: string;
  files: ReturnType<typeof lockSnapshot>[];
}) {
  const { copy, narrow } = useReport();
  const [path, choose] = useState('');
  const [expand, toggle] = useState(false);
  const [open, setOpen] = useState<boolean>();
  const [excerpt, reveal] = useState<boolean>();
  const rows = group.rows.filter((row) => !status || row.status === status);
  const pages = usePages(rows, 30, status, '安装位置');
  const selected = pages.visible.find((r) => r.path === path) ?? pages.visible[0];
  const many = group.versions.size > 1;
  const showSource = excerpt ?? (group.rows.length > 1 && !narrow);
  const showPath = open ?? !narrow;
  if (!selected) return null;
  return (
    <>
      <ReportCard
        title={<code>{group.name}</code>}
        subtitle={
          <span className="lock-count">
            安装位置 {group.before} → {group.after} · 新版 {group.versions.size} 个版本
          </span>
        }
        className="rp-output lock-package"
        actions={
          many && (
            <button type="button" className="text-button" aria-expanded={expand} onClick={() => toggle(!expand)}>
              {expand ? '收起版本' : '展开全部版本'}
            </button>
          )
        }
        footer={
          <>
            {pages.pager}
            <button
              type="button"
              className="text-button"
              aria-expanded={showSource}
              onClick={() => reveal(!showSource)}
            >
              {showSource ? '收起版本摘录' : '查看版本摘录'}
            </button>
            <div className="rp-end">
              <ExportReport />
            </div>
          </>
        }
      >
        {expand && many && (
          <div className="lock-versions">
            {[...group.versions].map((name) => (
              <code key={name}>{name || '未指定版本'}</code>
            ))}
          </div>
        )}
        <div className="rp-table">
          <table aria-label={group.name + ' 安装位置'}>
            <thead>
              <tr>
                <th>安装位置</th>
                <th>原版本</th>
                <th>新版本</th>
                <th>变化</th>
              </tr>
            </thead>
            <tbody>
              {pages.visible.map((item, i) => {
                const kind = rootPath(item.path)
                  ? '项目根目录'
                  : item.path.includes('/node_modules/')
                    ? '嵌套依赖'
                    : '工作区';
                return (
                  <tr key={item.path} data-selected={item === selected} onClick={() => choose(item.path)}>
                    <td>
                      <button
                        type="button"
                        aria-pressed={item === selected}
                        className="text-button"
                        title={item.path}
                        aria-label={kind + ' ' + item.path}
                        onClick={() => choose(item.path)}
                      >
                        {kind}
                        {kind !== '项目根目录' && rows.length > 2 ? ' · ' + (i + 1 + pages.start) : ''}
                      </button>
                    </td>
                    <td>
                      <code>{item.before || '—'}</code>
                    </td>
                    <td>
                      <code>{item.after || '—'}</code>
                    </td>
                    <td>
                      <strong className="change-kind" data-change={item.status}>
                        {item.status}
                      </strong>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="rp-line lock-path">
          <button type="button" className="text-button" aria-expanded={showPath} onClick={() => setOpen(!showPath)}>
            完整路径
          </button>
          {showPath && <code>{selected.path}</code>}
          <button type="button" className="text-button" onClick={() => copy(selected.path)}>
            <Copy size={14} />
            复制路径
          </button>
        </div>
      </ReportCard>
      {showSource && (
        <div className="rp-pair lock-excerpts">
          {files.map((data, i) => {
            const { value, matches } = packageExcerpt(data, pages.visible, selected.path);
            return (
              <ReportCard
                key={i}
                title={fileLabels[i] + ' · ' + data?.field}
                subtitle="安装路径与版本摘录"
                actions={<EditLink side={i ? 'target' : 'input'} label={'打开' + fileLabels[i] + '原文'} />}
              >
                {value === '{\n}' ? (
                  <p>本页安装位置在这份锁文件中不存在。</p>
                ) : (
                  <SourceLines value={value} lines={matches} label={fileLabels[i] + '版本摘录'} />
                )}
              </ReportCard>
            );
          })}
        </div>
      )}
    </>
  );
}
export default function LockReport() {
  const { task, report, header, ready, save } = useReport();
  const before = task.input,
    after = task.options.target ?? '';
  const a = useMemo(() => lockSnapshot(before), [before]);
  const b = useMemo(() => lockSnapshot(after), [after]);
  const [rootOnly, limit] = useState(false);
  const [query, filter] = useState('');
  const [status, setStatus] = useState('');
  const [name, select] = useState('');
  const { header: columns, rows: records } = useMemo(() => reportTable(report), [report]);
  const groups = useMemo(() => dependencyGroups(records, a, b, rootOnly), [records, a, b, rootOnly]);
  const states = [...new Set(groups.flatMap((group) => group.rows.map((row) => row.status)))];
  const change = states.includes(status) ? status : '';
  const found = groups.filter(
    (group) =>
      (!change || group.rows.some((row) => row.status === change)) &&
      group.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const pages = usePages(found, 50, query + '#' + change + '#' + rootOnly, '包名');
  const scoped = found.flatMap(item => item.rows.filter(row => !change || row.status === change));
  const group = pages.visible.find((group) => group.name === name) ?? pages.visible[0];
  return (
    <>
      {header(<PairFiles labels={fileLabels} summary={[metrics(a, before), metrics(b, after)]} />)}
      {ready && (
        <>
          <div className="rp-line dependency-scope">
            {groups.length > 1 && (
              <TextInput
                type="search"
                aria-label="查找依赖"
                placeholder="包名"
                value={query}
                onChange={(e) => filter(e.target.value)}
              />
            )}
            {groups.length > 1 && pages.visible.length > 0 && (
              <label>
                依赖
                <select aria-label="选择包名" value={group?.name} onChange={(e) => select(e.target.value)}>
                  {pages.visible.map((g) => (
                    <option key={g.name}>{g.name}</option>
                  ))}
                </select>
              </label>
            )}
            {pages.pager}
            <label>
              <input
                type="checkbox"
                checked={rootOnly}
                onChange={(e) => {
                  limit(e.target.checked);
                  setStatus('');
                  filter('');
                }}
              />
              只比较根依赖
            </label>
            {states.length > 1 && (
              <select aria-label="筛选变化" value={change} onChange={(e) => setStatus(e.target.value)}>
                <option value="">全部变化</option>
                {states.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            )}
            <span className="rp-end rp-scope">{found.length} 个包 · {scoped.length} 条变化 · 完整报告 {records.length} 条</span>
            {scoped.length < records.length && <button type="button" className="text-button" disabled={!scoped.length}
              onClick={() => save(csv([columns, ...scoped.map(row => [row.status, row.path, row.before, row.after])]), 'npm-lock-matches.csv')}>
              导出当前匹配 {scoped.length} 条
            </button>}
          </div>
          {group ? (
            <LockGroup group={group} status={change} files={[a, b]} key={group.name} />
          ) : (
            <ReportCard
              className="rp-output"
              title={groups.length ? '没有匹配的包' : '没有依赖版本变化'}
              actions={<ExportReport />}
            >
              {query && (
                <button className="text-button" onClick={() => filter('')}>
                  清除搜索
                </button>
              )}
            </ReportCard>
          )}
        </>
      )}
    </>
  );
}
