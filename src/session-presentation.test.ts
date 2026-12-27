import { expect, it } from 'vitest';
import type { SessionProfile } from '../shared/workspace-plugins.mjs';
import { sessionCaption, modeSelector } from './session-presentation';

const profile: SessionProfile = {
  slot: 'fixture',
  name: '样本',
  kind: 'device',
  detail: '测试',
  title: '分组',
  port: 0,
  fields: [
    { key: 'amount', label: '数量', default: 3 },
    {
      key: 'style',
      label: '类型',
      default: 'single',
      choices: [
        { value: 'single', label: '独立', short: 'S' },
        { value: 'pair', label: '配对', short: 'P' },
      ],
    },
    { key: 'note', label: '备注', default: '', maxLength: 180 },
  ],
  summary: { key: 'amount', unit: '份', format: '{style}{amount}' },
};

it('uses the activated provider’s choices, abbreviations and numeric fields', () => {
  expect(sessionCaption(profile)).toBe('S3');
  expect(sessionCaption(profile, { amount: 5, style: 'pair' })).toBe('P5');
  expect(sessionCaption({ ...profile, summary: undefined }, { style: 'pair' })).toBe('3 · 配对');
});

it('ignores unknown fields and free text even when named by a caption', () => {
  const options = { note: 'do not show', password: 'secret' };
  for (const format of ['{password}', '{note}', '{constructor}', '{other}', '{style}'.repeat(100)])
    expect(sessionCaption({ ...profile, summary: { ...profile.summary!, format } }, options)).toBe('3 份 · 独立');
  expect(sessionCaption(profile, { style: 'unknown' })).toBe('3 份');
});

it('only promotes short choices controlling a default port to a separate switch', () => {
  const field = profile.fields[1];
  expect(modeSelector(field)).toBe(false);
  expect(modeSelector({ ...field, portOverride: { value: 'pair', port: 8765 } })).toBe(true);
  expect(
    modeSelector({ ...field, portOverride: { value: 'pair', port: 8765 }, choices: Array(5).fill(field.choices![0]) }),
  ).toBe(false);
});
