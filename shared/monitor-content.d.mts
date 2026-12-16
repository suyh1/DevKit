export type MonitorRule = { kind: 'keyword'; value: string } | { kind: 'pointer'; path: string; value: string };
export const monitorBodyLimit: number;
export function normalizeContentRule(input: MonitorRule): MonitorRule;
export function checkContent(rule: MonitorRule, text: string): string;
