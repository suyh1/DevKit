import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { emptySharingServices } from '../shared/sharing.mjs';
import { ConfirmationProvider } from './Confirmation';
import SharingSettings from './SharingSettings';
import type { Sharing } from './project-api';
import { sharingDraft, sharingFields } from './sharing-grants';

const original: Sharing = {
  allowDefault: true, hasPassword: true, running: true, autoStart: false,
  host: '127.0.0.1', port: 8720, addresses: [], directory: '', canEdit: true,
  services: emptySharingServices(),
  visitors: [true, false].map((remoteAdmin, i) => ({
    name: '成员' + i, hasPassword: true, remoteAdmin, services: emptySharingServices(),
  })),
};

function render(draft: Sharing, password = '') {
  return renderToStaticMarkup(<ConfirmationProvider>
    <SharingSettings draft={draft} saved={original} password={password} catalog={[]} active={0} visible
      change={() => {}} setPassword={() => {}} openServices={() => {}} openVisitors={() => {}} />
  </ConfirmationProvider>);
}

const switchMarkup = (html: string) => html.match(/<input [^>]*aria-label="通用口令完整远程管理"[^>]*>/)?.[0];

describe('shared password administration', () => {
  it('keeps legacy settings off and warns everyone with this password is affected', () => {
    const html = render(original);
    expect(html).toContain('所有口令持有者');
    expect(html).toContain('无需逐个授权目录');
    expect(switchMarkup(html)).not.toMatch(/disabled|checked/);
    expect(sharingFields(original).passwordRemoteAdmin).toBe(false);
    const enabled = { ...original, passwordRemoteAdmin: true };
    expect(switchMarkup(render(enabled))).toContain('checked');
    expect(sharingFields(enabled)).toEqual({ ...sharingFields(original), passwordRemoteAdmin: true });
    expect(sharingFields(enabled).visitors).toEqual(original.visitors);
  });

  it('requires an existing or valid first password and clears a grant if that password is removed', () => {
    const first = { ...original, hasPassword: false };
    expect(switchMarkup(render(first))).toContain('disabled');
    expect(switchMarkup(render(first, '1234567'))).toContain('disabled');
    expect(switchMarkup(render(first, '12345678'))).not.toContain('disabled');
    const checked = { ...first, passwordRemoteAdmin: true };
    expect(sharingFields(checked, '12345678').passwordRemoteAdmin).toBe(true);
    expect(sharingFields(checked, '1234567').passwordRemoteAdmin).toBe(false);
    expect(sharingFields(sharingDraft(checked), '12345678').passwordRemoteAdmin).toBe(false);
  });

  it('withdraws password access in visitor-only mode without changing named account grants', () => {
    const named = sharingDraft({ ...original, passwordRemoteAdmin: true, allowDefault: false });
    expect(switchMarkup(render(named))).toBeUndefined();
    expect(sharingFields(named, '12345678')).toMatchObject({
      password: '', passwordRemoteAdmin: false, allowDefault: false, visitors: original.visitors,
    });
    expect(sharingFields({ ...named, allowDefault: true }).passwordRemoteAdmin).toBe(false);
  });
});
