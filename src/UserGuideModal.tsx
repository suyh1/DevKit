import { useActiveCatalog } from './active-catalog';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, BookOpen, Check, Copy, RotateCcw, Search } from 'lucide-react';
import { sharedGroupFor, type SharedModuleGroupId, type WorkspaceModuleId } from './catalog';
import { workspaceModuleNav } from './ui';
import { sharedWorkspaceGuides as builtInGuides, type SharedWorkspaceGuide } from './shared-workspace-guides';
import { Modal } from './project-components';
import SegmentedControl from './SegmentedControl';
import { copyText } from './motion-primitives';
import { defaultOptions, type ToolId } from './tools';
import { searchToolResults } from './discovery';
import { experienceFor } from './tool-experience';
import { byAnalysis } from './analysis/catalog';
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
  onOpenTool?: (id: ToolId) => void;
}

// Keep interactive checklist progress during the current session so users can switch
// back and forth between a live workspace and its guide without losing their place.
import { useOfficialPlugins } from './official-plugins';
const sessionStepProgress = new Map<WorkspaceModuleId, number[]>();


export default function UserGuideModal(props: UserGuideModalProps) {
  const catalog = useActiveCatalog();
  if (!catalog.workspaceModules.length) return <Modal title="使用说明" close={props.close} closeLabel="关闭使用说明">
    <p>当前没有可用的共享栏目。</p>
  </Modal>;
  return <Guide {...props} catalog={catalog} />;
}

