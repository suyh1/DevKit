import { afterEach, describe, expect, it } from 'vitest';
import { emptySharingServices } from '../shared/sharing.mjs';
import {
  canEditSection, canOperateJar, canOperateMonitor, canOperateNginx,
  canReadWorkspaceLogs, canSendHttp, canWriteWorkspace, setRemoteAccess,
} from './workspace-remote';

afterEach(() => setRemoteAccess(null));

describe('workspace actions in a shared session', () => {
  it('requires both an enabled section and its own explicit edit flag', () => {
    expect(canEditSection(undefined)).toBe(false);
    expect(canEditSection({ enabled: true })).toBe(false);
    expect(canEditSection({ enabled: false, edit: true })).toBe(false);
    expect(canEditSection(Object.assign(Object.create({ edit: true }), { enabled: true }))).toBe(false);
    expect(canEditSection({ enabled: true, edit: true })).toBe(true);
  });

  it('keeps each action independent and reacts to withdrawal even for an editor', () => {
    const sections = emptySharingServices();
    sections.jar = { enabled: true, edit: true, control: false, backend: false };
    sections.monitor = { enabled: true, edit: false, control: true };
    sections.nginx = { enabled: false, edit: true, control: true };
    sections.http = { enabled: true, edit: false, send: true };
    sections.logs = { ...sections.logs, enabled: true, jar: true };
    setRemoteAccess({ role: 'editor', nginxControl: true, services: sections });
    expect(canWriteWorkspace('jar')).toBe(true);
    expect(canOperateJar()).toBe(false);
    expect(canWriteWorkspace('monitor')).toBe(false);
    expect(canOperateMonitor()).toBe(true);
    expect(canWriteWorkspace('nginx')).toBe(false);
    expect(canOperateNginx()).toBe(false);
    expect(canWriteWorkspace('http')).toBe(false);
    expect(canSendHttp()).toBe(true);
    expect(canReadWorkspaceLogs('jar')).toBe(true);
    expect(canReadWorkspaceLogs('nginx')).toBe(false);
    setRemoteAccess({ role: 'editor', services: emptySharingServices() });
    expect(canWriteWorkspace('jar')).toBe(false);
    expect(canOperateMonitor()).toBe(false);
    expect(canSendHttp()).toBe(false);
    expect(canReadWorkspaceLogs('jar')).toBe(false);
  });

  it('uses the limited role fallback only for legacy sessions', () => {
    expect(canOperateJar()).toBe(true);
    setRemoteAccess({ role: 'editor', nginxControl: true });
    expect(canWriteWorkspace('jar')).toBe(true);
    expect(canOperateJar()).toBe(false);
    expect(canOperateNginx()).toBe(true);
    expect(canSendHttp()).toBe(true);
    expect(canReadWorkspaceLogs('nginx')).toBe(false);
    setRemoteAccess({ role: 'viewer', nginxControl: true });
    expect(canWriteWorkspace('jar')).toBe(false);
    expect(canOperateNginx()).toBe(false);
    expect(canSendHttp()).toBe(false);
  });
});
