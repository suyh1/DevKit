import { hasSearch } from './search-fixture.test-helper';
import { describe, expect, it } from 'vitest';
import { detectTools } from './detection';
import { searchToolResults, searchWorkspaceResults } from './discovery';
import { findTaskAction, isTaskQuery, rankTaskActions, matchFiles, taskActions } from './task-discovery';
import { tools } from './tools';
import { workspaceModules } from './catalog';

describe.runIf(hasSearch)('offline task search and recommendations', () => {
  it.each([
    ['看下 SSL 证书离失效还有多久', 'cert-inspect'],
    ['两次截图哪里不一样', 'pixel-diff'],
    ['旧的 ZIP 和新的 ZIP 里面哪些文件不一样', 'zip-inventory'],
    ['打开压缩包看文件名', 'zip-inventory'],
    ['把 JSON 的数据转换成 CSV 表格', 'json-csv'],
    ['把 TSV 文件变成 JSON', 'csv-json'],
    ['看日志里的 SQL 参数是什么', 'mybatis-sql'],
    ['截图里面的二维码咋读', 'qr-code'],
    ['去除重复的文本行', 'text'],
  ])('generalizes from task examples to “%s”', (query, id) => {
    expect(findTaskAction(query)).toMatchObject({ kind: 'tool', id });
    expect(searchToolResults(query)[0]?.item.id).toBe(id);
    expect(detectTools(query)[0]).toMatchObject({ kind: 'tool', id });
  });

  it.each([
    ['把 TSV 表格变成 JSON 数组', 'csv-json', { delimiter: 'tab' }],
    ['怎么把 CSV 转为 JSON', 'csv-json', { delimiter: 'comma' }],
    ['把 YAML 文档变成 JSON', 'yaml', { mode: 'yaml-json' }],
    ['把 JSON 文件变成 YML', 'yaml', { mode: 'json-yaml' }],
    ['两份 JSON 配置有哪些差别', 'diff', { mode: 'json' }],
    ['能把 JSON 缩成一行吗', 'json', { mode: 'compact' }],
    ['去除重复的文本行', 'text', { mode: 'dedupe' }],
    ['格式化 JSX', 'code-format', { language: 'babel' }],
    ['帮我格式化 TSX 代码', 'code-format', { language: 'typescript' }],
    ['整理 SCSS', 'code-format', { language: 'scss' }],
    ['美化 HTML', 'code-format', { language: 'html' }],
    ['编码 Protobuf 消息', 'proto-diff', { mode: 'encode' }],
    ['Protobuf 反序列化', 'proto-diff', { mode: 'decode' }],
    ['截图里面的二维码咋读', 'qr-code', { view: 'scan' }],
    ['给网站生成二维码', 'qr-code', { view: 'generate' }],
  ])('selects the operation and its input mode for “%s”', (query, id, options) => {
    expect(searchToolResults(query)[0]).toMatchObject({ item: { id }, action: { options } });
    expect(detectTools(query)[0]).toMatchObject({ id, options });
  });

  it.each([
    ['9020端口是谁在用', 'ports:9020'],
    ['这个口归哪个服务？端口号为 ９０２０', 'ports:9020'],
    ['谁占用了 9020 端口？报错码 48', 'ports:9020'],
    ['2025-01-13 记录的 PID 2398，谁在用 9020 端口', 'ports:9020'],
    ['别终止进程，只想看看是谁在用端口 9020', 'ports:9020'],
    ['who is using TCP port 9020, error code 48?', 'ports:9020'],
    ['listen EADDRINUSE: address already in use [::1]:9020', 'ports:9020'],
    ['谁在用这个端口', 'ports'],
    ['9020、9021 端口谁在监听', 'ports'],
    ['端口 9020 和 9021 是哪个进程占着', 'ports'],
    ['70000 端口被哪个服务占了', 'ports'],
    ['-1 端口是谁在用', 'ports'],
    ['哪个程序占着 8080', 'ports:8080'],
    ['９０００端口是哪个程序占的', 'ports:9000'],
    ['找找是谁在监听 3000 端口', 'ports:3000'],
    ['排查端口占用', 'ports'],
  ])('opens port inspection on the requested number for “%s”', (query, resourceId) => {
    expect(searchWorkspaceResults(query)[0]).toMatchObject({ item: { id: 'net-diag' }, action: { resourceId } });
    expect(detectTools(query)[0]).toMatchObject({ id: 'net-diag', resourceId });
  });

  it.each([
    ['我不想查占用，我想测端口通不通', 'tcp-check'],
    ['localhost:9020 连不上', 'tcp-check/localhost/9020'],
    ['看看 192.0.2.45:8443 能不能连上', 'tcp-check/192.0.2.45/8443'],
    ['TCP [2001:db8::1]:443 连接超时', 'tcp-check/2001:db8::1/443'],
    ['9000 端口通不通', 'tcp-check//9000'],
    ['build v1.8.2，service.local:8091 连不上', 'tcp-check/service.local/8091'],
  ])('seeds a TCP check for “%s”', (query, resourceId) => {
    expect(findTaskAction(query)).toMatchObject({ id: 'monitor', resourceId });
  });

  it.each(['UDP 端口 9020 连不上', '只想改一下 HTTP 服务的端口映射', '开放 9020 防火墙端口能连上吗'])(
    'does not turn a different protocol or configuration task into a TCP check for “%s”', query => {
      const result = findTaskAction(query);
      expect(result?.kind === 'workspace' && result.resourceId?.startsWith('tcp-check')).toBeFalsy();
      expect(result?.id).not.toBe('http');
    },
  );

  it.each([
    ['不用生成二维码，我想从截图里读出链接', 'qr-code', { view: 'scan' }],
    ['我想要 JSON，手头是 TSV', 'csv-json', { delimiter: 'tab' }],
    ['convert to JSON from CSV', 'csv-json', { delimiter: 'comma' }],
    ['JSON转TSV', 'json-csv', { delimiter: 'tab' }],
    ['结果想要 YML，源文件是 JSON', 'yaml', { mode: 'json-yaml' }],
    ['不要生成二维码，我想读图里的码', 'qr-code', { view: 'scan' }],
    ['不用扫码，给这个网址做个二维码', 'qr-code', { view: 'generate' }],
  ])('resolves requested modes despite reordered or excluded clauses in “%s”', (query, id, options) => {
    expect(findTaskAction(query)).toMatchObject({ id, options });
  });

  it.each([
    ['帮我把这张图瘦个身', 'image-compress'],
    ['图太沉了，发不出去', 'image-compress'],
    ['两张图有哪些改动', 'pixel-diff'],
    ['帮我看下这个证书哪天作废', 'cert-inspect'],
  ])('recognizes the requested result in “%s”', (query, id) => {
    expect(findTaskAction(query)).toMatchObject({ id });
  });

  it.each(['不要看谁在用9020端口', '我不想查占用，我想测端口通不通', '修改程序的端口为 9020',
    '端口 9020 转发到 9030', 'test connectivity to port 9020', '这个文件谁在用',
  ])('keeps unrelated and negated requests out of port inspection for “%s”', query => {
    const port = taskActions.findIndex(action => action.destination.id === 'net-diag');
    expect(findTaskAction(query, taskActions.map((_, i) => i === port ? 0.95 : 0.3))?.id).not.toBe('net-diag');
  });

  it('only promotes a semantic neighbour when its subject, score and lead agree', () => {
    const query = '这个像素的色值是什么';
    const picker = taskActions.findIndex(action => action.destination.id === 'color-picker');
    const scores: number[] = taskActions.map((_, i) => i === picker ? 0.86 : 0.22);
    expect(rankTaskActions(query, scores)[0]?.action.destination.id).toBe('color-picker');
    expect(findTaskAction('这个设备是什么型号', scores)).toBeUndefined();
    expect(findTaskAction('9020', scores)).toBeUndefined();
    const unknown = '这个像素有点特别';
    expect(findTaskAction(unknown)).toBeUndefined();
    expect(findTaskAction(unknown, scores)?.id).toBe('color-picker');
    scores[0] = 0.85;
    expect(findTaskAction(unknown, scores)).toBeUndefined();
  });

  it('indexes each registered destination and grounds catalog-only semantic results in a distinctive term', () => {
    const destinations = new Set(taskActions.map(({ destination }) => destination.kind + ':' + destination.id));
    expect(destinations).toEqual(new Set([...tools.map(t => 'tool:' + t.id), ...workspaceModules.map(w => 'workspace:' + w.id)]));
    const scores = taskActions.map(action => action.destination.id === 'chmod' ? 0.85 : 0.21);
    expect(findTaskAction('我想搞清楚 chmod 是什么', scores)?.id).toBe('chmod');
    expect(findTaskAction('这个杯子是什么型号', scores)).toBeUndefined();
  });

  it.each([
    ['查看 Parquet 文件里面的字段', 'parquet-view', undefined],
    ['别编码，把这份 Unicode 转义还原成原文', 'unicode', 'decode'],
    ['想把这段 Base64 解码', 'base64', 'decode'],
    ['把 Unicode 转义恢复成汉字', 'unicode', 'decode'],
  ])('honours a named catalog subject and supported input mode for “%s”', (query, id, mode) => {
    expect(findTaskAction(query)?.id).toBe(id);
    expect(findTaskAction(query)?.options?.mode).toBe(mode);
  });

  it('preserves the time unit and both SQL dialects when explicitly requested', () => {
    expect(findTaskAction('epoch milliseconds 对应哪一天')).toMatchObject({ id: 'timestamp', options: { unit: 'ms' } });
    expect(findTaskAction('想在 MySQL 上跑 PostgreSQL 的查询语句')).toMatchObject({
      id: 'sql-dialect', options: { source: 'postgresql', targetDialect: 'mysql' },
    });
  });

  it.each(['9020', '{"port":9020}', '/tmp/archive-9020.zip', '样本.json', 'SELECT * FROM contacts',
    'https://example.com/端口使用', '节点\n列表'])('keeps data and identifiers out of sentence search for “%s”', query => {
    expect(isTaskQuery(query)).toBe(false);
  });

  it.each(['压缩', '8080', '8080端口怎么开', '对比两个 RAR 压缩包', '压缩包里要怎么解压', '这个软件还能用几天',
    '这个域名什么时候到期', '把两个视频拼起来', '这两个3D模型哪里有差异', 'foobar 8080'])('preserves ambiguity or unsupported tasks for “%s”', query => {
    expect(findTaskAction(query)).toBeUndefined();
  });

  it('preserves exact tool search and structured content recognition', () => {
    expect(searchToolResults('JSON 转 CSV')[0]?.item.id).toBe('json-csv');
    expect(searchToolResults('证书与域名检查')[0]?.item.id).toBe('cert-inspect');
    expect(detectTools('{"port":8080}')[0]).toMatchObject({ id: 'json', input: '{"port":8080}' });
  });

  it('accepts one or two selected ZIP or JAR files in the order chosen', () => {
    const archive = (name: string) => new File([], name);
    expect(!!matchFiles([archive('old.ZIP'), archive('new.jar')])).toBe(true);
    expect(!!matchFiles([archive('one.zip')])).toBe(true);
    expect(!!matchFiles([archive('one.zip'), archive('two.zip'), archive('three.zip')])).toBe(false);
    expect(!!matchFiles([archive('one.zip'), archive('two.txt')])).toBe(false);
    expect(!!matchFiles([])).toBe(false);
  });
});
