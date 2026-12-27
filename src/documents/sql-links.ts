import { StandardSQL, MySQL, PostgreSQL, SQLite, MSSQL, PLSQL } from '@codemirror/lang-sql';
import { lineIndex } from './source-range';
export { sql } from '@codemirror/lang-sql';
const dialects = { mysql: MySQL, postgresql: PostgreSQL, sqlite: SQLite, transactsql: MSSQL, plsql: PLSQL, sql: StandardSQL };
export function dialectFor(key = 'sql') {
  return Object.hasOwn(dialects, key) ? dialects[key as keyof typeof dialects] : StandardSQL;
}
export type LinkToken = { id: string; word: string; start: number; end: number; line: number; statement: number };
export function sqlTokens(input: string, language: string) {
  const source = input.replace(/\r\n?/g, '\n');
  const tree = dialectFor(language).language.parser.parse(source);
  const { line } = lineIndex(source);
  const tokens: LinkToken[] = [];
  const counts = new Map<string, number>();
  let statement = 0;
  tree.iterate({
    enter({ name, from, to }) {
      if (name === 'Statement') {
        statement++;
        counts.clear();
      }
      if (name !== 'Keyword') return;
      const word = source.slice(from, to).toUpperCase();
      const nth = (counts.get(word) ?? 0) + 1;
      counts.set(word, nth);
      tokens.push({ id: statement + '/' + word + '/' + nth, start: from, end: to, line: line(from), word, statement });
    },
  });
  return tokens;
}
export type QueryPair = { input: LinkToken; output: LinkToken };
export function pairedSql(input: string, output: string, dialect: string) {
  const byId = new Map(sqlTokens(output, dialect).map((t) => [t.id, t]));
  const pairs: QueryPair[] = [];
  for (const token of sqlTokens(input, dialect)) {
    const right = byId.get(token.id);
    if (right) pairs.push({ input: token, output: right });
  }
  return pairs;
}
export function keywordAt(pairs: QueryPair[], side: 'input' | 'output', offset: number, line: number) {
  const same = pairs.filter((pair) => pair[side].line === line);
  return (
    same.find((pair) => pair[side].start <= offset && pair[side].end >= offset) ??
    same.find((pair) =>
      ['SELECT', 'FROM', 'JOIN', 'WHERE', 'ORDER', 'GROUP', 'LIMIT', 'INSERT', 'VALUES', 'HAVING', 'UPDATE', 'DELETE'].includes(
        pair[side].word,
      ),
    ) ??
    same[0]
  );
}
