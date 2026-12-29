import { readSessionClipboard } from './remote-clipboard';
import { adapterTypes } from '../shared/plugin-contract-v2.mjs';
import { useActiveCatalog } from './active-catalog';
import { SurfaceLight } from './SurfaceEffects';
import { TextArea, TextInput } from './TextControl';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowRight, Braces, CircleAlert, ClipboardPaste, FileUp, ListChecks, Pipette, ScanLine } from 'lucide-react';
import { MotionButton } from './Motion';
import { DETECTION_LIMIT, configSuggestion, type ConfigSuggestion, inspectContent, matchingFileTools, offlinePlugins, pluginSuggestion, type PluginSuggestion, type Suggestion } from './detection';
import { acceptsOverviewText } from './overview-input';
import { defaultOptions } from './tools';
import { experienceFor } from './tool-experience';
import { modShortcut } from './platform-keys';
import { isTaskQuery, matchFiles, searchProvider } from './task-discovery';
import { useTaskSuggestion } from './useTaskSuggestion';
import { openPluginManager, useOfficialPlugins } from './official-plugins';

import FileMeta from './FileMeta';
import { readText } from './files';

export type DetectedFile = { fileName: string; encoding: string };
export type OpenDetection = (match: Suggestion, file?: DetectedFile, selectedFiles?: readonly File[]) => void;
type OverviewMatch = Suggestion | PluginSuggestion | ConfigSuggestion;
const sampleIcons = { data: Braces, color: Pipette, tasks: ListChecks };

