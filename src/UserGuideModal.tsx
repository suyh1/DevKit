import { useActiveCatalog } from './active-catalog';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, BookOpen, Check, Copy, RotateCcw, Search } from 'lucide-react';
import { sharedGroupFor, type SharedModuleGroupId, type WorkspaceModuleId } from './catalog';
import { workspaceModuleNav } from './ui';
import { sharedWorkspaceGuides as builtInGuides, type SharedWorkspaceGuide } from './shared-workspace-guides';
import { Modal } from './project-components';
import SegmentedControl from './SegmentedControl';
import { copyText } from './motion-primitives';
import type { ToolId } from './tools';
import { ToolGuide, useGuideList, type OpenGuideTool, type GuidePane } from './ToolGuide';
import './user-guide.css';

export interface UserGuideModalProps {
  close: () => void;
  initialTab?: 'shared' | 'tools';
  initialGroup?: SharedModuleGroupId | 'all';
  initialModuleId?: WorkspaceModuleId;
  currentModuleId?: WorkspaceModuleId;
  availableModules?: readonly WorkspaceModuleId[];
  portal?: boolean;
  onOpenWorkspace?: (id: WorkspaceModuleId) => void;
  initialToolId?: ToolId;
  onOpenTool?: OpenGuideTool;
}

// Keep interactive checklist progress during the current session so users can switch
// back and forth between a live workspace and its guide without losing their place.
import { useOfficialPlugins } from './official-plugins';
const sessionStepProgress = new Map<WorkspaceModuleId, number[]>();


export default function UserGuideModal(props: UserGuideModalProps) {
  const catalog = useActiveCatalog();
  const [pane, setPane] = useState<GuidePane>(props.initialToolId ? 'detail' : 'directory');
  const open: OpenGuideTool | undefined = props.onOpenTool && ((id, example) => {
    props.close(); props.onOpenTool?.(id, example);
  });
  if (!catalog.workspaceModules.length) {
    const back = () => {
      if (pane === 'directory' || !window.matchMedia('(max-width: 900px)').matches) return false;
      setPane('directory');
      return true;
    };
    return <Modal title="使用说明" close={props.close} closeLabel="关闭使用说明" className="user-guide-dialog" wide
      onEscape={back} headerActions={pane === 'detail' && <button type="button" className="text-button guide-to-list" onClick={back}>
        <ArrowLeft size={14}/>返回目录</button>}>
      <div className="user-guide-shell"><ToolGuide open={open} initial={props.initialToolId} pane={pane} onDetail={() => setPane('detail')}/></div>
    </Modal>;
  }
  return <Guide {...props} catalog={catalog} />;
}

