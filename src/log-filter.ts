export type LogFilterRequest = {
  query: string; regex: boolean; level: string; redact: boolean;
  text: string; drop?: number;
};

// Keep complete lines and their filter results. Only the two boundary
// lines can change when the client clips the head and appends a new chunk.
export function createLogFilter() {
  let lines: { text: string; match: boolean }[] = [];
  let previous = '';
  let options = '';
  return (data: LogFilterRequest) => {
    const key = JSON.stringify([data.query, data.regex, data.level, data.redact]);
    const expression = data.query && data.regex ? new RegExp(data.query, 'i') : null;
    const query = data.query.toLocaleLowerCase();
    const level = data.level === 'all' ? null : new RegExp(`\\b${data.level === 'error' ? '(?:error|fatal|crit|emerg|alert)' : data.level === 'warn' ? 'warn(?:ing)?' : data.level}\\b`, 'i');
    function line(text: string) {
      return { text, match: (!query || (expression ? expression.test(text) : text.toLocaleLowerCase().includes(query))) && (!level || level.test(text)) };
    }
    const incremental = data.drop !== undefined && key === options && !!lines.length;
    if (incremental) {
      let drop = data.drop!, first = 0;
      while (first < lines.length && drop > lines[first].text.length) drop -= lines[first++].text.length + 1;
      if (first) lines = lines.slice(first);
      if (drop && lines.length) lines[0] = line(lines[0].text.slice(drop));
      const last = lines.pop()?.text ?? '';
      for (const value of (last + data.text).split('\n')) lines.push(line(value));
    } else {
      lines = data.text.split('\n').map(line);
    }
    options = key;
    let text = lines.filter(item => item.match).map(item => item.text).join('\n');
    // Mask after joining: a key and its value can cross chunk/line boundaries.
    if (data.redact) text = text.replace(/(\bBearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[已隐藏]').replace(/((?:password|passwd|secret|token|api[_-]?key)["']?\s*[:=]\s*["']?)[^\s,"'}&]+/gi, '$1[已隐藏]');
    const append = incremental && text.startsWith(previous);
    const result = { append, text: append ? text.slice(previous.length) : text };
    previous = text;
    return result;
  };
}
