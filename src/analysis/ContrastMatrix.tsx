import { memo, useMemo, useState } from 'react';
import FloatingDetails from '../FloatingDetails';
import { contrastReport, contrastText, parseColor } from '../colors';
type Props = { colors: string[]; surface?: string };
export default function ContrastMatrix({ colors, surface }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <FloatingDetails className="analysis-file" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>收藏色对比矩阵</summary>
      {open && <Matrix colors={colors} surface={surface} />}
    </FloatingDetails>
  );
}

const Matrix = memo(function Matrix({ colors, surface }: Props) {
  const parsed = useMemo(() => colors.map(parseColor), [colors]);
  const base = surface ? parseColor(surface) : undefined;
  return colors.length < 2 ? (
        <p>收藏两种以上颜色后，可比较文字与背景的 WCAG 对比度。</p>
      ) : (
        <div className="data-table contrast-matrix" tabIndex={0} role="region" aria-label="收藏色对比度">
          <table>
            <thead>
              <tr>
                <th>文字 / 背景</th>
                {colors.map((c) => (
                  <th key={c} scope="col">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {colors.map((a, i) => (
                <tr key={a}>
                  <th scope="row">{a}</th>
                  {colors.map((b, j) => {
                    const r = contrastReport(parsed[i], parsed[j], base);
                    return (
                      <td key={b} title={a + ' / ' + b} style={{ borderInlineStart: '5px solid ' + a }}>
                        {contrastText(r.ratio)} ·{' '}
                        {r.aaa ? 'AAA' : r.aa ? 'AA' : r.aaLarge ? '大字 AA' : '未通过'}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
});
