import { describe, expect, it } from 'vitest';
import { workspaceModules } from './catalog';
import { sharedWorkspaceGuides } from './shared-workspace-guides';

describe('sharedWorkspaceGuides', () => {
  it('covers every registered shared workspace module with complete sections', () => {
    const moduleIds = new Set<string>(workspaceModules.map((m) => m.id));
    const guideIds = Object.keys(sharedWorkspaceGuides);
    expect(guideIds.length).toBe(workspaceModules.length);

    for (const mod of workspaceModules) {
      const guide = sharedWorkspaceGuides[mod.id];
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

  it('documents both generalized proxy integration schemes and all five fault modes for traffic-proxy', () => {
    const proxy = sharedWorkspaceGuides['traffic-proxy'];
    const allText = JSON.stringify(proxy);
    expect(allText).toContain('方案一');
    expect(allText).toContain('方案二');
    expect(allText).toContain('Vite');
    expect(allText).toContain('Webpack');
    expect(allText).toContain('Nginx');
    expect(allText).toContain('HMR');
    for (const fault of ['延迟抖动', '指定状态码', '弱网限速', 'TCP Reset', '热改写 JSON']) {
      expect(allText).toContain(fault);
    }
  });
});
