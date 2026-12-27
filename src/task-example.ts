import { pairedAnalysisSample, type Task } from './workbench';
import { developerPresentation } from './tool-presentation';
import { defaultOptions, tools } from './tools';

// The help preview and a new task use the same sample as the editor.
export function taskExample(task: Task): Partial<Task> {
  const active = task.toolId;
  const tool = tools.find(item => item.id === active)!;
  const presentation = developerPresentation(active, task.options);
  const paired = pairedAnalysisSample(task);
  if (paired && active === 'state-rbac-verify') {
    if (task.options.mode !== 'rbac') return { ...paired, options: task.options };
    return { ...paired, input: JSON.stringify({ rules: [
      { effect: 'allow', role: 'editor', action: 'delete', resource: 'orders:*' },
      { effect: 'deny', role: 'editor', action: 'delete', resource: 'orders:prod' },
      { effect: 'allow', role: 'viewer', action: 'read', resource: 'orders:*' },
    ] }, null, 2) };
  }
  if (paired && active === 'route-match') {
    const scenario = task.options.mode === 'glob'
      ? { input: '/**\n/static/**\n!**/*.tmp', target: '/static/logo.png\n/static/test.tmp\n/api/items/3' }
      : task.options.mode === 'route'
        ? { input: '/health\n/users/:id\n/files/**', target: '/health\n/users/42\n/files/docs/manual.pdf' }
        : undefined;
    if (scenario) return { ...paired, input: scenario.input, options: { ...task.options, ...paired.options, target: scenario.target } };
  }
  if (paired) return paired;
  if (active === 'cors-csp' && task.options.mode === 'cors') {
    return {
      input: 'Access-Control-Allow-Origin: https://app.example.com\nAccess-Control-Allow-Methods: POST\nAccess-Control-Allow-Headers: Content-Type, Authorization\nAccess-Control-Allow-Credentials: true',
      fileName: undefined, encoding: undefined,
    };
  }
  if (active === 'snowflake' && task.options.mode === 'generate') {
    return {input:'8',fileName:undefined,encoding:undefined,options:{...task.options,preset:'twitter',
      baseTimestamp:'1330779680453', datacenter:'1', worker:'0', startSequence:'7'}};
  }
  if (active === 'diff' && task.options.mode !== 'json') {
    return { input:tool.sample, fileName:undefined, encoding:undefined,
      options:{...task.options,target:defaultOptions.diff.target,targetFileName:'',targetEncoding:''} };
  }
  const alternate: Record<string, string> = {
    'json:parse': JSON.stringify('{"name":"DevKit","offline":true}'),
    'base64:decode': '5L2g5aW9IERldktpdA==', 'url:decode': '%E4%BD%A0%E5%A5%BD%20DevKit',
    'html:decode': '&lt;strong&gt;DevKit &amp; 你好&lt;/strong&gt;',
    'unicode:decode': '\\u4F60\\u597D DevKit', 'gzip:decompress': 'H4sIAAAAAAACA/NIzcnJBwCCidH3BQAAAA==',
    'query-string:encode': '{"name":"开发者","tag":["java","react"]}',
    'env:encode': '{"APP_NAME":"DevKit","PORT":"8080"}',
    'properties:encode': '{"app.name":"DevKit","welcome":"你好"}',
    'yaml:json-yaml': '{"name":"DevKit","offline":true}',
    'yaml:toml-yaml': '[app]\nname = "DevKit"\nports = [80, 81]',
    'diff:json': '{"id":9007199254740993,"name":"张三","enabled":false}',
    'log-analyze:jsonl': '{"level":"INFO","method":"GET","path":"/health","status":200,"latencyMs":42}',
    'log-analyze:logfmt': 'level=INFO method=GET path=/health status=200 latency_ms=42',
    'log-analyze:syslog': '2026-11-29 10:00:00 INFO Health check completed in 42 ms',
  };
  const variant = active + ':' + (active === 'log-analyze' ? task.options.format : task.options.mode);
  return { input: alternate[variant] ?? presentation?.sample ?? tool.sample, ...(active === 'diff' && task.options.mode === 'json' ? { options: { ...task.options, targetFileName: '', targetEncoding: '', target: '{"id":9007199254740993,"name":"李四","enabled":true}' } } : {}), fileName: undefined, encoding: undefined };
}
