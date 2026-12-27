import { expect, it } from 'vitest';
import { configurationLines, pairedConfigLines } from './configuration-lines';
import { xmlElements, elementAt, elementPath } from './xml-elements';

it('matches configuration keys by escaped path including sequence positions and repeated names', async () => {
  const from = 'port: 1420\napp:\n  port: 9007199254740993\n"a/~":\n  - Windows\n  - Linux';
  const to = '{\n "port":1420,\n "app":{\n  "port":9007199254740993},\n "a/~":[\n    "Windows",\n    "Linux"]\n}';
  expect(await pairedConfigLines(from, 'yaml', to, 'json')).toEqual(
    expect.arrayContaining([
      { pointer: '/app/port', line: 3, type: '数字', output: 4 },
      { pointer: '/a~1~0', line: 4, type: '数组', output: 5 },
      { pointer: '/a~1~0/1', line: 6, type: '字符串', output: 7 },
    ]),
  );
});

it('maps quoted TOML keys and repeated array sections and skips comments and multiline strings', async () => {
  const data = await configurationLines(
    '# note\n"a.b".title = """example\nother = 1\n"""\n[[hosts]]\nport = 12\n[[hosts]]\nport = 13',
    'toml',
  );
  expect(data.map((row) => row.pointer)).toEqual([
    '/a.b/title',
    '/hosts',
    '/hosts/0',
    '/hosts/0/port',
    '/hosts/1',
    '/hosts/1/port',
  ]);
});

it('keeps repeated element positions through comments, self-closing tags and compaction', () => {
  const xml =
    '<?xml version="1.0"?>\n<users><!-- <user/> -->\n<user><name>1</name></user>\n<user><name>2</name><role/></user>\n</users>';
  const rows = xmlElements(xml);
  const index = elementAt(rows, xml.indexOf('2'));
  expect(rows[index]).toMatchObject({ name: 'name', line: 4 });
  expect(elementPath(rows[index])).toBe('users › user › name');
  const compact = xml.replaceAll('\n', '');
  const other = xmlElements(compact);
  expect(compact.slice(other[index].from, other[index].to)).toBe('<name>2</name>');
  expect(elementPath(rows[elementAt(rows, xml.indexOf('</users>'))])).toBe('users');
});
