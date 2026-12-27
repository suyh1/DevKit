import { useEffect, useRef, useState } from 'react';
import { extensionKey, type Extension } from './AppearanceExtensions';
import { useConfirmation } from './Confirmation';
import { officialPluginStore, refreshOfficialPlugins, useOfficialPlugins } from './official-plugins';
import { themeLabel } from './themes';

type VisitorTheme = Extract<Extension, { tokensVersion: 1 }> & { revision: string };
const pages = { portal: '共享网页', transfer: '独立快传页' };
const isVisitorTheme = (entry: Extension): entry is VisitorTheme => 'tokensVersion' in entry && !!entry.revision;
const isShared = (entry: VisitorTheme, page: string) => entry.sharedWith?.includes(page) ?? false;

export function ThemeVisibility() {
  const { themeAccess } = useOfficialPlugins();
  const options = themeAccess.filter(isVisitorTheme);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const origin = useRef<HTMLInputElement | null>(null);
  const confirm = useConfirmation();
  useEffect(() => {
    if (busy) return;
    // A disabled checkbox loses focus during a write. Respect any subsequent focus change.
    if (document.activeElement === document.body) origin.current?.focus({ preventScroll: true });
    origin.current = null;
  }, [busy]);
  if (!options.length || !window.devkitPlugins) return null;

  const columns = Object.entries(pages).map(([page, title]) => {
    const entries = options.filter(entry => entry.surfaces.includes(page));
    const count = entries.filter(entry => isShared(entry, page)).length;
    return { page, title, entries, count, mixed: count > 0 && count < entries.length };
  });

  async function change(page: string, title: string, entries: VisitorTheme[], input: HTMLInputElement) {
    const enable = input.checked;
    const focused = input === document.activeElement;
    const changes = entries.filter(entry => isShared(entry, page) !== enable);
    const batch = entries.length > 1;
    const names = changes.map(entry => themeLabel(entry, options));
    setMessage('');
    if ((enable || batch) && !await confirm({
      title: enable ? '允许访客选择' + (batch ? '这些主题' : '该主题') + '？' : '停止提供全部主题？',
      detail: <div className="preference-changes">
        <strong>{title} · {batch ? changes.length + ' 个主题' : names[0]}</strong>
        {batch && <details><summary>查看主题名称</summary><ul>{names.map(name => <li key={name}>{name}</li>)}</ul></details>}
        <p>{enable ? '仅提供名称与配色，访客可自行选择。' : '使用这些主题的访客将恢复默认配色。'}本机配色保持不变。</p>
      </div>,
      primary: enable, confirm: enable ? '允许' : '停止提供', cancel: '取消',
    })) return;

    origin.current = focused ? input : null;
    setBusy(true);
    const failures: string[] = [];
    try {
      for (const entry of changes) {
        // The host replaces both grants in one write. Keep the other page's latest choice.
        const current = officialPluginStore.getSnapshot().themeAccess.find(e => extensionKey(e) === extensionKey(entry));
        try {
          if (!current || !isVisitorTheme(current) || current.revision !== entry.revision || !current.surfaces.includes(page))
            throw new Error('主题已变更，请重新选择。');
          if (isShared(current, page) === enable) continue;
          const allowed = current.sharedWith ?? [];
          await window.devkitPlugins!.request('share-theme', {
            id: current.provider, entry: current.localId ?? current.id, revision: current.revision,
            surfaces: enable ? [...allowed, page] : allowed.filter(s => s !== page),
          });
        } catch (error) {
          failures.push('「' + themeLabel(entry, options) + '」' + (error as Error).message);
        }
      }
      await refreshOfficialPlugins();
      if (failures.length) {
        setMessage(title + '有 ' + failures.length + ' 个主题未更新。' + failures[0]);
      } else {
        const summary = batch ? changes.length + ' 个主题' : '「' + names[0] + '」';
        setMessage(officialPluginStore.getSnapshot().error || title + (enable ? '已开放' : '已停止提供') + summary);
      }
    } finally {
      setBusy(false);
    }
  }

  return <details className="web-theme-access workbench-disclosure appearance-disclosure" onToggle={event => {
    if (!event.currentTarget.open) setMessage('');
  }}>
    <summary>
      <strong>访客可选的主题</strong>
      <span className="theme-access-counts">
        {columns.filter(c => c.entries.length).map(({ page, title, count }) => <span key={page}>{title} {count} 个</span>)}
      </span>
    </summary>
    <p>访客可自行选择配色，主题升级后需重新开放。{columns.some(c => c.entries.length > 1) && '勾选列标题可全选该页面支持的主题。'}</p>
    <div className="theme-access-list">
      <table aria-label="管理访客主题" aria-busy={busy}>
        <thead><tr>
          <th scope="col">主题</th>
          {columns.map(({ page, title, entries, count, mixed }) => <th scope="col" key={page}>
            {entries.length > 1 ? <label>
              <input className="form-check" type="checkbox" data-all-visibility={page} disabled={busy}
                aria-label={'全选' + title + '支持的主题'} checked={count === entries.length}
                ref={el => { if (el) el.indeterminate = mixed; }}
                onChange={event => {
                  // A native click clears indeterminate even if the confirmation is cancelled.
                  event.currentTarget.indeterminate = mixed;
                  void change(page, title, entries, event.currentTarget);
                }} />
              {title}
            </label> : title}
          </th>)}
        </tr></thead>
        <tbody>{options.map(entry => {
          const key = extensionKey(entry), name = themeLabel(entry, options);
          return <tr key={key} data-theme={key}>
            <th scope="row">
              <span className="theme-swatches" aria-hidden="true">
                {[entry.light.bg, entry.light.accent, entry.dark.bg].map((color, i) => <i key={i} style={{ background: color }} />)}
              </span>
              {name}
            </th>
            {columns.map(({ page, title }) => <td key={page}>
              {entry.surfaces.includes(page) ? <label>
                <input className="form-check" type="checkbox" data-visibility={page} disabled={busy}
                  aria-label={title + ' · ' + name} checked={isShared(entry, page)}
                  onChange={event => void change(page, title, [entry], event.currentTarget)} />
              </label> : <span aria-label="不支持" title="不支持">—</span>}
            </td>)}
          </tr>;
        })}</tbody>
      </table>
    </div>
    <small role="status">{busy ? '正在更新访客主题…' : message}</small>
  </details>;
}
