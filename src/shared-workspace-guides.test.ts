import { createPluginRegistry } from '../shared/workspace-plugins.mjs';
import { describe, expect, it } from 'vitest';
import { workspaceModules } from './catalog';
import { sharedWorkspaceGuides } from './shared-workspace-guides';

describe('sharedWorkspaceGuides', () => {
  it('covers every registered shared workspace module with complete sections', () => {
    const moduleIds = new Set<string>(workspaceModules.map((m) => m.id));
    const core = createPluginRegistry([]).workspaces;
    const guideIds = Object.keys(sharedWorkspaceGuides);
    expect(guideIds.length).toBe(Object.keys(core).length);

    for (const mod of workspaceModules.filter(m=>core[m.id])) {
      const guide = sharedWorkspaceGuides[mod.id]!;
      expect(guide, `missing guide for ${mod.id}`).toBeDefined();
      expect(guide.id).toBe(mod.id);
      expect(guide.tagline.trim().length).toBeGreaterThan(5);
      expect(guide.summary.trim().length).toBeGreaterThan(20);
      expect(guide.scenarios.length).toBeGreaterThanOrEqual(2);
      expect(guide.prerequisites.length).toBeGreaterThanOrEqual(1);
      expect(guide.steps.length).toBeGreaterThanOrEqual(3);
      expect(guide.playbooks.length).toBeGreaterThanOrEqual(1);
      expect(guide.permissions.length).toBeGreaterThanOrEqual(1);
      expect(guide.storage.trim().length).toBeGreaterThan(5);
      expect(guide.tips.length).toBeGreaterThanOrEqual(1);
      expect(guide.keywords.length).toBeGreaterThanOrEqual(2);
      for (const rel of guide.related) {
        expect(moduleIds.has(rel), `invalid related id ${rel} in ${mod.id}`).toBe(true);
        expect(rel).not.toBe(mod.id);
      }
    }
  });

  it('keeps optional workspace help out of the built-in catalog',()=>{
    expect(Object.keys(sharedWorkspaceGuides).sort()).toEqual(Object.keys(createPluginRegistry([]).workspaces).sort());
  });
});
