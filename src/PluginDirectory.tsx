import { useLayoutEffect, useState, type RefObject } from 'react';
import { Check, Copy, SlidersHorizontal, X } from 'lucide-react';
import ActionPopover from './ActionPopover';
import { copyText } from './motion-primitives';
import type { OfficialPlugin, PluginView } from './official-plugins';
import type { CatalogLanguage, CatalogOrder } from './plugin-directory';

export type DirectorySelection = {
  query: string;
  filter: string;
  category: string;
  additional: string;
  domain: string;
  choices: Record<string,string>;
  order: CatalogOrder;
  offset: number;
};

export function pluginGridCapacity(width: number, height: number) {
  const columns = width >= 1020 ? 4 : width >= 744 ? 3 : width >= 496 ? 2 : 1;
  // Match the compact card padding and icon below 1230px.
  const rows = Math.max(1, Math.floor((height + 12) / (width < 1230 ? 138 : 150)));
  return { columns, size: rows * columns };
}

export function usePluginPage(list: RefObject<HTMLDivElement | null>, count: number) {
  const [cell, setCell] = useState({ columns: 4, size: 20 });
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      const { columns, size } = pluginGridCapacity(width, height);
      setCell(previous => previous.size === size && previous.columns === columns ? previous : { columns, size });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [list]);
  const pages = Math.max(1, Math.ceil(count / cell.size));
  const page = Math.min(pages - 1, Math.floor(offset / cell.size));
  const start = page * cell.size;
  return { ...cell, page, pages, start, setOffset };
}

type Filters = {
  categories: Map<string, { name: string; id: string }>;
  counts: Map<string, Set<string>>;
  domains: Map<string, string>;
  language: CatalogLanguage;
  category: string;
  additional: string;
  domain: string;
  languageChanged: (value: CatalogLanguage) => void;
  categoryChanged: (id: string) => void;
  additionalChanged: (id: string) => void;
  domainChanged: (id: string) => void;
};

