import { createPluginRegistry } from '../../shared/workspace-plugins.mjs';
import catalog from '../../test/fixtures/v1-signed.json';
import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTask, changeToolOption, defaultPreferences, editTask, importWorkspace, pairedAnalysisSample, workspaceSnapshot } from '../workbench';
import { activeCatalog } from '../active-catalog';
import { transform } from '../tools';
import ToolWorkspace from '../ToolWorkspace';
import { byAnalysis } from './catalog';
import { largeReports } from './large-reports';
import { runAnalysis } from './run';

it('exposes analysis tools only through their registered provider', () => {
  const providers = {
    'java-diagnostics': ['thread-dump', 'gc-pauses', 'jar-inspect', 'maven-path'],
    'frontend-performance': ['source-map', 'cpu-profile', 'bundle-size'],
    protobuf: ['proto-diff'],
    'sql-analysis': ['mybatis-sql', 'pg-plan', 'sql-dialect', 'ddl-impact'],
  };
  const core = activeCatalog(createPluginRegistry([]));
  for (const [plugin, tools] of Object.entries(providers)) {
    const registry = createPluginRegistry(catalog.plugins.filter(item => item.id === plugin));
    const enabled = activeCatalog(registry);
    for (const tool of tools) {
      const spec = byAnalysis.get(tool)!;
      expect(core.hasTool(tool), tool).toBe(false);
      expect(registry.tools[tool], tool).toBe(plugin);
      expect(enabled.hasTool(tool), tool).toBe(true);
      if (spec.ext !== 'file') expect(() => runAnalysis(tool, spec.sample, spec.options)).toThrow('官方插件');
    }
  }
  for (const id of providers['frontend-performance']) expect(largeReports.has(id)).toBe(true);
  for (const id of ['sql', 'json', 'zip-inventory', 'type-json', 'spring-config', 'har-waterfall']) expect(core.hasTool(id), id).toBe(true);
});

it('keeps local SQL formatting available without sample values leaking into related tasks', async () => {
  expect(await transform('sql', 'select id from users', { keywordCase: 'upper', indent: '2' })).toContain('SELECT');
  for (const id of ['source-map', 'bundle-size', 'proto-diff', 'ddl-impact'] as const) {
    const task = createTask(id, '2', 'my input');
    const sample = pairedAnalysisSample(task);
    expect(task.options.target).toBe('');
    expect(task.input).toBe('my input');
    const spec = byAnalysis.get(id)!;
    expect(spec.sampleTarget).toBeTruthy();
    expect(sample).toMatchObject({ input: spec.sample, options: { target: spec.sampleTarget } });
  }
  expect(pairedAnalysisSample(createTask('sql'))).toBeUndefined();
});

it('keeps separate Protobuf right-hand drafts and carries a successful payload into the inverse mode', () => {
  const task = createTask('proto-diff', '2', 'message Order {}');
  task.options.target = 'message NewOrder {}';
  const encode = editTask(task, changeToolOption(task, 'mode', 'encode'));
  expect(encode.options.target).toBe('');
  encode.options.target = '{"id":42}';
  encode.options.messageType = 'example.Order';
  expect(pairedAnalysisSample(encode)?.options).toMatchObject({ target: '{"name":"Ada","age":42}', messageType: '' });
  encode.status = 'success';
  encode.output = 'CCo=';
  const decode = editTask(encode, changeToolOption(encode, 'mode', 'decode'));
  expect(decode.options.target).toBe('CCo=');
  expect(pairedAnalysisSample(decode)?.options).toMatchObject({ target: 'CgNBZGEQKg==', messageType: '' });
  const restored = importWorkspace(workspaceSnapshot([decode], decode.id)).tasks[0];
  expect(restored.options.messageType).toBe('example.Order');
  expect(changeToolOption(restored, 'mode', 'diff').options?.target).toBe('message NewOrder {}');
  expect(changeToolOption(restored, 'mode', 'encode').options?.target).toBe('{"id":42}');
  const markup = renderToStaticMarkup(<ToolWorkspace task={restored} preferences={defaultPreferences} onEdit={() => {}}
    onRun={() => {}} onCancel={() => {}} onNotice={() => {}} onSend={() => {}} />);
  expect(markup).toContain('解码消息');
  expect(markup).toContain('Protobuf Base64');
  expect(markup).not.toContain('交换两份文本');
});
