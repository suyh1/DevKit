import { SummaryNumber } from './SurfaceEffects';
import ResultPager from './ResultPager';
import CodeEditor from './CodeEditor';
import { JsonViewer } from './JsonViewer';
import { MotionButton, MotionDetails } from './Motion';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, ChevronDown, ChevronUp, Eye, EyeOff } from 'lucide-react';
import { diffRows, jsonTree } from './result-model';
import type { ToolId } from './tools';

function DiffView({ text }: { text: string }) {
  const rows = useMemo(() => diffRows(text), [text]);
  const [index, setIndex] = useState(-1);
  useEffect(() => setIndex(-1), [text]);
  const container = useRef<HTMLDivElement>(null);
  const changes = rows.filter(row => row.kind === 'hunk').length;
  function jump(direction: number) {
    const next = index < 0 ? direction > 0 ? 0 : changes - 1 : (index + direction + changes) % changes;
    setIndex(next);
    container.current?.querySelectorAll('.diff-hunk')[next]?.scrollIntoView({ block: 'nearest' });
  }
  if (rows.length > 5000) return <p className="preview-note">差异较大，请查看源码或导出补丁。</p>;
  return <div className="diff-preview"><div className="preview-toolbar"><span>{changes ? `${changes} 处差异块 · 只显示差异附近内容` : '按当前规则未发现差异'}</span><button disabled={!changes} onClick={() => jump(-1)} aria-label="上一处差异"><ChevronUp size={14} /></button><button disabled={!changes} onClick={() => jump(1)} aria-label="下一处差异"><ChevronDown size={14} /></button></div><div className="diff-scroll" ref={container}><table className="diff-table"><thead><tr><th colSpan={2}>原始文本</th><th colSpan={2}>修改后文本</th></tr></thead><tbody>{rows.map((row, position) => row.kind === 'hunk' ? <tr className="diff-hunk" key={position}><td colSpan={4}>{row.left}</td></tr> : <tr key={position} className={row.kind}><td>{row.leftLine}</td><td>{row.left}</td><td>{row.rightLine}</td><td>{row.right}</td></tr>)}</tbody></table></div></div>;
}

function MatchView({ text, source }: { text: string; source: string }) {
  const data = useMemo(() => JSON.parse(text), [text]) as { count: number; limitReached: boolean; matches: { match: string; index: number; groups: unknown[]; namedGroups?: Record<string, string> }[] };
  const [page, setPage] = useState(0);
  const matches = data.matches.slice(page * 100, page * 100 + 100);
  let position = 0;
  const fragments: React.ReactNode[] = [];
  for (const [index, match] of matches.entries()) {
    fragments.push(source.slice(position, match.index));
    fragments.push(<mark key={index} title={`位置 ${match.index}`}>{match.match || '∅'}</mark>);
    position = match.index + match.match.length;
  }
  fragments.push(source.slice(position));
  return <div className="match-preview"><p className="preview-note">{data.count} 个匹配{data.limitReached ? '（达到结果上限）' : ''} · 高亮当前页</p><ResultPager pages={Math.ceil(data.matches.length / 100)} page={page} onPage={setPage} /><pre className="match-source">{fragments}</pre>{matches.map((match, index) => <MotionDetails className="match-item" key={page * 100 + index}><summary><span>#{page * 100 + index + 1} · 位置 {match.index}</span><code>{match.match || '空匹配'}</code></summary><pre className="disclosure-scroll">{JSON.stringify({ groups: match.groups, namedGroups: match.namedGroups }, null, 2)}</pre></MotionDetails>)}</div>;
}

function GeneratedList({ text, sensitive, onCopy, uuid }: { uuid: boolean; text: string; sensitive: boolean; onCopy: (text: string) => void }) {
  const items = useMemo(() => text.split('\n'), [text]);
  const [page, setPage] = useState(0);
  const [revealed, reveal] = useState<number | null>(null);
  useEffect(() => {
    if (revealed === null) return;
    const timer = setTimeout(() => reveal(null), 10_000);
    return () => clearTimeout(timer);
  }, [revealed]);
  return <>
    <p className="generated-scope">共 {uuid ? <SummaryNumber value={items.length} /> : items.length} 条 · 行内复制单条，工具栏复制全部</p>
    <ResultPager page={page} pages={Math.ceil(items.length / 50)} onPage={p => { setPage(p); reveal(null); }} />
    <div className="generated-list" key={page}>{items.slice(page * 50, page * 50 + 50).map((line, i) => {
      const index = page * 50 + i;
      const hidden = sensitive && revealed !== index;
      return <div key={index}>
        <span>{String(index + 1).padStart(2, '0')}</span>
        <code>{hidden ? '••••••••' : line}</code>
        {sensitive && <MotionButton className="icon-button" aria-label={(hidden ? '显示 10 秒' : '隐藏') + '第 ' + (index + 1) + ' 条密码'} onClick={() => reveal(hidden ? index : null)}>
          {hidden ? <Eye size={14} /> : <EyeOff size={14} />}
        </MotionButton>}
        <MotionButton variant="copy" className="icon-button" aria-label={'复制第 ' + (index + 1) + ' 条'} onClick={() => onCopy(line)}><Copy size={14} /></MotionButton>
      </div>;
    })}</div>
  </>;
}

export default function ResultView({ toolId, text, source, onCopy, initialView = 'tree' }: { toolId: ToolId; text: string; source: string; onCopy: (text: string) => void; initialView?: string }) {
  const parsed = useMemo(() => {
    if (['diff', 'password', 'uuid', 'regex'].includes(toolId) || (toolId === 'ulid' && !text.startsWith('['))) return {};
    try { return { node: jsonTree(text) }; } catch (error) { return { error: error instanceof Error ? error.message : '无法生成预览' }; }
  }, [text, toolId]);
  if (toolId === 'diff') return <DiffView text={text} />;
  if (toolId === 'password' || toolId === 'uuid' || toolId === 'ulid' && !text.startsWith('['))
    return <GeneratedList key={text} uuid={toolId === 'uuid'} text={text} sensitive={toolId === 'password'} onCopy={onCopy} />;
  if (toolId === 'regex') {
    if (source.length > 100_000) return <p className="preview-note">匹配高亮支持 100,000 字符以内的输入，请使用源码视图。</p>;
    return <MatchView key={text} text={text} source={source} />;
  }
  if (!parsed.node) return <><p className="preview-note">{parsed.error}</p><div className="json-source"><CodeEditor label="结果原文" value={text} readOnly wrap /></div></>;
  const viewer = <JsonViewer key={text} text={text} node={parsed.node} onCopy={onCopy} initialView={initialView} />;
  if (toolId === 'semver') {
    // Reuse the existing preview tree. The version itself always stays literal.
    const highest = parsed.node.children.find(field => field.key === '最高匹配版本')?.node.raw;
    const matched = parsed.node.children.find(field => field.key === '匹配（降序）')?.node;
    if (matched?.kind === 'array') return <>
      <p className="version-summary">最高匹配版本 <code>{highest && highest !== 'null' ? JSON.parse(highest) : '无'}</code>
        <span>匹配 <SummaryNumber value={matched.children.length} /> 项</span>
      </p>
      {viewer}
    </>;
  }
  return viewer;
}
