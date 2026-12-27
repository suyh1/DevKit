import { ArrowRight, Clock3 } from 'lucide-react';
import { snapshotTasks, type Task } from './workbench';

// Session timestamps describe activity here, never an imported file's modification date.
export function TaskTime({ at }: { at?: number }) {
  if (!at) return null;
  const date = new Date(at);
  const stamp = date.toLocaleString();
  return <time dateTime={date.toISOString()} title={'本次会话最近使用于 ' + stamp}>
    {date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })}
  </time>;
}

// Render only text nodes. A short fragment avoids parsing a full document or needing valid JSON.
function snippet(input: string) {
  const text = input.slice(0, 220);
  const pieces = text.split(/("(?:\\.|[^"\\\n])*"|\b-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b(?:true|false|null)\b)/g);
  return pieces.map((part, i) => {
    if (i % 2 === 0) return part;
    const type = !part.startsWith('"') ? 'number' : /^\s*:/.test(pieces[i + 1]) ? 'key' : 'string';
    return <span key={i} className={'draft-' + type}>{part}</span>;
  });
}

export default function OverviewDraft({ draft, builtIn, name, at, onResume }: {
  draft: Task; builtIn: boolean; name?: string; at?: number; onResume: (id: string) => void;
}) {
  const showText = builtIn && !draft.source && draft.input && snapshotTasks([draft], false).length > 0;
  const title = draft.fileName || draft.originFile || name;
  return <button type="button" className="home-draft" onClick={() => onResume(draft.id)}>
    <span><Clock3 size={16} aria-hidden="true" />继续工作<ArrowRight size={16} aria-hidden="true" /></span>
    {showText && <code aria-hidden="true">{snippet(draft.input)}{draft.input.length > 220 && '…'}</code>}
    <span><strong>{title}</strong>{at ? <TaskTime at={at} /> : <small>未保存</small>}</span>
  </button>;
}
