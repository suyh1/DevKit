import ActionPopover from './ActionPopover';
import ResultPager from "./ResultPager";
import { usePageSlice } from "./usePageSlice";
import { useMemo, useRef, useState } from "react";
import type { ProjectState } from "../shared/projects.mjs";
import { compareProfiles, comparisonIndex } from "./project-comparison";
import { Modal } from "./project-components";
import { saveText } from "./files";

export default function ProjectComparison({
  data,
  active,
  close,
}: {
  data: ProjectState;
  active: string;
  close: () => void;
}) {
  const [ids, setIds] = useState(() => {
    const first =
      data.profiles.find((item) => item.id === active)?.id ||
      data.profiles[0].id;
    return [
      first,
      ...data.profiles
        .filter((item) => item.id !== first)
        .slice(0, 1)
        .map((item) => item.id),
    ];
  });
  const [onlyChanged, setOnlyChanged] = useState(true),
    [error, setError] = useState(""), [message, setMessage] = useState('');
  const [basePick, setBasePick] = useState('');
  const [otherPick, setOtherPick] = useState('');
  const base = ids.includes(basePick) ? basePick : ids[0];
  const other = ids.includes(otherPick) && otherPick !== base ? otherPick : ids.find(id => id !== base);
  const [search, setSearch] = useState("");
  const report = useMemo(() => ids.length >= 2 ? compareProfiles(data, ids) : null, [data, ids]);
  const index = useMemo(() => report && comparisonIndex(report), [report]);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return index?.rows.filter(item => (!onlyChanged || item.row.different) && item.text.includes(term)) ?? [];
  }, [index, search, onlyChanged]);
  const { items, page, pages, start, onPage } = usePageSlice(rows, JSON.stringify([ids, search, onlyChanged]), 20);
  const table = useRef<HTMLTableElement>(null);
  const differences = useMemo(() => rows.flatMap((item, i) => item.row.different ? [i] : []), [rows]);
  const [located, setLocated] = useState<(typeof rows)[number]>();
  const position = located && items.includes(located) ? start + items.indexOf(located) : -1;
  function locate(direction: 1 | -1) {
    const anchor = position < 0 ? (direction > 0 ? start - 1 : start + items.length) : position;
    const index = direction > 0
      ? differences.find(i => i > anchor) ?? differences[0]
      : differences.slice().reverse().find(i => i < anchor) ?? differences.at(-1);
    if (index === undefined) return;
    setLocated(rows[index]);
    onPage(Math.floor(index / 20));
    requestAnimationFrame(() => {
      const row = table.current?.tBodies[0].rows[index % 20];
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
  }
  async function exportReport(trigger: HTMLButtonElement) {
    if (!report) return;
    const row = table.current?.querySelector<HTMLTableRowElement>('tbody tr[aria-current="true"]');
    try {
      const ordered = columns.map(column => column.profile.id);
      const result = await saveText(JSON.stringify({
        ...compareProfiles(data, ordered), baseline: base, comparison: other,
      }, null, 2), "devkit-scheme-comparison.json");
      setError("");
      setMessage(result);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
    // Saving can outlive this dialog, or the user may already be editing a new search.
    if (document.activeElement === trigger && row?.isConnected && row.ariaCurrent === "true") {
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }
  // Rebuild all aligned value arrays in this same order for export.
  const columns = (report?.profiles ?? []).map((profile, index) => ({
    profile, index, order: profile.id === base ? -2 : profile.id === other ? -1 : index,
  })).sort((a,b) => a.order - b.order);
  const variables = items.flatMap(item => item.type === 'variable' ? [item.row] : []);
  const projects = items.flatMap(item => item.type === 'project' ? [item.row] : []);
  const [expanded, setExpanded] = useState(new Set<string>());
  const pager = (suffix = '') => <ResultPager label={'方案对比分页' + suffix} jumpLabel="跳转到对比页" page={page} pages={pages} onPage={number => {
    setLocated(undefined);
    onPage(number);
    if (table.current?.parentElement) table.current.parentElement.scrollTop = 0;

  }} />;
  const actions = (
    <footer>
      {report && <small>完整报告按当前列序导出，含未显示的相同项。</small>}
      <button className="text-button" onClick={close}>
        关闭
      </button>
      <button
        className="secondary-button"
        disabled={!report}
        onClick={(event) => void exportReport(event.currentTarget)}
      >
        导出完整差异报告{report && ` · ${report.projects.length} 个项目、${report.variables.length} 个变量`}
      </button>
    </footer>
  );
  return (
    <Modal title="对比方案" className="pc-compare-dialog" close={close} wide footer={actions} feedback={error || message}>
      <div className="pc-compare-controls">
        <ActionPopover className="pc-compare-picker" keepOpen triggerClassName="secondary-button"
          label="选择对比档案" trigger={`参与对比的档案 · ${ids.length}/4`}>
          <fieldset className="pc-compare-picks">
            <legend>选择 2–4 份已保存的档案</legend>
        {data.profiles.map((profile) => (
          <label key={profile.id}>
            <input
              className="form-check" type="checkbox"
              checked={ids.includes(profile.id)}
              disabled={!ids.includes(profile.id) && ids.length >= 4}
              onChange={(event) =>
                setIds((values) =>
                  event.target.checked
                    ? [...values, profile.id]
                    : values.filter((id) => id !== profile.id),
                )
              }
            />
            <span>{profile.name}</span>
          </label>
        ))}
          </fieldset>
        </ActionPopover>
        {report && <div className="pc-compare-pair">
          <label>基准档案<select value={base} onChange={e => setBasePick(e.target.value)}>
            {report.profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
          <label>对照档案<select value={other} onChange={e => setOtherPick(e.target.value)}>
            {report.profiles.filter(p => p.id !== base).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
        </div>}
        <label className="pc-check pc-compare-filter">
        <input
          role="switch" className="liquid-toggle" type="checkbox"
          checked={onlyChanged}
          onChange={(event) => setOnlyChanged(event.target.checked)}
        />
          只看差异
        </label>
      </div>
      {!report && <p role="status">请选择至少两个方案。</p>}
      {report && (
        <div className="pc-comparison" id="project-comparison-result">
          {index && <p className="pc-muted">基准「{columns[0].profile.name}」 · {onlyChanged ? '只看差异' : '显示全部'} · 项目差异 {index.changed} · 部分档案缺少 {index.missing} · 地址变化 {index.addresses} · 变量差异 {index.variables}</p>}
          <div className="feature-toolbar">
            <label>查找项目或变量<input type="search" placeholder="编码、名称、地址或字段" value={search} onChange={e => setSearch(e.target.value)} /></label>
            <span role="status">匹配 {rows.length} 项</span>
            {differences.length > 0 && <>
              <button className="text-button" type="button" onClick={() => locate(-1)}>上一处差异</button>
              <button className="text-button" type="button" onClick={() => locate(1)}>下一处差异</button>
            </>}
            {pager()}
          </div>
          <div className="pc-compare-scroll" role="region" aria-label="已保存的项目和变量对比" tabIndex={0}>
          <table ref={table} style={{ minWidth: `calc(var(--pair-key) + ${columns.length} * var(--pair-cell))` }}>
            <thead>
              <tr>
                <th scope="col">变量 / 项目编码</th>
                {columns.map(({profile}) => (
                  <th scope="col" key={profile.id} data-base={profile.id === base}>
                    {profile.name}
                    {profile.id === base && <span className="pc-baseline">基准</span>}
                    <small>
                      {profile.projects} 个项目 ·{" "}
                      {profile.description || "无说明"}
                    </small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {variables
                .map((row) => (
                  <tr tabIndex={-1} aria-current={located?.row === row ? "true" : undefined} key={`v:${row.key}`}>
                    <th scope="row">变量 · {row.key}</th>
                    {columns.map(({ index }) => ({ index, value: row.values[index] })).map(({value, index}) => (
                      <td key={index} data-pair={report.profiles[index].id === base || report.profiles[index].id === other}
                        data-base={report.profiles[index].id === base}>
                        <strong className="pc-compare-profile" aria-hidden="true">{report.profiles[index].name}</strong>
                        {value === undefined ? (
                          <strong className="pc-invalid">未定义</strong>
                        ) : value === "" ? (
                          <em>空字符串</em>
                        ) : (
                          <code>{value}</code>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              {projects
                .map((row) => (
                <tr tabIndex={-1} aria-current={located?.row === row ? "true" : undefined} key={`p:${row.code}`}>
                    <th scope="row">项目 · {row.code}
                      <button className="text-button" type="button" aria-expanded={expanded.has(row.code)} onClick={() => setExpanded(current => {
                        const next = new Set(current);
                        if (!next.delete(row.code)) next.add(row.code);
                        return next;
                      })}>{expanded.has(row.code) ? "收起详情" : "地址模板与参数"}</button>
                    </th>
                    {columns.map(({ index }) => ({ index, value: row.values[index] })).map(({value, index}) => (
                      <td key={index} data-pair={report.profiles[index].id === base || report.profiles[index].id === other}
                        data-base={report.profiles[index].id === base}>
                        <strong className="pc-compare-profile" aria-hidden="true">{report.profiles[index].name}</strong>
                        {value === null ? (
                          <strong className="pc-invalid">此方案无此项目</strong>
                        ) : (
                          <>
                            <strong>
                              {value.name} ·{" "}
                              {value.enabled ? "已启用" : "已停用"}
                            </strong>
                            <small>
                              分组：{value.group || "未分组"} · 说明：
                              {value.description || "无"}
                            </small>
                            {expanded.has(row.code) && <>
                            <small>地址模板</small>
                            <code>{value.template}</code>
                            <small>查询参数（含停用项）</small>
                            {value.query.length ? (
                              value.query.map((row, i) => (
                                <code key={i}>
                                  {row.enabled ? "启用" : "停用"} · {row.key} ={" "}
                                  {row.value}
                                </code>
                              ))
                            ) : (
                              <small>无参数</small>
                            )}
                            </>}
                            <small>最终入口</small>
                            <code>{value.url && value.url.length > 120 && !expanded.has(row.code) ? value.url.slice(0, 120) + "…" : value.url || "无法解析"}</code>
                            {value.error && (
                              <p className="pc-invalid">{value.error}</p>
                            )}
                            {value.missing.length > 0 && (
                              <p className="pc-invalid">
                                缺失变量：{value.missing.join("、")}
                              </p>
                            )}
                          </>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
          </div>
          {pager('（底部）')}
          {search && !rows.length && <p role="status">未找到匹配的项目或变量。</p>}
          {onlyChanged && !search &&
            !report.variables.some((row) => row.different) &&
            !report.projects.some((row) => row.different) && (
              <p>所选方案的项目和变量没有差异。</p>
            )}
        </div>
      )}
      {error && (
        <p role="alert" className="pc-invalid">
          {error}
        </p>
      )}
    </Modal>
  );
}
