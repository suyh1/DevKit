import { reportTable } from '../analysis/report-model';

export function riskReport(report: string, types?: string[]) {
  return reportTable(report)
    .rows.flatMap(([line, col, severity, label, mask, suggestion], index) => {
      if (!Number(line)) return [];
      const pii = types?.[index] === 'pii' || (!types && /手机号|身份证|银行卡/.test(label));
      return [
        {
          line: Number(line),
          col: Number(col),
          severity,
          label,
          pii,
          index,
          suggestion,
          mask: mask.replace(/ \(\d+字符\)$/, ''),
        },
      ];
    })
    .sort((a, b) => a.line - b.line || a.col - b.col);
}
export type Risk = ReturnType<typeof riskReport>[number];
