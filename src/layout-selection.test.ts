import { describe, expect, it } from 'vitest';
import { composeLayout, identity, instance, resolveLayout, retainInstalled } from './layout-selection';
import type { Layout } from './AppearanceExtensions';

function item(provider: string, slot: string, variant: string, read?: Layout['read']): Layout {
  const id = 'sample';
  return {
    key: 'author/' + provider + '/ui/' + id, publisher: 'author', provider, id,
    slot, surfaces: ['desktop'], name: 'Example', packageName: 'Example package',
    description: 'description', revision: 'v1', mode: read ? 'append' : 'replace', read,
    layout: { component: 'navigation', children: ['entries'], variant },
  };
}

describe('layout choices', () => {
  const side = item('one','shell.navigation','compact');
  const top = item('two','shell.navigation','top');
  const frame = item('frame','shell.layout','right');
  const recent = item('three','overview.widgets','history','history');
  const favorites = item('four','overview.widgets','favorites','favorites');
  const extensions = [top,recent,side,frame,favorites];
  const before = composeLayout({},[side,frame,recent]);

  it('keeps unselected slots and append order without changing the original selection', () => {
    const next = composeLayout(before,[top,favorites]);
    const layout = resolveLayout(extensions,next);
    expect(layout.navigation).toBe('top');
    expect(layout.frame).toBe('right');
    expect(layout.widgets).toEqual([recent,favorites]);
    expect(composeLayout(next,[favorites])).toEqual(next);
    expect(resolveLayout(extensions,before).navigation).toBe('compact');
    expect(before['overview.widgets']).toEqual([identity(recent)]);
    expect(() => composeLayout(before,[top,side])).toThrow('只能选择一项');
  });

  it('suspends only the faulty instance and allows a new revision to load', () => {
    const paused = new Set([instance(side)]);
    const fallback = resolveLayout(extensions,before,paused);
    expect(fallback.suspended).toEqual([side]);
    expect(fallback.navigation).toBeUndefined();
    expect(fallback.frame).toBe('right');
    expect(fallback.widgets).toEqual([recent]);
    expect(resolveLayout([{...side, revision:'v2'}],before,paused).navigation).toBe('compact');
    expect(resolveLayout(extensions,before).navigation).toBe('compact');
  });

  it('never grants data to a different revision, local namesake, surface or logical identity', () => {
    for (const other of [
      {...recent, revision:'v2'}, favorites, {...recent,surfaces:['portal']},
      {...recent, key:'author/different/ui/sample'}, {...recent, publisher:'another'},
    ]) expect(resolveLayout([other],before).widgets).toEqual([]);
    expect(resolveLayout([...extensions].reverse(),before).widgets).toEqual([recent]);
    const paused = new Set([instance(recent)]);
    expect(resolveLayout(extensions,composeLayout(before,[favorites]),paused).widgets).toEqual([favorites]);
  });

  it('forgets revoked grants after uninstall or package change even if the old version returns', () => {
    const installed = new Map(extensions.map(entry => [entry.provider,entry.revision]));
    expect(retainInstalled(before,installed)).toBe(before);
    installed.set(recent.provider,'v2');
    installed.set(frame.provider,'v2');
    const upgraded = retainInstalled(before,installed);
    expect(resolveLayout(extensions,upgraded).widgets).toEqual([]);
    expect(resolveLayout(extensions,upgraded).frame).toBe('right');
    installed.delete(recent.provider);
    installed.delete(side.provider);
    const removed = resolveLayout(extensions,retainInstalled(before,installed));
    expect(removed.navigation).toBeUndefined();
    expect(removed.widgets).toEqual([]);
  });
});
