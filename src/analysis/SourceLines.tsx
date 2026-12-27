import { useEffect, useRef, useMemo } from 'react';
import type { JsonNode } from '../result-model';

export default function SourceLines({
  value,
  label,
  marked,
  lines,
}: {
  value: string;
  label: string;
  marked?: Pick<JsonNode, 'start' | 'end'>;
  lines?: Set<number>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const result = useMemo(() => {
    const from = marked?.start ?? -1,
      to = marked?.end ?? -1;
    const parts = value.split(/\n/);
    const first =
      lines && lines.size
        ? lines.values().next().value! - 1
        : Math.max(0, value.slice(0, Math.max(0, from)).split('\n').length - 1);
    const count = parts.length;
    const start = Math.max(0, Math.min(count - 250, first - 25));
    let offset = start ? parts.slice(0, start).join('\n').length + 1 : 0;
    const data = parts.slice(start, start + 250).map((line, index) => {
      const number = start + index + 1;
      const left = from - offset,
        right = to - offset;
      offset += line.length + 1;
      return { line, number, left, right, active: !!lines?.has(number) || (left <= line.length && right > 0) };
    });
    return { start, count, data };
  }, [value, marked?.start, marked?.end, lines]);
  useEffect(() => {
    const scroll = box.current;
    const target = scroll?.querySelector<HTMLElement>('[data-active=true]');
    if (scroll) scroll.scrollTop = target ? Math.max(0, target.offsetTop - scroll.clientHeight / 3) : 0;
  }, [result]);
  return (
    <div className="rp-code" ref={box} tabIndex={0} role="region" aria-label={label}>
      {result.start > 0 && <small>前 {result.start} 行已省略</small>}
      {result.data.map(({ line, number, left, right, active }) => (
        <div key={number} data-active={active}>
          <span aria-hidden="true">{number}</span>
          <code>
            {active && marked ? (
              <>
                {line.slice(0, Math.max(0, left))}
                <mark>{line.slice(Math.max(0, left), right)}</mark>
                {line.slice(right)}
              </>
            ) : (
              line || ' '
            )}
          </code>
        </div>
      ))}
      {result.count > result.start + result.data.length && <small>共 {result.count} 行，可打开原文查看全部</small>}
    </div>
  );
}
