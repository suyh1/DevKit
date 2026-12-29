import { afterEach, describe, expect, it } from 'vitest';
import { acceptsOverviewText, overviewFileDraft } from './overview-input';
import { inspectJsonPath } from './developer';
import { setToolClients, toolClient } from './tool-clients';

describe('overview handoff', () => {
  afterEach(() => setToolClients([], {}));

  it('offers a text destination without requiring a content matcher', () => {
    expect(acceptsOverviewText('json')).toBe(true);
    for (const id of ['uuid', 'screen-capture', 'css-flex', 'password']) {
      expect(acceptsOverviewText(id)).toBe(false);
    }
  });

  it('checks the active client and its size limit again when choosing a tool', () => {
    setToolClients([['fixture', { tools: { json: { inputLimit: 8 } } }]], { json: 'fixture' });
    expect(acceptsOverviewText('json', 8)).toBe(true);
    expect(acceptsOverviewText('json', 9)).toBe(false);
    setToolClients([['fixture', { tools: { json: { Workbench: () => null } } }]], { json: 'fixture' });
    expect(acceptsOverviewText('json')).toBe(false);
    setToolClients([], {});
    expect(acceptsOverviewText('json')).toBe(true);
  });

  it('delivers only the selected pair to a registered panel and clears the second file on replacement', () => {
    const a = new File(['first'], 'first.fixture');
    const b = new File(['second'], 'second.fixture');
    const received: File[] = [];
    const panel = ({ initialDraft }: { initialDraft?: { file?: File; right?: File } }) => {
      if (initialDraft?.file) received.push(initialDraft.file);
      if (initialDraft?.right) received.push(initialDraft.right);
      return null;
    };
    setToolClients([['demo', { tools: { compare: { Workbench: panel } } }]], { compare: 'demo' });
    const apply = toolClient('compare')?.Workbench;
    if (apply !== panel) throw new Error('Fixture panel was not registered');
    panel({ initialDraft: overviewFileDraft([b, a]) });
    panel({ initialDraft: overviewFileDraft([a]) });
    expect(received).toHaveLength(3);
    expect(received[0]).toBe(b);
    expect(received[1]).toBe(a);
    expect(received[2]).toBe(a);
    setToolClients([], {});
    expect(toolClient('compare')).toBeUndefined();
  });
});

it('locates the last matching JSON path segment across a wildcard without exposing values', () => {
  const value = '{"users":[{"email":"private-content"},{"display.name":"another-value"}]}';
  expect(inspectJsonPath(value, '$.users[*].missing[0]').miss).toEqual({
    parent: '$.users[*]',
    offset: 10,
    choices: ['["email"]', '["display.name"]'],
  });
  expect(inspectJsonPath(value, '$.users[*].email').miss).toBeUndefined();
  expect(inspectJsonPath('{"a":9007199254740993}', '$.a').matches[0].node.raw).toBe('9007199254740993');
  expect(() => inspectJsonPath(value, '$.users[*].missing..')).toThrow();
});