function Guide({
  catalog,
  close,
  initialTab = 'shared',
  initialGroup = 'all',
  initialModuleId,
  currentModuleId,
  availableModules,
  portal = false,
  onOpenWorkspace,
  onOpenTool,
}: UserGuideModalProps & { catalog: ReturnType<typeof useActiveCatalog> }) {
  const { tools, categories, workspaceModules, sharedModuleGroups, hasTool } = catalog;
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
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [selection, setSelectedId] = useState<WorkspaceModuleId>(defaultModule);
  const selectedId = moduleMap.has(selection) ? selection : defaultModule;
  const [mobilePane, setMobilePane] = useState<'directory' | 'detail'>(initialModuleId || currentModuleId ? 'detail' : 'directory');
  const [copiedKey, setCopiedKey] = useState('');
  const [feedback, setFeedback] = useState('');
  const [checkedSteps, setCheckedSteps] = useState<number[]>(() => sessionStepProgress.get(defaultModule) ?? []);
  const detailRef = useRef<HTMLDivElement>(null);
  const copyTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => { if (copyTimer.current) window.clearTimeout(copyTimer.current); }, []);

  useEffect(() => {
    setCheckedSteps(sessionStepProgress.get(selectedId) ?? []);
    if (detailRef.current) detailRef.current.scrollTop = 0;
  }, [selectedId]);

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
  }, [group, query, onlyAvailable, availableSet, workspaceModules]);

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
  const [toolQuery, setToolQuery] = useState('');
  const [toolCategory, setToolCategory] = useState('all');
  const toolMatches = useMemo(() => {
    const matches = toolQuery.trim() ? searchToolResults(toolQuery).map(result => result.item).filter(item => hasTool(item.id)) : tools;
    const category = categories.find(entry => entry.key === toolCategory);
    return category ? matches.filter(tool => category.ids.includes(tool.id)) : matches;
  }, [toolCategory, toolQuery, categories, tools, hasTool]);

  function selectModule(id: WorkspaceModuleId, openDetail = true) {
    setSelectedId(id);
    if (openDetail) setMobilePane('detail');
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
      title="使用说明"
      description={portal ? '与桌面端共享同一份使用指南，可按当前授权直接切换到对应共享栏目。' : '覆盖全部共享栏目的详细操作与实战接入指南，支持一键跳转至对应栏目操作。'}
      icon={<BookOpen size={18} aria-hidden="true" />}
      close={close}
      closeLabel="关闭使用说明"
      className="user-guide-dialog"
      wide
      feedback={feedback}
    >
      <div className="user-guide-shell">
        <div className="user-guide-topbar">
          <SegmentedControl
            label="使用说明范围"
            value={tab}
            onChange={(value) => setTab(value as 'shared' | 'tools')}
            options={[
              { value: 'shared', label: `共享栏目使用说明 (${workspaceModules.length})` },
              { value: 'tools', label: `本地工具使用说明 (${tools.length})` },
            ]}
          />
          <div className="user-guide-topbar-meta">
            {tab === 'shared' && currentModuleId && moduleMap.has(currentModuleId) && selectedId !== currentModuleId && (
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setGroup('all');
                  setQuery('');
                  selectModule(currentModuleId, true);
                }}
              >
                定位当前栏目：{moduleMap.get(currentModuleId)!.name}
              </button>
            )}
            {tab === 'shared' && portal && availableSet && (
              <span className="user-guide-tag" data-tone="ok">
                当前访客已开放 {availableSet.size} / {workspaceModules.length} 个栏目
              </span>
            )}
          </div>
        </div>

        {tab === 'shared' ? (
          <div className="user-guide-split" data-pane={mobilePane}>
            <aside className="user-guide-sidebar" aria-label="共享栏目说明目录">
              <div className="user-guide-search">
                <Search size={14} aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索栏目名、协议或场景…"
                  aria-label="搜索共享栏目使用说明"
                />
              </div>

              <div className="user-guide-group-pills" role="group" aria-label="按分组筛选">
                <button
                  type="button"
                  className="user-guide-pill"
                  aria-pressed={group === 'all'}
                  onClick={() => setGroup('all')}
                >
                  全部 ({workspaceModules.length})
                </button>
                {sharedModuleGroups.map((grp) => (
                  <button
                    key={grp.id}
                    type="button"
                    className="user-guide-pill"
                    aria-pressed={group === grp.id}
                    onClick={() => setGroup(grp.id)}
                  >
                    {grp.name} ({grp.ids.length})
                  </button>
                ))}
              </div>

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

              <div className="user-guide-list" role="navigation" aria-label="共享栏目列表">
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
                      <div className="user-guide-list-group-title">
                        <span>{grp.name}</span>
                        <span>{items.length}</span>
                      </div>
                      {items.map((mod) => {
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
                              <small>{sharedWorkspaceGuides[mod.id].tagline}</small>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ))
                )}
              </div>
            </aside>

            <article className="user-guide-detail" ref={detailRef} aria-label={`${selectedModule.name} 使用说明`}>
              {mobilePane === 'detail' && (
                <button
                  type="button"
                  className="secondary-button ops-mobile-back"
                  onClick={() => setMobilePane('directory')}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  <span>返回栏目目录</span>
                </button>
              )}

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

              <section className="user-guide-section">
                <h4>适用场景</h4>
                <ul className="user-guide-bullets">
                  {guide.scenarios.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </section>

              <section className="user-guide-section">
                <h4>前置条件与平台说明</h4>
                <ul className="user-guide-bullets">
                  {guide.prerequisites.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </section>

              <section className="user-guide-section">
                <div className="user-guide-section-head">
                  <h4>详细使用步骤（可勾选跟做进度：{checkedSteps.length} / {guide.steps.length}）</h4>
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
              </section>

              <section className="user-guide-section">
                <h4>典型接入与实战方案</h4>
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
              </section>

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

              <section className="user-guide-section">
                <h4>注意事项与实用技巧</h4>
                <ul className="user-guide-bullets">
                  {guide.tips.map((tip) => <li key={tip}>{tip}</li>)}
                </ul>
              </section>

              {guide.related.some(id => moduleMap.has(id)) && (
                <section className="user-guide-section">
                  <h4>联动栏目（点击切换说明，点箭头直达栏目）</h4>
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
                            <span>{relMod.name}</span>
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
            </article>
          </div>
        ) : (
          <div className="user-guide-tools">
            <div className="user-guide-tools-filters">
              <label className="user-guide-search"><Search size={14} aria-hidden="true" />
                <input type="search" aria-label="搜索本地工具说明" placeholder="搜索工具名或用途…" value={toolQuery} onChange={event => setToolQuery(event.target.value)} />
              </label>
              <select aria-label="工具分类" value={toolCategory} onChange={event => setToolCategory(event.target.value)}>
                <option value="all">全部工具</option>
                {categories.map(category => <option key={category.key} value={category.key}>{category.name}</option>)}
              </select>
            </div>
            {portal && <p>可在这里查阅用法，在 DevKit 桌面端打开对应工具。</p>}
            <div className="user-guide-tools-list">
              {!toolMatches.length && <p role="status">没有匹配的工具。可以换个用途或选择全部工具。</p>}
              {toolMatches.map(tool => {
                const experience = experienceFor(tool.id, defaultOptions[tool.id]);
                const file = byAnalysis.get(tool.id)?.ext === 'file';
                return <details key={tool.id}>
                  <summary>{tool.name} <small>{tool.english}</small></summary>
                  <p>{tool.description}</p>
                  <p>{file ? '选择文件' : experience.input} → {experience.action} → {experience.output}</p>
                  {experience.hint && <p>{experience.hint}</p>}
                  {!!onOpenTool && <button className="secondary-button" type="button" onClick={() => { close(); onOpenTool(tool.id); }}><ArrowUpRight size={14} />打开{tool.name}</button>}
                </details>;
              })}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
