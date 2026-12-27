import { useMemo, useState } from 'react';
import { MotionDetails } from '../Motion';
import ResultPager from '../ResultPager';
import SegmentedControl from '../SegmentedControl';
import { parseEnvSide } from '../developer';

export default function EnvChanges({ text, source, target }: { text: string; source: string; target: string }) {
  const groups = useMemo(() => JSON.parse(text) as Record<string, string[]>, [text]);
  const [revealed, setRevealed] = useState<string | null>(null);
  const showValues = revealed !== null;
  const values = useMemo(
    () => (showValues ? [parseEnvSide(source, '左侧'), parseEnvSide(target, '右侧')] : []),
    [showValues, source, target],
  );
  const [group, setGroup] = useState(() => Object.keys(groups).find((name) => groups[name].length) ?? Object.keys(groups)[0]);
  const [page, setPage] = useState(0);
  const keys = groups[group] ?? [];
  const pages = Math.max(1, Math.ceil(keys.length / 50));
  const current = Math.min(page, pages - 1);
  return (
    <div className="env-changes">
      <SegmentedControl
        label="差异类型"
        value={group}
        options={Object.entries(groups).map(([name, items]) => ({ value: name, label: name + ' · ' + items.length }))}
        onChange={(name) => {
          setRevealed(null);
          setGroup(name);
          setPage(0);
        }}
      />
      {keys.slice(current * 50, current * 50 + 50).map((key) => (
        <MotionDetails
          key={key}
          className="workbench-disclosure env-change"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null))
              setRevealed((value) => (value === key ? null : value));
          }}
          onToggle={(e) => {
            if (!e.currentTarget.open) setRevealed((value) => (value === key ? null : value));
          }}
        >
          <summary onClick={() => setRevealed(null)}>
            <span aria-hidden="true" className="env-symbol">
              {group === '仅左侧' ? '−' : group === '仅右侧' ? '+' : '↔'}
            </span>
            <code>{key}</code>
          </summary>
          <button
            type="button"
            className="text-button"
            aria-pressed={revealed === key}
            onClick={() => setRevealed(revealed === key ? null : key)}
          >
            {revealed === key ? '隐藏两侧值' : '显示两侧值'}
          </button>
          <dl className="disclosure-scroll">
            {[0, 1].map((i) => (
              <div key={i}>
                <dt>{i === 0 ? '左侧' : '右侧'}</dt>
                <dd>
                  <code>
                    {group === (i ? '仅左侧' : '仅右侧')
                      ? '缺失'
                      : revealed === key
                        ? JSON.stringify(values[i][key])
                        : '••••••••'}
                  </code>
                </dd>
              </div>
            ))}
          </dl>
        </MotionDetails>
      ))}
      {!keys.length && (
        <p className="preview-note" role="status">
          此组没有差异
        </p>
      )}
      <ResultPager
        page={current}
        pages={pages}
        onPage={(page) => {
          setPage(page);
          setRevealed(null);
        }}
      />
    </div>
  );
}
