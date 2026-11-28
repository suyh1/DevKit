import { TextArea } from './TextControl';
import { useRef, useState } from 'react';
import { ArrowRight, ClipboardPaste, ScanLine } from 'lucide-react';
import { MotionButton } from './Motion';
import { DETECTION_LIMIT, detectTools, type Suggestion } from './detection';
import { modShortcut } from './platform-keys';

export default function SmartOpen({ onOpen }: { onOpen: (match: Suggestion) => void }) {
  const [input, setInput] = useState('');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [error, setError] = useState('');
  const editor = useRef<HTMLTextAreaElement>(null);
  const desktop = window.devkitDesktop;
  const pasteShortcut = modShortcut('V');
  const runShortcut = modShortcut('↵');

  function updateInput(value: string) {
    setInput(value);
    setSuggestions([]);
    setError('');
  }

  function inspect(value: string): Suggestion[] {
    try {
      const matches = detectTools(value);
      setSuggestions(matches);
      setError('');
      return matches;
    } catch (failure) {
      setSuggestions([]);
      setError(failure instanceof Error ? failure.message : '无法识别内容');
      return [];
    }
  }

  async function pasteAndInspect() {
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      editor.current?.focus();
      setError(`无法读取剪贴板，请在文本框内按 ${pasteShortcut}。`);
      return;
    }
    if (!text.trim()) {
      setError('剪贴板中没有文本，请直接输入内容。');
      return;
    }
    if (text.length > DETECTION_LIMIT) {
      setError('剪贴板超过 200,000 字符，请直接在目标工具中导入。');
      return;
    }
    setInput(text);
    inspect(text);
  }

  return <section className="smart-open" aria-label="内容识别">
    <div className="smart-open-input">
      <TextArea embedded ref={editor} aria-label="待识别内容" rows={3} maxLength={DETECTION_LIMIT} value={input}
        placeholder="粘贴 JSON、JWT、色值、时间戳、链接、配置片段或工具名…" spellCheck={false}
        onKeyDown={event => {
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && input.trim()) {
            event.preventDefault();
            const matches = suggestions.length ? suggestions : inspect(input);
            if (matches[0]) onOpen(matches[0]);
          }
        }}
        onPaste={event => {
          const { selectionStart, selectionEnd, value } = event.currentTarget;
          const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
          if (text.length + value.length - (selectionEnd - selectionStart) > DETECTION_LIMIT) {
            event.preventDefault();
            setError('内容超过 200,000 字符，请直接在目标工具中导入。');
          }
        }}
        onChange={event => {
          const value = event.target.value;
          updateInput(value);
          if (event.nativeEvent instanceof InputEvent && event.nativeEvent.inputType === 'insertFromPaste') inspect(value);
        }} />
      <div className="smart-open-actions">
        {desktop ? <MotionButton className="secondary-button smart-open-paste" onClick={() => editor.current?.focus()}>
          <ClipboardPaste size={14} />输入内容<kbd>{pasteShortcut}</kbd>
        </MotionButton> : <MotionButton className="secondary-button smart-open-paste" onClick={pasteAndInspect}>
          <ClipboardPaste size={14} />粘贴并识别
        </MotionButton>}
        {suggestions.length > 0 && <span className="smart-open-match-pill">已匹配 {suggestions.length} 项 · {runShortcut} 打开首项</span>}
        {input && <button type="button" className="text-button" onClick={() => updateInput('')}>清空</button>}
        <MotionButton className="run-button" disabled={!input.trim()} onClick={() => inspect(input)}><ScanLine size={15} aria-hidden="true" />识别内容</MotionButton>
      </div>
    </div>
    {error && <p role="alert" className="smart-open-error">{error}</p>}
    {(['tool', 'workspace'] as const).map(kind => {
      const matches = suggestions.filter(match => match.kind === kind);
      if (!matches.length) return null;
      const button = (match: Suggestion) => <button type="button" className="smart-suggestion" key={match.id} onClick={() => onOpen(match)}>
        <span><strong>{match.name}</strong><small>{match.reason}</small></span><ArrowRight size={15} aria-hidden="true" />
      </button>;
      return <section key={kind} className="smart-open-results" aria-label={kind === 'tool' ? '本机工具' : '共享栏目'}>
        <p role="status">{kind === 'tool' ? '本机工具' : '共享栏目'} <span>{matches.length}</span></p>
        <div className="smart-suggestions">{matches.slice(0, 6).map(button)}</div>
        {matches.length > 6 && <details><summary>更多匹配（{matches.length - 6}）</summary>
          <div className="smart-suggestions disclosure-scroll">{matches.slice(6).map(button)}</div></details>}
      </section>;
    })}
  </section>;
}