export default function SmartOpen({ onOpen }: { onOpen: OpenDetection }) {
  const { plugins, revisions, searchId } = useOfficialPlugins();
  const availableSearch = plugins.find(plugin => plugin.capability === adapterTypes.search);
  const samples = searchProvider?.samples ?? [];
  const { accepts, hasWorkspace, tools } = useActiveCatalog();
  const [manualId, setManualId] = useState('');
  const [manualFilter,setManualFilter]=useState('');
  const manualPicker=useRef<HTMLSelectElement>(null);
  const [input, setInput] = useState('');
  const [detected, setSuggestions] = useState<OverviewMatch[]>([]);
  const [unmatchedQuery, setUnmatchedQuery] = useState('');
  const { action, pending, unavailable, retry } = useTaskSuggestion(unmatchedQuery);
  const plainTextOnly = !!unmatchedQuery && !action;
  const suggestions = action ? [action] : detected.filter(accepts);
  const [error, setError] = useState('');
  const [beforeSample, setBeforeSample] = useState<string>();
  const root = useRef<HTMLElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  const typingTimer = useRef<number>(undefined);
  const composing = useRef(false);
  useEffect(() => () => window.clearTimeout(typingTimer.current), []);
  const [source, setSource] = useState<DetectedFile>();
  const [selectedFiles, setSelectedFiles] = useState<readonly File[]>();
  // A mixed selection can be inspected one file at a time. Only pass the
  // current file(s) to a tool, never the rest of the selection.
  const [review, setReview] = useState<{ files: readonly File[]; current: File }>();
  useEffect(() => {
    if (input && !selectedFiles) inspect(input, source?.fileName);
    else if (selectedFiles) {
      if (window.devkitPlugins && selectedFiles.every(file => /\.devkit-plugin$/i.test(file.name))) {
        setSuggestions([offlinePlugins]);
        return;
      }
      const match = matchFiles(selectedFiles);
      setSuggestions(match ? [match] : selectedFiles.length === 1 ? matchingFileTools(selectedFiles[0].name) : []);
    }
    // The search provider can finish loading after its package revision was published.
  }, [revisions, searchId]);
  function openMatch(match: OverviewMatch) {
    if (!accepts(match)) return;
    if (match.kind === 'plugin') openPluginManager(undefined, match.view,
      match===offlinePlugins && selectedFiles?.length===1 ? {singlePackage:true} : match.intent);
    else if (match.kind === 'config') window.dispatchEvent(new Event('devkit:open-config-storage'));
    else onOpen(match, source, selectedFiles);
  }
  const desktop = window.devkitDesktop;
  const pasteShortcut = modShortcut('V');
  const runShortcut = modShortcut('↵');

  function collapseMatches(event: KeyboardEvent<HTMLDetailsElement>) {
    if (event.key !== 'Escape' || !event.currentTarget.open) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.open = false;
    event.currentTarget.querySelector('summary')?.focus({ preventScroll: true });
  }

  function updateInput(value: string) {
    window.clearTimeout(typingTimer.current);
    generation.current++;
    setManualFilter(''); setManualId('');
    setBeforeSample(undefined);
    setSource(undefined);
    setReview(undefined);
    setSelectedFiles(undefined);
    setInput(value);
    setSuggestions([]);
    setUnmatchedQuery('');
    setError('');
  }

  function inspect(value: string, fileName?: string): OverviewMatch[] {
    window.clearTimeout(typingTimer.current);
    try {
      const desktopAction = window.devkitPlugins && (configSuggestion(value) || pluginSuggestion(value));
      const { suggestions: matches, plainText } = desktopAction ? { suggestions: [desktopAction], plainText: false } : inspectContent(value, fileName);
      const unresolved = plainText && isTaskQuery(value);
      setUnmatchedQuery(unresolved ? value : '');
      setSuggestions(matches);
      setError('');
      return unresolved ? [] : matches.filter(accepts);
    } catch (failure) {
      setSuggestions([]);
      setUnmatchedQuery('');
      setError(failure instanceof Error ? failure.message : '无法识别内容');
      return [];
    }
  }

  function inspectAfterTyping(value: string) {
    window.clearTimeout(typingTimer.current);
    if (value.trim() && value.length <= 160 && !/[\r\n]/.test(value)) {
      typingTimer.current = window.setTimeout(() => inspect(value), 180);
    }
  }

  async function importFiles(files: File[], group?: readonly File[]) {
    if (!files.length) return;
    window.clearTimeout(typingTimer.current);
    const generationAtStart = ++generation.current;
    setManualFilter('');setManualId('');
    setSuggestions([]);setUnmatchedQuery('');setError('');
    const row = group && { files: group, current: files[0] };
    function showFileTools(matches: OverviewMatch[]) {
      updateInput('');
      setReview(row);
      setSelectedFiles(files);
      setSuggestions(matches);
      editor.current?.focus();
    }
    if (window.devkitPlugins && files.every(file => /\.devkit-plugin$/i.test(file.name))) {
      showFileTools([offlinePlugins]);
      return;
    }
    const suggestion = matchFiles(files);
    if (suggestion && accepts(suggestion)) {
      showFileTools([suggestion]);
      return;
    }
    if (files.length > 1) {
      showFileTools([]);
      return;
    }
    const [file] = files;
    const fileTools = matchingFileTools(file.name);
    if (fileTools.some(match => match.id !== 'encoding-repair' && match.id !== 'file-signature')) {
      showFileTools(fileTools);
      return;
    }
    try {
      const { text, encoding } = await readText(file, { maxBytes: DETECTION_LIMIT * 4, maxCharacters: DETECTION_LIMIT });
      if (generationAtStart !== generation.current) return;
      setSelectedFiles(undefined);
      setReview(row);
      setBeforeSample(undefined);
      setInput(text);
      setSource({ fileName: file.name, encoding });
      inspect(text, file.name);
      if (!text.trim()) setError('文件中没有可识别的文本。');
      editor.current?.focus();
    } catch (failure) {
      if (generationAtStart !== generation.current) return;
      if (fileTools.length) showFileTools(fileTools);
      else {
        const message = failure instanceof Error ? failure.message : '读取文件失败';
        if (row) {
          showFileTools([]);
          setError(message);
        } else setError(file.name + ' · ' + message);
      }
    }
  }

  async function pasteAndInspect() {
    const attempt = ++generation.current;
    let text: string;
    try {
      text = await readSessionClipboard();
    } catch {
      if (attempt !== generation.current) return;
      editor.current?.focus();
      setError(`无法读取剪贴板，请在文本框内按 ${pasteShortcut}。`);
      return;
    }
    if (attempt !== generation.current) return;
    if (!text.trim()) {
      setError('剪贴板中没有文本，请直接输入内容。');
      return;
    }
    if (text.length > DETECTION_LIMIT) {
      setError('剪贴板超过 200,000 字符，请直接在目标工具中导入。');
      return;
    }
    updateInput(text);
    inspect(text);
  }

  const files = review?.files ?? selectedFiles;
  const paired = !review && files?.length===2 && suggestions.some(match=>match.kind==='tool');
  const separate = review || (!!files && files.length > 1 && (!suggestions.length || paired));
  const manualText=!!input.trim() && !selectedFiles && input.length<=DETECTION_LIMIT;
  const eligible=manualText ? tools.filter(tool=> acceptsOverviewText(tool.id, input.length) &&
    [tool.name,tool.english,tool.id].join(' ').toLowerCase().includes(manualFilter.trim().toLowerCase())) : [];
  const manual=eligible.find(tool=>tool.id===manualId) ?? (eligible.length===1?eligible[0]:undefined);
  function openManual(){
    if(!manual || !manualText)return;
    openMatch({kind:'tool',id:manual.id,name:manual.name,reason:'手动选择',input});
  }
  const rowError = review && error;
  const filled = !!(input || files || source);
  const availableSamples = samples.filter(sample => !sample.workspace || hasWorkspace(sample.workspace));
  // Never replace a file selection or its encoding with example text.
  const examples = !!availableSamples.length && !source && !selectedFiles &&
    <div className="intake-samples" role="group" aria-label="载入识别示例">
      <span>试用示例</span>
      {availableSamples.map(({ label, text, icon }) => {
        const Icon = sampleIcons[icon] ?? Braces;
        return <button type="button" key={label} onClick={() => {
          updateInput(text);
          if (input && input !== text) setBeforeSample(beforeSample ?? input);
          else setBeforeSample(beforeSample);
          inspect(text);
          editor.current?.focus();
        }}><Icon size={14} aria-hidden="true" />{label}</button>;
      })}
    </div>;

  return <section ref={root} className="smart-open" data-filled={filled} aria-label="内容识别" onDragOver={event => {
    if (event.dataTransfer.types.includes('Files')) event.preventDefault();
  }} onDrop={event => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    void importFiles(Array.from(event.dataTransfer.files));
  }} onKeyDown={event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [...(root.current?.querySelectorAll<HTMLButtonElement>('.smart-suggestion') ?? [])]
      .filter(item => item.getClientRects().length);
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (!items.length || event.nativeEvent.isComposing) return;
    if (index < 0) {
      const field = editor.current;
      if (event.target !== field || !field) return;
      const caretAtEdge = field.selectionStart === field.selectionEnd &&
        (event.key === 'ArrowDown' ? field.selectionEnd === field.value.length : field.selectionStart === 0);
      if (!event.altKey && !caretAtEdge) return;
    }
    event.preventDefault();
    const next = event.key === 'ArrowUp' ? (index < 0 ? items.length - 1 : index - 1) : index + 1;
    items[(next + items.length) % items.length].focus();
  }}>
    <SurfaceLight />
    <header className="intake-heading"><div><ScanLine size={17} /><h2>内容识别</h2></div>
      <small>仅在本机处理</small>
      <input ref={picker} type="file" hidden multiple aria-label="导入待识别文件" onChange={event => { void importFiles(Array.from(event.target.files ?? [])); event.target.value = ''; }} />
    </header>
    <div className="smart-open-input">
      {source && !review && <div className="intake-file"><FileMeta name={source.fileName} encoding={source.encoding} /></div>}
      {!!files?.length && <div className="intake-selection" role="group" aria-label="已选文件">
        <small>已选 {files.length} 个文件 · 共 {files.reduce((bytes, file) => bytes + file.size, 0).toLocaleString()} 字节
          {separate && ' · 可逐个识别'}</small>
        {paired && <button type="button" className="text-button" onClick={()=>void importFiles([...files].reverse())}>交换 A / B</button>}
        {review && files.length===2 && <button type="button" className="text-button" onClick={()=>void importFiles([...files])}>重新识别两份文件</button>}
        {files.map((file, index) => {
          const current = file === review?.current;
          return <div className="intake-file" key={index} data-current={current || undefined}>
            {paired && <strong>{index===0?'A':'B'}</strong>}
            <FileMeta name={file.name} encoding={current && source ? source.encoding : file.size.toLocaleString() + ' 字节'} />
            {separate && <button type="button" className="text-button" aria-label={'识别文件 ' + file.name}
              aria-pressed={current} onClick={() => void importFiles([file], files)}>{current ? '当前文件' : '识别'}</button>}
            <button type="button" className="text-button" aria-label={'移除文件 ' + file.name} onClick={() => {
              if (files.length === 1) { updateInput(''); editor.current?.focus(); }
              else void importFiles(files.filter((_, i) => i !== index));
            }}>移除</button>
            {current && rowError && <span role="alert" className="smart-open-error">{rowError}</span>}
          </div>;
        })}
      </div>}
      <TextArea embedded ref={editor} aria-label="待识别内容" rows={1} maxLength={DETECTION_LIMIT} value={input}
        placeholder={searchProvider ? "描述要做的事、粘贴内容，或拖入文件…" : "输入工具名称、插件命令，或拖入文件…"} spellCheck={false}
        onCompositionStart={() => { composing.current = true; window.clearTimeout(typingTimer.current); }}
        onCompositionEnd={event => { composing.current = false; inspectAfterTyping(event.currentTarget.value); }}
        onKeyDown={event => {
          if (!event.nativeEvent.isComposing && (event.ctrlKey || event.metaKey) && event.key === 'Enter' && (input.trim() || suggestions.length)) {
            event.preventDefault();
            const matches = plainTextOnly ? [] : suggestions.length ? suggestions : inspect(input, source?.fileName);
            if (matches[0]) openMatch(matches[0]);
            else manualPicker.current?.focus();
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
          else if (!composing.current) inspectAfterTyping(value);
        }} />
      {!filled && examples}
      <div className="smart-open-actions">
        <button className="secondary-button intake-import" type="button" onClick={() => picker.current?.click()}><FileUp size={15} />导入文件</button>
        {desktop ? <MotionButton className="secondary-button smart-open-paste" onClick={() => editor.current?.focus()}>
          <ClipboardPaste size={14} />输入内容<kbd>{pasteShortcut}</kbd>
        </MotionButton> : <MotionButton className="secondary-button smart-open-paste" onClick={pasteAndInspect}>
          <ClipboardPaste size={14} />粘贴并识别
        </MotionButton>}
        {filled && examples}
        {beforeSample && <button type="button" className="text-button" onClick={() => {
          updateInput(beforeSample);
          inspect(beforeSample);
          editor.current?.focus();
        }}>还原输入</button>}
        {filled && <button type="button" className="text-button" onClick={() => { updateInput(''); editor.current?.focus(); }}>清空</button>}
        <MotionButton className="run-button" disabled={!input.trim()} onClick={() => { if(!inspect(input, source?.fileName).length)manualPicker.current?.focus(); }}><ScanLine size={15} aria-hidden="true" />识别内容</MotionButton>
      </div>
    </div>
    {!searchProvider && !suggestions.length && <p className="smart-open-status">
      {manualText?'可直接选择工具，原文会保留在这里。':'可输入工具名、导入文件，或粘贴文本后手动选择。'}
      {window.devkitPlugins && <button type="button" className="text-button" onClick={() => openPluginManager(availableSearch?.id)}>启用识别{availableSearch ? ' · '+availableSearch.name : ''}</button>}
    </p>}
    {manualText && <div className="manual-intake">
      <label>选择工具并带入
        <TextInput type="search" placeholder="按名称筛选" aria-label="筛选能接收文本的工具"
          value={manualFilter} onChange={e=>{setManualFilter(e.target.value);setManualId('')}}/>
      </label>
      <select ref={manualPicker} aria-label="选择接收文本的工具" value={manual?.id || ''} onChange={e=>setManualId(e.target.value)}>
        <option value="">{eligible.length?'选择本机工具（'+eligible.length+'）':'没有匹配的文本工具'}</option>
        {eligible.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      <button type="button" className="secondary-button" disabled={!manual} onClick={openManual}>新建并带入</button>
      {manual && <small>{manual.name} · {input.length.toLocaleString()} 字符{review?' · 仅带入 '+review.current.name:''} · 保留原有任务</small>}
    </div>}
    {selectedFiles?.length===1 && suggestions.includes(offlinePlugins) && <p className="smart-open-status">下一步重新选择该安装包，核对来源和版本后再决定是否安装。</p>}
    {error && !rowError && <p role="alert" className="smart-open-error"><CircleAlert aria-hidden="true" size={16} /><span>{error}</span></p>}
    {detected.length > 0 && !suggestions.length && !plainTextOnly && <p role="status" className="smart-open-status">没有找到匹配的操作。</p>}
    {plainTextOnly && <p role="status" className="smart-open-status">{pending ? '正在本地匹配操作…'
      : unavailable ? <>本地语义匹配暂不可用。 <button type="button" className="text-button" onClick={retry}>重试</button></>
      : '没有找到明确匹配的操作。'}</p>}
    {(['tool', 'workspace', 'plugin', 'config'] as const).map(kind => {
      const matches = suggestions.filter(match => match.kind === kind);
      if (!matches.length) return null;
      const button = (match: OverviewMatch) => {
        if (match.kind === 'plugin' || match.kind === 'config') return <button type="button" className="smart-suggestion" key={match.id} onClick={() => openMatch(match)}>
          <span><strong>{match.name}</strong><small>{match.reason}</small></span><ArrowRight size={15} aria-hidden="true" />
        </button>;
        return <button type="button" className="smart-suggestion" key={match.id} onClick={() => openMatch(match)}>
        <span><strong>{match.taskAction ? match.reason : match.name}</strong><small>{match.taskAction ? match.name : match.reason}</small>
        {match.kind==='tool' && (paired ? <small className="smart-target">新建并带入 A 和 B</small> :
          review ? <small className="smart-target">仅打开 {review.current.name}</small> :
          match.input!==undefined && <small className="smart-target">新建并带入 · 保留已有任务</small>)}
        {match.kind==='workspace' && !!(match.workspaceInput || match.httpDraft || match.hostDraft || match.payload || match.service) && <small className="smart-target">带入草稿，核对后再操作</small>}{match.kind === 'tool' && match.input !== undefined && <small className="smart-target">{experienceFor(match.id, { ...defaultOptions[match.id], ...match.options }).action}</small>}</span><ArrowRight size={15} aria-hidden="true" />
      </button>;
      };
      if (plainTextOnly) return <details key={unmatchedQuery} className="smart-open-results" onKeyDown={collapseMatches}><summary>作为普通文本处理</summary>
        <div className="smart-suggestions">{matches.map(button)}</div></details>;
      const label = { tool: '本机工具', workspace: '共享栏目', plugin: '官方插件', config: '备份与恢复' }[kind];
      return <section key={kind} className="smart-open-results" aria-label={label}>
        <p role="status">{label} <span>{matches.length}</span>
            {matches.includes(suggestions[0]) && <span className="smart-open-match-pill">已匹配 {suggestions.length} 项 · Alt + ↓ 选择 · {runShortcut} 打开首项</span>}
          </p>
        <div className="smart-suggestions">{matches.slice(0, 6).map(button)}</div>
        {matches.length > 6 && <details onKeyDown={collapseMatches}><summary>更多匹配（{matches.length - 6}）</summary>
          <div className="smart-suggestions disclosure-scroll">{matches.slice(6).map(button)}</div></details>}
      </section>;
    })}
  </section>;
}