export function DirectoryFilters({ categories, counts, domains, language, category, additional, domain,
  languageChanged, categoryChanged, additionalChanged, domainChanged }: Filters) {
  const english = language === 'en';
  const enhanced = typeof CSS !== 'undefined' && CSS.supports?.('appearance', 'base-select');
  function categoryOption(item: { name: string; id: string }) {
    const count = counts.get(item.id)?.size ?? 0;
    const label = item.name + '（' + count + '）';
    return <option key={item.id} value={item.id} data-count={count} aria-label={label}>
      {enhanced ? item.name : label}
    </option>;
  }
  const chips = [
    { label: categories.get(category)?.name, clear: () => categoryChanged(additional) },
    { label: categories.get(additional)?.name, clear: () => additionalChanged('') },
    { label: domains.get(domain), clear: () => domainChanged('') },
  ];
  return <>
    <ActionPopover className="plugin-filter-options" label="筛选插件" keepOpen triggerClassName="secondary-button"
      trigger={<><SlidersHorizontal size={15} />筛选</>}>
      <label>目录语言
        <select aria-label="目录语言" value={language} onChange={event => languageChanged(event.target.value === 'en' ? 'en' : 'zh')}>
          <option value="zh">简体中文</option><option value="en">English</option>
        </select>
      </label>
      <label>插件分类
        <select aria-label="插件分类" aria-controls="official-plugin-groups" value={category} onChange={event => categoryChanged(event.target.value)}>
          <option value="">{english ? 'All categories' : '全部分类'}</option>
          {[...categories.values()].map(categoryOption)}
        </select>
      </label>
      {category && <label>并选分类
        <select aria-label="并选分类" value={additional} onChange={event => additionalChanged(event.target.value)}>
          <option value="">{english ? 'Add another category' : '同时显示另一分类'}</option>
          {[...categories.values()].filter(item => item.id !== category).map(categoryOption)}
        </select>
        <small>{english ? 'Matches either category.' : '同时显示两个分类中的插件。'}</small>
      </label>}
      {!!domains.size && <label>插件领域
        <select aria-label="插件领域" value={domains.has(domain) ? domain : ''} onChange={event => domainChanged(event.target.value)}>
          <option value="">{english ? 'All domains' : '全部领域'}</option>
          {[...domains].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>}
    </ActionPopover>
    {chips.map(({ label, clear }, index) => label &&
        <button className="plugin-filter-chip" type="button" key={index} aria-label={'移除筛选 ' + label}
          onClick={event => {
            event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('.plugin-filter-options > button')?.focus();
            clear();
          }}>{label}<X size={13}/></button>)}
  </>;
}

function LocalVersion({ plugin, checkUpdates }: { plugin: OfficialPlugin; checkUpdates?: () => Promise<OfficialPlugin[] | undefined> }) {
  const [checking, setChecking] = useState(false);
  const [feedback, setFeedback] = useState('');
  async function check() {
    if (checking || !checkUpdates) return;
    setChecking(true);
    const entries = await checkUpdates();
    const item = entries?.find(entry => entry.id === plugin.id);
    setFeedback(item?.listing === 'withdrawn' ? '已下架，仍可在本机管理。' :
      item?.online ? '在线目录版本 v' + item.version + '，返回列表可查看更新状态。' :
      entries ? '暂无匹配的在线版本，请返回列表核对本机状态。' : '暂时无法核对，请返回列表查看原因。');
    setChecking(false);
  }
  return <details>
    <summary>核对上架状态</summary>
    <p role="status">{feedback || (plugin.listing === 'withdrawn' ? '当前已下架。重新上架后可在此核对。' : '暂无在线版本可核对。')}</p>
    {checkUpdates && <button type="button" className="text-button" aria-disabled={checking} onClick={() => void check()}>
      {checking ? '正在核对…' : '重新核对'}
    </button>}
  </details>;
}

export function PackageInfo({ plugin, view, location, checkUpdates }: {
  plugin: OfficialPlugin; view: PluginView; location: string; checkUpdates?: () => Promise<OfficialPlugin[] | undefined>;
}) {
  const [copied, setCopied] = useState('');
  const command = 'devkit plugin install ' + plugin.id + (view === 'offline' ? ' --offline' : '');
  const path = Array.from(location);
  const line = (text: string) => <span className="plugin-copy-line">
    <code tabIndex={0} title={text}>{text === location && view === 'offline' && path.length > 20 ?
      <span className="plugin-package-path"><span>{path.slice(0, -12).join('')}</span>{path.slice(-12).join('')}</span> : text}</code>
    <button type="button" className="icon-button" title="复制" aria-label={'复制 ' + text} onClick={() =>
      void copyText(text).then(() => setCopied(text), () => setCopied('failed'))}>
      {copied === text ? <Check size={15} /> : <Copy size={15} />}
    </button>
  </span>;
  return <div className="plugin-package-info">
    {line(plugin.id)}
    {view === 'local' && (!plugin.online || plugin.listing === 'withdrawn') ? <LocalVersion plugin={plugin} checkUpdates={checkUpdates} /> :
      plugin.listing === 'withdrawn' ? <><strong>历史插件包</strong>{line(plugin.filename)}
        {view === 'offline' && location && line(location)}</> :
      view === 'lan' ? <><strong>共享插件包</strong>{line(location)}{line(plugin.filename)}<p>安装时会重新校验插件包。若共享内容有变，请刷新后重试。</p></> :
      <details><summary>安装命令与离线包</summary>
        <strong>安装命令</strong>{line(command)}
        <strong>{view === 'offline' ? '离线包路径' : '离线包文件名'}</strong>
        {view === 'offline' && location && line(location)}
        {line(plugin.filename)}
        <p>批量安装时将 plugin-catalog-v3.json 放在离线库根目录，单独导入时放在插件包旁。</p>
      </details>}
    {copied && <small role="status">{copied === 'failed' ? '请选中内容后手动复制。' : '已复制'}</small>}
  </div>;
}
