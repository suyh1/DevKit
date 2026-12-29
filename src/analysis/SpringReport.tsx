import { useEffect, useRef, useState, useMemo } from 'react';
import { Copy, MapPin } from 'lucide-react';
import { EditLink, ExportReport, RecordDetail, ReportCard } from './ReportControls';
import { useReportIndex } from './ReportIndex';
import { useReport } from './report-context';
import SourceLines from './SourceLines';
import { reportTable } from './report-model';
import { type SpringLayer, type SpringLocations, springLocations, springLayers } from './spring-sources';

function useLocations(input: string, profile: string, env: string, ready: boolean) {
  const [data, setData] = useState<SpringLocations>();
  useEffect(() => {
    setData(undefined);
    if (!ready) return;
    let active = true;
    void springLocations(input, profile, env).then(
      (result) => {
        if (active) setData(result);
      },
      () => {
        if (active) setData(undefined);
      },
    );
    return () => {
      active = false;
    };
  }, [input, profile, env, ready]);
  return data;
}

function LayerChain({
  layers,
  active,
  locate,
}: {
  layers: SpringLayer[];
  active: string;
  locate?: (layer: SpringLayer) => void;
}) {
  return (
    <ol className="rp-layers" aria-label="配置覆盖顺序">
      {layers.map((layer, i) => {
        const raw = layer.at?.raw;
        return (
          <li key={layer.side} data-active={active === layer.label}>
            <div className="rp-line">
              <span className="rp-tag">{i + 1}</span>
              <strong>{layer.label === '基础' ? '基础配置' : layer.label}</strong>
              <small className="rp-end">{active === layer.label ? '生效' : '已覆盖'}</small>
            </div>
            <code className="rp-layer-value">{layer.value || '（空值）'}</code>
            {raw !== undefined && raw !== layer.value && <pre>原值　{raw || '（空值）'}</pre>}
            <div className="rp-line">
              <span>{layer.name}</span>
              {locate ? (
                <button
                  type="button"
                  className="text-button rp-end"
                  aria-label={'定位' + layer.label + '来源'}
                  onClick={() => locate(layer)}
                >
                  <MapPin size={14} />
                  {layer.at ? '第 ' + layer.at.line + ' 行' : '查看来源'}
                </button>
              ) : (
                <span className="rp-end">{layer.at && '第 ' + layer.at.line + ' 行'}</span>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export default function SpringReport() {
  const { task, ready, report, option, editSource, disabled, header, copy, narrow } = useReport();
  const { input, options } = task;
  const target = options.target || '',
    env = options.env || '';
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);
  const variables = useRef<HTMLTextAreaElement>(null);
  const data = useLocations(input, target, env, ready);
  const rows = useMemo(() => reportTable(report).rows, [report]);
  const entries = useMemo(
    () => rows.filter(([key]) => key.toLowerCase().includes(query.trim().toLowerCase())),
    [rows, query],
  );
  const { current, arrows, pane } = useReportIndex(
    entries,
    (row) => row[0],
    (row) => (
      <span>
        <code>{row[1] || '（空值）'}</code>
        <small>{row[2]}</small>
      </span>
    ),
    '配置键',
  );
  const [key, value, active, , , , status] = current ?? [];
  const layers = current ? springLayers(current, data) : [];
  const name = task.fileName || '基础 YAML';
  const profile = options.targetFileName || 'Profile YAML';
  const isSingle = rows.length === 1 && layers.length === 1;
  const count = env.split(/\r?\n|,(?=\s*[A-Za-z_][A-Za-z0-9_]*\s*=)/).filter((s) => s.trim()).length;
  const all = layers.map((layer) =>
    layer.side === 'env' ? layer : { ...layer, name: layer.side === 'input' ? name : profile },
  );
  const source = all.find((layer) => layer.label === active);
  const defaults = all.flatMap((layer) =>
    Array.from(layer.value.matchAll(/\$\{([^}:]+):([^}]*)\}/g), (m) => [m[1], m[2]]),
  );
  const long = all.some((layer) => layer.value.length > 100 || layer.value.includes('\n')) || value?.length > 120;
  function locate(layer: SpringLayer) {
    if (layer.side !== 'env') return editSource(layer.side, layer.at?.line);
    if (menu.current) menu.current.open = true;
    const textarea = variables.current;
    if (!textarea) return;
    const lines = textarea.value.split('\n');
    const line = Math.max(0, (layer.at?.line ?? 1) - 1);
    const start = line ? lines.slice(0, line).join('\n').length + 1 : 0;
    textarea.focus();
    textarea.setSelectionRange(start, start + (lines[line]?.length || 0));
    textarea.scrollTop = Math.max(0, line - 1) * (parseFloat(getComputedStyle(textarea).lineHeight) || 20);
    textarea.scrollIntoView({ block: 'nearest' });
  }
  function file(right: boolean) {
    const side = right ? 'target' : 'input';
    const line = all.find((layer) => layer.side === side)?.at?.line;
    const title = right ? profile : name;
    return (
      <ReportCard
        className="rp-spring-file"
        title={title}
        subtitle={line ? '第 ' + line + ' 行' : undefined}
        actions={<EditLink label={right ? '编辑 Profile' : '编辑基础配置'} side={side} line={line} />}
      >
        <SourceLines
          label={title + ' 原文'}
          value={right ? target : input}
          lines={line ? new Set([line]) : undefined}
        />
      </ReportCard>
    );
  }
  const final = current && (
    <ReportCard
      className="rp-output rp-effective"
      title="生效值"
      subtitle={active}
      actions={
        <>
          {arrows}
          {source && !isSingle && <button type="button" className="text-button" onClick={() => locate(source)}>定位生效来源</button>}
          <button type="button" className="text-button" aria-label="复制生效值" onClick={() => copy(value)}>
            <Copy size={14} />
            复制值
          </button>
        </>
      }
    >
      <div className="rp-line rp-current">
        <code>{key}</code>
        <strong>{value || '（空值）'}</strong>
        {source && isSingle && (
          <button type="button" className="text-button rp-end" onClick={() => locate(source)}>
            <MapPin size={14} />
            {source.name}
            {source.at ? ' · 第 ' + source.at.line + ' 行' : ''}
          </button>
        )}
        {long && (
          <button type="button" className="secondary-button rp-end" onClick={() => setDetail(true)}>
            查看覆盖顺序
          </button>
        )}
      </div>
      {defaults.length > 0 && (
        <p>
          默认值　
          {defaults.map(([name, text], index) => (
            <code key={index}>
              {name} = {text || '（空值）'}　
            </code>
          ))}
        </p>
      )}
      {status !== '已解析' && (
        <p className="rp-warn" role="status">
          {status}
        </p>
      )}
    </ReportCard>
  );
  const settings = (
    <details className="rp-spring-env" open={!ready || undefined} ref={menu}>
      <summary>环境变量 · {count} 项</summary>
      <textarea
        ref={variables}
        spellCheck={false}
        aria-label="环境变量"
        placeholder="KEY=value，每行一项，也可用逗号分隔"
        disabled={disabled}
        rows={Math.min(6, Math.max(2, env.split('\n').length))}
        value={env}
        onChange={(e) => option({ env: e.target.value })}
      />
    </details>
  );
  const chain = <LayerChain layers={all} active={active} locate={locate} />;
  return (
    <>
      {header(
        <>
          {settings}
          {ready && <ExportReport />}
        </>,
      )}
      {ready &&
        (!current ? (
          <ReportCard title="配置键" className="rp-output">
            <p>{query ? '没有匹配的配置键。' : '尚未找到可计算的配置值。'}</p>
            {query ? (
              <button className="text-button" onClick={() => setQuery('')}>
                清除筛选
              </button>
            ) : (
              <EditLink label="编辑基础配置" />
            )}
          </ReportCard>
        ) : isSingle && source?.side !== 'env' ? (
          <div className="rp-pair rp-single-config">
            {file(source?.side === 'target')}
            {final}
          </div>
        ) : (
          <div className="rp-flow">
            {final}
            {narrow ? (
              <details className="rp-inline">
                <summary>查看 {all.length} 个来源 · 按覆盖顺序</summary>
                {chain}
              </details>
            ) : (
              chain
            )}
          </div>
        ))}
      {ready && !isSingle && (
        <div className="rp-spring-source" data-list={rows.length > 1}>
          {rows.length > 1 &&
            pane(
              rows.length > 6 || query ? (
                <input
                  type="search"
                  aria-label="筛选配置键"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="筛选配置键"
                />
              ) : undefined,
            )}
          {current && (
            <div className="rp-pair rp-config-files">
              {input.trim() && file(false)}
              {target.trim() && file(true)}
            </div>
          )}
        </div>
      )}
      {ready && detail && current && (
        <RecordDetail
          title="记录详情 · 配置覆盖顺序"
          subtitle={key}
          close={() => setDetail(false)}
          summary={
            <div className="rp-current">
              <strong>{key}</strong> · {active} 生效<pre>{value || '（空值）'}</pre>
            </div>
          }
        >
          <LayerChain layers={all} active={active} />
        </RecordDetail>
      )}
    </>
  );
}