function Guide({
  catalog,
  close,
  initialTab = 'shared',
  initialGroup = 'all',
  initialModuleId,
  initialToolId,
  currentModuleId,
  availableModules,
  portal = false,
  onOpenWorkspace,
  onOpenTool,
}: UserGuideModalProps & { catalog: ReturnType<typeof useActiveCatalog> }) {
  const { tools, workspaceModules, sharedModuleGroups } = catalog;
  const {registry}=useOfficialPlugins();
  const hostGuide=builtInGuides['lan-hosts'];
  const sharedWorkspaceGuides=useMemo(()=>Object.fromEntries(workspaceModules.map(m=>[m.id,
    (registry.sharing?.[m.id]?.guide as SharedWorkspaceGuide | undefined) ?? (m.id==='lan-hosts' && hostGuide ? {
      ...hostGuide,tips:[...hostGuide.tips,...Object.values(registry.sessions ?? {}).flatMap(p=>p.tips ?? [])],
      keywords:[...hostGuide.keywords,...Object.values(registry.sessions ?? {}).map(p=>p.name)],
    } : builtInGuides[m.id]) ?? {
      id:m.id,tagline:m.name,summary:m.description,scenarios:[],prerequisites:[],steps:[],playbooks:[],
      permissions:[],storage:'由插件管理',tips:[],related:[],keywords:[],
    }
  ])) as Record<WorkspaceModuleId,SharedWorkspaceGuide>,[workspaceModules,registry,hostGuide]);
  const moduleMap = useMemo(() => new Map(workspaceModules.map(item => [item.id, item])), [workspaceModules]);
  const availableSet = useMemo(
    () => (availableModules ? new Set<WorkspaceModuleId>(availableModules) : null),
    [availableModules],
  );
  const defaultModule = useMemo<WorkspaceModuleId>(() => {
    if (initialModuleId && moduleMap.has(initialModuleId)) return initialModuleId;
    if (currentModuleId && moduleMap.has(currentModuleId)) return currentModuleId;
    if (initialGroup !== 'all') {
      const grp = sharedModuleGroups.find((g) => g.id === initialGroup);
      if (grp?.ids.length) return grp.ids[0];
    }
    if (availableModules?.length) return availableModules[0];
    return workspaceModules[0].id;
  }, [initialModuleId, currentModuleId, initialGroup, availableModules, moduleMap, sharedModuleGroups, workspaceModules]);

  const [tab, setTab] = useState<'shared' | 'tools'>(initialTab);
  const [group, setGroup] = useState<SharedModuleGroupId | 'all'>(initialGroup);
  const [query, setQuery] = useState('');
  const [onlyAvailable, setOnlyAvailable] = useState(() => !!(portal && availableSet?.size));
  const [selection, setSelectedId] = useState<WorkspaceModuleId>(defaultModule);
  const selectedId = moduleMap.has(selection) ? selection : defaultModule;
  const [mobilePane, setMobilePane] = useState<GuidePane>(initialToolId || initialModuleId || currentModuleId ? 'detail' : 'directory');
  const [expanded, setExpanded] = useState<SharedModuleGroupId | null>(sharedGroupFor(defaultModule).id);
  const [history, setHistory] = useState<WorkspaceModuleId[]>([]);
  const listRef = useGuideList(mobilePane, selectedId);
  const positions = useRef(new Map<string, number>());
  const disclosures = useRef(new Map<string, string[]>());
  const pendingDetail = useRef(false);
  const remember = () => {
    const article = detailRef.current;
    if (!article?.clientHeight) return;
    positions.current.set(selectedId, article.scrollTop);
    disclosures.current.set(selectedId, [...article.querySelectorAll<HTMLDetailsElement>('details[open]')].map(item => item.dataset.section!));
  };
  const [copiedKey, setCopiedKey] = useState('');
  const [feedback, setFeedback] = useState('');
  const [checkedSteps, setCheckedSteps] = useState<number[]>(() => sessionStepProgress.get(defaultModule) ?? []);
  const detailRef = useRef<HTMLElement>(null);
  const copyTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => { if (copyTimer.current) window.clearTimeout(copyTimer.current); }, []);

  useLayoutEffect(() => {
    if (tab !== 'shared') return;
    const article = detailRef.current;
    if (!article) return;
    const sections = disclosures.current.get(selectedId) ?? [];
    for (const item of article.querySelectorAll<HTMLDetailsElement>('details[data-section]')) {
      item.open = sections.includes(item.dataset.section!);
    }
    article.scrollTop = positions.current.get(selectedId) ?? 0;
    if (pendingDetail.current) {
      pendingDetail.current = false;
      article.focus({ preventScroll: true });
    }
  }, [selectedId, tab, mobilePane]);

  const filteredModules = useMemo(() => {
    const q = query.trim().toLowerCase();
    return workspaceModules.filter((mod) => {
      if (group !== 'all' && !(sharedGroupFor(mod.id).id === group)) return false;
      if (onlyAvailable && availableSet && !availableSet.has(mod.id)) return false;
      if (!q) return true;
      const g = sharedWorkspaceGuides[mod.id];
      const haystack = [
        mod.name,
        mod.id,
        mod.description,
        g.tagline,
        g.summary,
        ...g.keywords,
        ...g.scenarios,
      ].join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }, [group, query, onlyAvailable, availableSet, workspaceModules, sharedWorkspaceGuides]);

  const groupedList = useMemo(() => {
    return sharedModuleGroups
      .map((grp) => ({
        group: grp,
        items: filteredModules.filter((m) => (grp.ids as readonly string[]).includes(m.id)),
      }))
      .filter((entry) => entry.items.length > 0);
  }, [filteredModules, sharedModuleGroups]);

  const selectedModule = moduleMap.get(selectedId) ?? workspaceModules[0];
  const guide = sharedWorkspaceGuides[selectedModule.id];
  const selectedGroup = sharedGroupFor(selectedModule.id);
  const SelectedIcon = workspaceModuleNav[selectedModule.id].Icon;
  const canJumpSelected = Boolean(onOpenWorkspace && (!availableSet || availableSet.has(selectedModule.id)));
  function selectModule(id: WorkspaceModuleId, rememberRoute = true) {
    remember();
    if (id !== selectedId && rememberRoute) setHistory(previous => [...previous, selectedId].slice(-32));
    setCheckedSteps(sessionStepProgress.get(id) ?? []);
    setSelectedId(id);
    setExpanded(sharedGroupFor(id).id);
    pendingDetail.current = true;
    setMobilePane('detail');
    if (selectedId === id && mobilePane === 'detail') {
      pendingDetail.current = false;
      detailRef.current?.focus({ preventScroll: true });
    }
  }
  function previousGuide() {
    const id = history.at(-1);
    if (!id || !moduleMap.has(id)) return;
    setHistory(items => items.slice(0, -1));
    selectModule(id, false);
  }
  function backToList() {
    if (mobilePane === 'directory' || !window.matchMedia('(max-width: 900px)').matches) return false;
    remember();
    setMobilePane('directory');
    return true;
  }

  function toggleStep(index: number) {
    setCheckedSteps((prev) => {
      const next = prev.includes(index) ? prev.filter((item) => item !== index) : [...prev, index].sort((a, b) => a - b);
      sessionStepProgress.set(selectedModule.id, next);
      return next;
    });
  }

  function resetSteps() {
    sessionStepProgress.delete(selectedModule.id);
    setCheckedSteps([]);
  }

  async function handleCopy(key: string, text: string) {
    try { await copyText(text); }
    catch {
      setFeedback('剪贴板不可用，请选中代码手动复制。');
      return;
    }
    setCopiedKey(key);
    setFeedback('配置片段已复制到剪贴板');
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => {
      setCopiedKey('');
      setFeedback('');
    }, 2200);
  }

  function jumpToWorkspace(id: WorkspaceModuleId) {
    if (!onOpenWorkspace) return;
    if (availableSet && !availableSet.has(id)) return;
    close();
    onOpenWorkspace(id);
  }

  return (
    <Modal
      title={portal && currentModuleId && selectedModule && tab === 'shared' ? selectedModule.name + ' · 使用说明' : '使用说明'}
      description={portal && !availableSet ? '登录后可进入主机为你开放的栏目。' : undefined}
      onEscape={backToList}
      headerActions={<div className="user-guide-topbar">
        {mobilePane === 'detail' && <button type="button" className="text-button guide-to-list" onClick={backToList}>
          <ArrowLeft size={14} aria-hidden/>返回目录
        </button>}
        {tab === 'shared' && !!history.length && <button type="button" className="text-button guide-previous"
          onClick={previousGuide} aria-label="返回上篇说明"><ArrowLeft size={14} aria-hidden/><span>上一篇</span></button>}
        <SegmentedControl label="使用说明范围" value={tab} onChange={value => {
          if (value === tab) return;
          remember(); setTab(value as 'shared' | 'tools'); setMobilePane('directory');
        }} options={[
          { value: 'shared', label: '共享栏目', content: <span title={workspaceModules.length + ' 个栏目'}>共享栏目</span> },
          { value: 'tools', label: '本地工具', content: <span title={tools.length + ' 个工具'}>本地工具</span> },
        ]}/>
      </div>}
      icon={<BookOpen size={18} aria-hidden="true" />}
      close={close}
      closeLabel="关闭使用说明"
      className="user-guide-dialog"
      wide
      feedback={feedback}
    >
      <div className="user-guide-shell">
        {tab === 'shared' ? (
          <div className="user-guide-split" data-pane={mobilePane}>
            <aside className="user-guide-sidebar" aria-label="共享栏目说明目录">
              <div className="user-guide-search">
                <Search size={14} aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={event => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing && filteredModules.length) selectModule(filteredModules[0].id);
                  }}
                  placeholder="搜索栏目、协议或场景"
                  aria-label="搜索共享栏目使用说明"
                />
              </div>

              <select aria-label="按分组筛选" value={group} onChange={event => {
                const next = event.target.value as typeof group;
                setGroup(next);
                setExpanded(next === 'all' ? selectedGroup.id : next);
              }}>
                <option value="all">全部栏目（{workspaceModules.length}）</option>
                {sharedModuleGroups.map(item => <option key={item.id} value={item.id}>{item.name}（{item.ids.length}）</option>)}
              </select>
              {currentModuleId && moduleMap.has(currentModuleId) && selectedId !== currentModuleId && (
                <button type="button" className="text-button" onClick={() => { setGroup('all'); setQuery(''); selectModule(currentModuleId); }}>
                  定位当前栏目 · {moduleMap.get(currentModuleId)!.name}
                </button>
              )}
              {portal && availableSet && (
                <label className="user-guide-only-available">
                  <input
                    type="checkbox"
                    checked={onlyAvailable}
                    onChange={(e) => setOnlyAvailable(e.target.checked)}
                  />
                  <span>仅看当前已开放栏目 ({availableSet.size})</span>
                </label>
              )}

              <div ref={listRef} className="user-guide-list" role="navigation" aria-label="共享栏目列表">
                {groupedList.length === 0 ? (
                  <p className="category-filter-empty">
                    没有匹配的栏目说明
                    {(query || group !== 'all' || onlyAvailable) && (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => { setQuery(''); setGroup('all'); setOnlyAvailable(false); }}
                      >
                        重置筛选
                      </button>
                    )}
                  </p>
                ) : (
                  groupedList.map(({ group: grp, items }) => (
                    <div className="user-guide-list-group" key={grp.id}>
                      <button type="button" className="user-guide-list-group-title"
                        aria-expanded={!!query.trim() || expanded === grp.id}
                        onClick={() => {
                          if (query.trim()) setQuery('');
                          setExpanded(expanded === grp.id && !query.trim() ? null : grp.id);
                        }}>
                        <span>{grp.name}</span><span>{items.length}</span>
                      </button>
                      {(!!query.trim() || expanded === grp.id) && items.map((mod) => {
                        const ItemIcon = workspaceModuleNav[mod.id].Icon;
                        const isCurrent = mod.id === currentModuleId;
                        const isGranted = !availableSet || availableSet.has(mod.id);
                        return (
                          <button
                            key={mod.id}
                            type="button"
                            className="user-guide-item"
                            aria-current={mod.id === selectedModule.id ? 'true' : undefined}
                            onClick={() => selectModule(mod.id, true)}
                          >
                            <span className="user-guide-item-icon" aria-hidden="true">
                              <ItemIcon size={15} />
                            </span>
                            <span className="user-guide-item-body">
                              <span className="user-guide-item-head">
                                <strong>{mod.name}</strong>
                                {isCurrent && <span className="user-guide-tag" data-tone="accent">当前</span>}
                                {portal && availableSet && (
                                  <span className="user-guide-tag" data-tone={isGranted ? 'ok' : undefined}>
                                    {isGranted ? '已开放' : '未开放'}
                                  </span>
                                )}
                              </span>

                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>
            </aside>

            <article key={selectedModule.id} className="user-guide-detail" ref={detailRef}
              tabIndex={-1} data-modal-focus={mobilePane === 'detail' || undefined} aria-label={selectedModule.name + ' 使用说明'}>
              <header className="user-guide-hero">
                <div className="user-guide-hero-title">
                  <span className="user-guide-hero-icon" aria-hidden="true">
                    <SelectedIcon size={20} />
                  </span>
                  <div>
                    <h3>{selectedModule.name}</h3>
                    <div className="user-guide-hero-meta">
                      <span className="user-guide-tag" data-tone="accent">{selectedGroup.name}</span>
                      {selectedModule.id === currentModuleId && (
                        <span className="user-guide-tag" data-tone="ok">正在查看此栏目</span>
                      )}
                      {portal && availableSet && !availableSet.has(selectedModule.id) && (
                        <span className="user-guide-tag">当前访客未开放（需主机管理员在「局域网共享」中启用）</span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="user-guide-hero-actions">
                  {canJumpSelected && (
                    selectedModule.id === currentModuleId ? (
                      <button type="button" className="run-button" onClick={close}>
                        返回当前栏目继续操作
                      </button>
                    ) : (
                      <button type="button" className="run-button" onClick={() => jumpToWorkspace(selectedModule.id)}>
                        <span>{portal ? '切换到此栏目' : '前往此栏目'}</span>
                        <ArrowUpRight size={14} aria-hidden="true" />
                      </button>
                    )
                  )}
                </div>
              </header>

              <p className="user-guide-summary">{guide.summary}</p>

              {!!guide.steps.length && <section className="user-guide-section">
                <div className="user-guide-section-head">
                  <h4>开始使用（{checkedSteps.length} / {guide.steps.length}）</h4>
                  {checkedSteps.length > 0 && (
                    <button type="button" className="text-button" onClick={resetSteps}>
                      <RotateCcw size={13} aria-hidden="true" />
                      <span>重置勾选</span>
                    </button>
                  )}
                </div>
                <div className="user-guide-checklist">
                  {guide.steps.map((step, index) => {
                    const done = checkedSteps.includes(index);
                    return (
                      <label key={step.title} className="user-guide-step" data-done={done ? 'true' : undefined}>
                        <input
                          type="checkbox"
                          checked={done}
                          onChange={() => toggleStep(index)}
                        />
                        <span className="user-guide-step-num" aria-hidden="true">{index + 1}</span>
                        <span className="user-guide-step-body">
                          <strong>{step.title}</strong>
                          <p>{step.detail}</p>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </section>}
              {guide.related.some(id => moduleMap.has(id)) && (
                <section className="user-guide-section">
                  <h4>相关说明</h4>
                  <div className="user-guide-related">
                    {guide.related.map((relId) => {
                      const relMod = moduleMap.get(relId);
                      if (!relMod) return null;
                      const RelIcon = workspaceModuleNav[relId].Icon;
                      const relCanJump = Boolean(onOpenWorkspace && (!availableSet || availableSet.has(relId)));
                      return (
                        <span className="user-guide-related-chip" key={relId}>
                          <button
                            type="button"
                            onClick={() => {
                              setGroup('all');
                              setQuery('');
                              selectModule(relId, true);
                            }}
                            title={`查看「${relMod.name}」使用说明`}
                          >
                            <RelIcon size={13} aria-hidden="true" />
                            <span>查看{relMod.name}</span>
                          </button>
                          {relCanJump && (
                            <button
                              type="button"
                              className="user-guide-related-go"
                              aria-label={`前往${relMod.name}`}
                              title={`直接前往「${relMod.name}」`}
                              onClick={() => jumpToWorkspace(relId)}
                            >
                              <ArrowUpRight size={13} aria-hidden="true" />
                            </button>
                          )}
                        </span>
                      );
                    })}
                  </div>
                </section>
              )}
              <section className="user-guide-section">
                <h4>共享权限与数据存储</h4>
                <dl className="user-guide-perm-list">
                  {guide.permissions.map((perm) => (
                    <div className="user-guide-perm-item" key={perm.key}>
                      <dt>{perm.key}</dt>
                      <dd>{perm.detail}</dd>
                    </div>
                  ))}
                </dl>
                <p className="user-guide-storage"><strong>数据位置：</strong>{guide.storage}</p>
              </section>

              {!!guide.prerequisites.length && <details className="guide-fold" data-section="requirements">
                <summary>前置条件与平台说明</summary>
                <ul className="user-guide-bullets">
                  {guide.prerequisites.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </details>}
              {!!guide.scenarios.length && <details className="guide-fold" data-section="scenarios">
                <summary>适用场景</summary>
                <ul className="user-guide-bullets">
                  {guide.scenarios.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </details>}
              {!!guide.playbooks.length && <details className="guide-fold" data-section="examples">
                <summary>典型接入与实战方案</summary>
                <div className="user-guide-playbooks">
                  {guide.playbooks.map((pb, idx) => {
                    const codeKey = `${selectedModule.id}-pb-${idx}`;
                    const copied = copiedKey === codeKey;
                    return (
                      <div className="user-guide-playbook" key={pb.title}>
                        <div className="user-guide-playbook-head">
                          <strong>{pb.title}</strong>
                          {pb.badge && <span className="user-guide-tag" data-tone="accent">{pb.badge}</span>}
                        </div>
                        <p>{pb.summary}</p>
                        <ol>
                          {pb.steps.map((line) => <li key={line}>{line}</li>)}
                        </ol>
                        {pb.code && (
                          <div className="user-guide-code">
                            <div className="user-guide-code-bar">
                              <span>{pb.code.label}</span>
                              <button
                                type="button"
                                className="text-button"
                                onClick={() => void handleCopy(codeKey, pb.code!.content)}
                              >
                                {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                                <span>{copied ? '已复制' : '复制片段'}</span>
                              </button>
                            </div>
                            <pre>{pb.code.content}</pre>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </details>}
              {!!guide.tips.length && <details className="guide-fold" data-section="tips">
                <summary>注意事项与实用技巧</summary>
                <ul className="user-guide-bullets">
                  {guide.tips.map((tip) => <li key={tip}>{tip}</li>)}
                </ul>
              </details>}
            </article>
          </div>
        ) : (
          <ToolGuide initial={initialToolId} pane={mobilePane} onDetail={() => setMobilePane('detail')}
            open={onOpenTool && ((id, example) => { close(); onOpenTool(id, example); })}/>
        )}
      </div>
    </Modal>
  );
}
