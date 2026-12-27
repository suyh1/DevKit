import { useEffect, useLayoutEffect, useState, useRef } from 'react';
import { TextInput } from '../TextControl';
import { ReportCard } from './ReportControls';
import { byteHex, byteRange, contains, hexBytes, offsetLabel, type ByteField } from './file-evidence';
import './binary-view.css';

const block = 128;
export default function BytePreview({
  source,
  fields,
  selected,
  preview = 32,
  showLabels = false,
  copy,
  choose,
  reveal,
}: {
  source: Blob;
  fields: ByteField[];
  selected?: ByteField;
  preview?: number;
  showLabels?: boolean;
  copy: (value: string, label: string) => void;
  choose: (offset: number, field?: ByteField) => void;
  reveal?: { offset: number; focus?: boolean };
}) {
  const root = useRef<HTMLDivElement>(null);
  const [all, toggle] = useState(false);
  const [cursor, move] = useState(0);
  const [pending, focus] = useState<number>();
  const [requested, setRequested] = useState('');
  const [problem, warn] = useState('');
  const [data, load] = useState<{ source: Blob; start: number; limit: number; bytes: Uint8Array }>();
  const width = all ? block : preview;
  const start = Math.floor(cursor / width) * width;
  const limit = Math.min(source.size, start + width);
  const bytes = data?.source === source && data.start === start && data.limit === limit ? data.bytes : undefined;
  useEffect(() => {
    let active = true;
    warn('');
    source
      .slice(start, limit)
      .arrayBuffer()
      .then((buffer) => {
        if (active) load({ source, start, limit, bytes: new Uint8Array(buffer) });
      })
      .catch(() => {
        if (active) warn('读取失败，请重新选择文件。');
      });
    return () => {
      active = false;
    };
  }, [source, start, limit]);
  useLayoutEffect(() => {
    if (!reveal) return;
    move(reveal.offset);
    if (reveal.focus) focus(reveal.offset);
  }, [reveal]);
  useEffect(() => {
    if (!bytes || pending === undefined) return;
    const item = root.current?.querySelector<HTMLButtonElement>('[data-byte="' + pending + '"]');
    if (item) {
      item.focus({ preventScroll: true });
      item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      focus(undefined);
    }
  }, [pending, bytes]);
  function select(index: number, withFocus = false) {
    if (index < 0 || index >= source.size) return;
    warn('');
    move(index);
    if (withFocus) focus(index);
    const field = fields.filter((f) => contains(f, index)).sort((a, b) => a.length - b.length)[0];
    choose(index, field);
  }
  function jump() {
    const next = Number(requested);
    if (!/^(?:\d+|0x[\da-f]+)$/i.test(requested.trim()) || next >= source.size)
      return warn('请输入 0 至 ' + (source.size - 1) + ' 范围内的偏移。');
    select(next, true);
  }
  const rows = [];
  if (bytes)
    for (let i = 0; i < bytes.length; i += 8) {
      const item = start + i;
      const slice = bytes.subarray(i, i + 8);
      const label = showLabels ? fields.find((f) => f.start >= item && f.start < item + slice.length) : undefined;
      rows.push(
        <div className="byte-row" key={item}>
          <code>{offsetLabel(item)}</code>
          <div className="byte-cells">
            {Array.from(slice, (v, k) => {
              const index = item + k;
              return (
                <button
                  type="button"
                  data-byte={index}
                  key={index}
                  tabIndex={index === cursor ? 0 : -1}
                  className="hex-byte"
                  aria-pressed={!!selected && contains(selected, index)}
                  aria-label={'偏移 ' + index + ' · ' + byteHex(v)}
                  onClick={() => select(index)}
                  onKeyDown={(e) => {
                    const offset = (
                      {
                        ArrowLeft: index - 1,
                        ArrowRight: index + 1,
                        ArrowUp: index - 8,
                        ArrowDown: index + 8,
                        Home: item,
                        End: item + slice.length - 1,
                      } as Record<string, number>
                    )[e.key];
                    if (offset !== undefined) {
                      e.preventDefault();
                      select(offset, true);
                    }
                  }}
                >
                  {byteHex(v)}
                </button>
              );
            })}
          </div>
          {label && <span>{label.name}</span>}
        </div>,
      );
    }
  return (
    <ReportCard
      title="十六进制预览"
      className="byte-preview rp-output"
      subtitle={limit ? byteRange({ start, length: limit - start, name: '' }) : '空文件'}
      actions={
        source.size > preview && (
          <button type="button" className="text-button" onClick={() => toggle(!all)}>
            {all ? '收起转储' : '查看全部字节'}
          </button>
        )
      }
      footer={
        <>
          <span aria-live="polite">
            {selected ? (
              <>
                {byteRange(selected)} · {selected.name}
                {selected.value ? ' · ' + selected.value : ''}
              </>
            ) : limit ? (
              '偏移 ' + offsetLabel(cursor)
            ) : (
              '无字节'
            )}
          </span>
          <button
            type="button"
            disabled={!bytes?.length}
            className="text-button rp-end"
            onClick={() => {
              if (bytes) copy(hexBytes(bytes), '当前字节');
            }}
          >
            复制当前字节
          </button>
        </>
      }
    >
      {all && (
        <div className="rp-line byte-navigation">
          <button type="button" className="text-button" disabled={!start} onClick={() => select(Math.max(0, start - width))}>
            上一段
          </button>
          <button type="button" className="text-button" disabled={limit >= source.size} onClick={() => select(limit)}>
            下一段
          </button>
          <TextInput
            placeholder="偏移 / 0x"
            value={requested}
            aria-label="目标偏移"
            spellCheck={false}
            onChange={(e) => setRequested(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                jump();
              }
            }}
          />
          <button type="button" className="text-button" onClick={jump}>
            定位偏移
          </button>
        </div>
      )}
      {problem && (
        <p role="alert" className="task-error">
          {problem}
        </p>
      )}
      <div ref={root} className="byte-list" aria-busy={!bytes}>
        {rows}
      </div>
    </ReportCard>
  );
}
