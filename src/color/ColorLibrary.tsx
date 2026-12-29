import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Download, Star, Trash2, X } from 'lucide-react';
import { useMotionList } from '../Motion';
import { hexColor, paletteExport, parseColor } from '../colors';
import { focusVisible } from '../surface-layout';
import { restoreFavorites } from './color-view';
import { useColor } from './ColorSession';
import { ColorSample } from './ColorParts';

function Favorites({ limit }: { limit: number }) {
  const { favorites, color, onPrimary } = useColor();
  return (
    <div className="rp-line color-quick">
      {favorites.slice(0, limit).map((hex) => (
        <button
          key={hex}
          aria-label={'使用收藏色 ' + hex}
          title={hex}
          aria-pressed={!!color && hex === hexColor(color)}
          onClick={() => onPrimary(hex)}
        >
          <ColorSample value={hex} />
        </button>
      ))}
    </div>
  );
}
export function LibraryEntry({ label = '我的收藏色' }: { label?: string }) {
  const { library, setLibrary, libraryEntry } = useColor();
  return (
    <button
      type="button"
      className="text-button"
      ref={libraryEntry}
      aria-expanded={library}
      onClick={() => setLibrary(!library)}
    >
      <Star size={14} />
      {label}
    </button>
  );
}
export function CompactFavorites() {
  const { favorites, setLibrary } = useColor();
  return (
    <footer className="color-compact">
      <div className="rp-line">
        <strong>收藏 · {favorites.length} / 40</strong>
        <div className="rp-end">
          <button className="text-button" onClick={() => setLibrary(true)}>
            管理
          </button>
        </div>
      </div>
      {favorites.length > 0 ? <Favorites limit={6} /> : <span>收藏后可在颜色工具中复用。</span>}
    </footer>
  );
}

export function ColorCommands({ children }: { children?: ReactNode }) {
  const { mode, message, headingActions, library, favorites, linked, toggleLink } = useColor();
  return (
    <>
      <div className="rp-line rp-commands color-commands">
        <button
          type="button"
          className="text-button"
          aria-pressed={linked}
          aria-label="联动主色"
          onClick={toggleLink}
          title={linked ? '当前与其他颜色工具共用主色，点击固定本页' : '重新联动会将本页主色改为其他工具正在使用的共享主色'}
        >
          {linked ? '联动主色 · 固定本页' : '本页已固定 · 改用共享色'}
        </button>
        {children}
        <p className="color-status" role="status">
          {message}
        </p>
        <div className="rp-end rp-line">
          {mode !== 'color-convert' && (
            <>
              {!library && favorites.length > 0 && <Favorites limit={3} />}
              <LibraryEntry />
            </>
          )}
          {headingActions}
        </div>
      </div>
      {library && mode !== 'color-convert' && <ColorLibrary />}
    </>
  );
}

export function ColorLibrary() {
  const {
    favorites,
    onFavorites,
    color,
    onPrimary,
    libraryEntry,
    undoButton,
    closeButton,
    setLibrary,
    removed,
    setRemoved,
    download,
    mode,
  } = useColor();
  const [confirm, setConfirm] = useState(false);
  const [feedback, setFeedback] = useState('');
  const savedList = useRef<HTMLDivElement>(null);
  const clearButton = useRef<HTMLButtonElement>(null);
  useMotionList(savedList, favorites.join('|'));
  useEffect(() => {
    if (!removed) setFeedback((previous) => (previous.startsWith('已清空') ? '' : previous));
  }, [removed]);
  function close() {
    setLibrary(false);
    requestAnimationFrame(() => focusVisible(libraryEntry.current));
  }
  function clear() {
    if (!confirm) {
      setConfirm(true);
      setFeedback('');
      return;
    }
    setConfirm(false);
    setRemoved(favorites);
    onFavorites([]);
    setFeedback('已清空 ' + favorites.length + ' 枚收藏色，12 秒内可撤销。');
    requestAnimationFrame(() => focusVisible(undoButton.current));
  }
  function undo() {
    if (!removed) return;
    const { colors, skipped } = restoreFavorites(favorites, removed);
    onFavorites(colors);
    setRemoved(undefined);
    setConfirm(false);
    setFeedback('已撤销清空。' + (skipped ? '保留新增项，另有 ' + skipped + ' 枚超出上限，未恢复。' : ''));
    requestAnimationFrame(() => focusVisible(clearButton.current));
  }
  function remove(hex: string, index: number) {
    onFavorites((old) => old.filter((item) => item !== hex));
    setConfirm(false);
    setFeedback('已移除 ' + hex + '。');
    requestAnimationFrame(() => {
      const next = savedList.current?.querySelectorAll<HTMLButtonElement>('.color-remove');
      focusVisible(next?.[Math.min(index, next.length - 1)] ?? closeButton.current);
    });
  }
  async function exportColors() {
    const text = paletteExport(favorites.map(parseColor), undefined, 'json');
    const result = await download(text, 'devkit-colors.json');
    setFeedback(result);
  }
  return (
    <section
      className="report-card color-favorites"
      aria-label="我的收藏色"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        if (confirm) {
          setConfirm(false);
          focusVisible(clearButton.current);
        } else close();
      }}
    >
      <header className="rp-line">
        <h2>收藏色 · {favorites.length} / 40</h2>
        <div className="rp-line rp-end">
          <button className="text-button" disabled={!favorites.length} onClick={exportColors}>
            <Download size={14} />
            导出 JSON · {favorites.length} 色
          </button>
          <button className="text-button" ref={closeButton} onClick={close}>
            {mode === 'color-convert' ? '返回色板' : '收起收藏'}
          </button>
        </div>
      </header>
      <div className="color-saved-list" ref={savedList}>
        {favorites.map((hex, index) => {
          const selected = !!color && hexColor(color) === hex;
          return (
            <div key={hex} className="color-saved" data-motion-key={hex}>
              <button
                className="color-use"
                aria-label={'使用收藏色 ' + hex}
                aria-pressed={selected}
                onClick={() => onPrimary(hex)}
              >
                <ColorSample value={hex} />
                {selected && <Check className="color-check" size={20} />}
                <code>{hex}</code>
              </button>
              <button
                className="icon-button color-remove"
                aria-label={'移除收藏色 ' + hex}
                onClick={() => remove(hex, index)}
              >
                <X size={13} />
              </button>
            </div>
          );
        })}
        {!favorites.length && <p>收藏常用颜色后可在本机复用，也可以导出 JSON 备份。</p>}
      </div>
      <footer className="rp-line color-clear">
        <span role="status">
          {confirm
            ? '将清空本机颜色工具中的全部 ' + favorites.length + ' 枚收藏色。'
            : feedback || '收藏色保存在本机。'}
        </span>
        <div className="rp-end rp-line">
          {removed && !confirm && (
            <button className="text-button" ref={undoButton} onClick={undo}>
              撤销清空
            </button>
          )}
          {confirm && (
            <button
              className="secondary-button"
              onClick={() => {
                setConfirm(false);
                focusVisible(clearButton.current);
              }}
            >
              取消
            </button>
          )}
          <button
            className="text-button color-clear-button"
            ref={clearButton}
            data-confirm={confirm}
            disabled={!favorites.length}
            onClick={clear}
          >
            <Trash2 size={15} />
            {confirm ? '确认清空收藏色' : '清空'}
          </button>
        </div>
      </footer>
    </section>
  );
}
