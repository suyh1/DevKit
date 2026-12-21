export function savedColors(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem('devkit:colors') || '[]');
    return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string' && /^#[\da-f]{6}([\da-f]{2})?$/i.test(item)).map(item => item.toUpperCase()))].slice(0, 40) : [];
  } catch { return []; }
}
