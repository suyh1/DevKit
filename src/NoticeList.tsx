import { useState } from 'react';
import { Copy } from 'lucide-react';
import { copyText } from './motion-primitives';
import './notice-list.css';

export default function NoticeList({ label, notices }: { label: string; notices: string[] }) {
  const [message, setMessage] = useState('');
  if (!notices.length) return null;
  async function copy(text: string) {
    try { await copyText(text); setMessage('已复制提示'); }
    catch { setMessage('无法自动复制，请选中文字后手动复制。'); }
  }
  return <details className="notice-list" onToggle={e => { if (!e.currentTarget.open) setMessage(''); }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !event.currentTarget.open) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.open = false;
      event.currentTarget.querySelector('summary')?.focus();
    }}>
    <summary>{label}（{notices.length}）</summary>
    <ol aria-label={label} tabIndex={0}>
      {notices.map((notice, index) => <li key={index}>
        <span>{notice}</span>
        <button type="button" className="icon-button" aria-label={'复制第 ' + (index + 1) + ' 条提示'}
          title="复制提示" onClick={() => void copy(notice)}><Copy size={14} /></button>
      </li>)}
    </ol>
    {message && <small role="status">{message}</small>}
  </details>;
}
