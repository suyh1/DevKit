import { expect, it } from 'vitest';
import { createPluginRegistry } from '../shared/workspace-plugins.mjs';
import { auditAction } from './audit-labels';

it('uses signed operation labels only within the authorized workspace projection', () => {
  const providers = ['first','second'].map(id => ({
    id, name:id, publisher:'example', logicalId:id, format:2, service:{}, permissions:[],
    contributes:{ workspaces:['sample'] },
    desktop:[{group:'workspaces',id:'sample',auditLabels:{publish:'发布至 ' + id}}],
  }));
  const registry = createPluginRegistry(providers);
  for (const { id } of providers) {
    const route = 'example/' + id + '/workspaces/sample';
    expect(auditAction(route + '.publish',registry)).toBe(id + ' · 发布至 ' + id);
    expect(auditAction(route + '.constructor',registry)).toBe(id + ' · 工作台操作');
    expect(auditAction(route + '.publish',createPluginRegistry([]))).toBe('工作台操作');
  }
  expect(auditAction('sample.publish',registry)).toBe('工作台操作');
  expect(auditAction('session.login',registry)).toBe('登录共享工作台');
});
