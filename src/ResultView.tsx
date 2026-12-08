import CodeEditor from './CodeEditor';
import { JsonViewer } from './JsonViewer';
import { MotionButton, MotionDetails } from './Motion';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, ChevronDown, ChevronUp } from 'lucide-react';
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
  const data = JSON.parse(text) as { count: number; limitReached: boolean; matches: { match: string; index: number; groups: unknown[]; namedGroups?: Record<string, string> }[] };
  let position = 0;
  const fragments: React.ReactNode[] = [];
  for (const [index, match] of data.matches.slice(0, 200).entries()) {
    fragments.push(source.slice(position, match.index));
    fragments.push(<mark key={index} title={`位置 ${match.index}`}>{match.match || '∅'}</mark>);
    position = match.index + match.match.length;
  }
  fragments.push(source.slice(position));
  return <div className="match-preview"><p className="preview-note">{data.count} 个匹配{data.limitReached ? '（达到结果上限）' : ''} · 预览前 200 项</p><pre className="match-source">{fragments}</pre>{data.matches.slice(0, 200).map((match, index) => <MotionDetails className="match-item" key={index}><summary><span>#{index + 1} · 位置 {match.index}</span><code>{match.match || '空匹配'}</code></summary><pre className="disclosure-scroll">{JSON.stringify({ groups: match.groups, namedGroups: match.namedGroups }, null, 2)}</pre></MotionDetails>)}</div>;
}

export default function ResultView({ toolId, text, source, onCopy, initialView = 'tree' }: { toolId: ToolId; text: string; source: string; onCopy: (text: string) => void; initialView?: string }) {
  const parsed = useMemo(() => {
    if (['diff', 'password', 'uuid', 'regex'].includes(toolId)) return {};
    try { return { node: jsonTree(text) }; } catch (error) { return { error: error instanceof Error ? error.message : '无法生成预览' }; }
  }, [text, toolId]);
  if (toolId === 'diff') return <DiffView text={text} />;
  if (toolId === 'password' || toolId === 'uuid' || toolId === 'ulid' && !text.startsWith('[')) return <div className="generated-list">{text.split('\n').map((line, index) => <div key={index}><span>{String(index + 1).padStart(2, '0')}</span><code>{line}</code><MotionButton variant="copy" className="icon-button" aria-label={`复制第 ${index + 1} 条`} onClick={() => onCopy(line)}><Copy size={14} /></MotionButton></div>)}</div>;
  if (toolId === 'regex') {
    if (source.length > 100_000) return <p className="preview-note">匹配高亮支持 100,000 字符以内的输入，请使用源码视图。</p>;
    return <MatchView text={text} source={source} />;
  }
  if (!parsed.node) return <><p className="preview-note">{parsed.error}</p><div className="json-source"><CodeEditor label="结果原文" value={text} readOnly wrap /></div></>;
  return <JsonViewer key={text} text={text} node={parsed.node} onCopy={onCopy} initialView={initialView} />;
}
