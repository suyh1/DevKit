const sources = ['path', 'query', 'header', 'body'];
const secret = /authorization|cookie|token|password|passwd|secret|api[-_]?key|signature|session|credential/i;
export const privateField = (name) => secret.test(name);
export function validField(source, key) {
  return (
    sources.includes(source) &&
    typeof key === 'string' &&
    key.length > 0 &&
    key.length <= 100 &&
    /^[\w.-]+$/.test(key) &&
    !(source === 'header' && privateField(key))
  );
}
export function scenarioRules(scenario) {
  return (
    scenario.rules ??
    (scenario.queryKey ? [{ source: 'query', key: scenario.queryKey, value: scenario.queryValue ?? '' }] : [])
  );
}
