export const HOSTS_MARKER_START = '# >>> DevKit Hosts Start >>>';
export const HOSTS_MARKER_END = '# <<< DevKit Hosts End <<<';

function sanitizeProfileContent(content) {
  return String(content || '')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== HOSTS_MARKER_START && line.trim() !== HOSTS_MARKER_END)
    .join('\n')
    .trim();
}

export function mergeHostsContent(baseText, activeProfiles) {
  const pattern = new RegExp(`\\r?\\n?${HOSTS_MARKER_START}[\\s\\S]*?${HOSTS_MARKER_END}\\r?\\n?`, 'g');
  const cleaned = baseText.replace(pattern, '').trimEnd();
  if (!activeProfiles.length) return cleaned + '\n';
  const block = [
    HOSTS_MARKER_START,
    ...activeProfiles.flatMap((p) => [`# Profile: ${p.name}`, sanitizeProfileContent(p.content)]),
    HOSTS_MARKER_END,
  ].join('\n');
  return `${cleaned}\n\n${block}\n`;
}
