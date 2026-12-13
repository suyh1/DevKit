// Run with node scripts/evaluate-task-search.mjs (--verbose for every result).
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { testPackage } from './test-plugins.mjs';
import { createServer } from 'vite';

// [query, first target, mode/delimiter/port when relevant]. null means abstain.
const optionalQueries = new Set(['想让手机收到电脑里的这份文件', '把这个项目的全部代码打成一个包']);
const cases = [
  ['报错码 98，查下 ８４４３ 端口让谁占了', 'net-diag', 'ports:8443'],
  ['4501 和 4502 端口都被谁占着', 'net-diag', 'ports'],
  ['listen EADDRINUSE: address already in use 127.0.0.1:4807', 'net-diag', 'ports:4807'],
  ['不需要生成二维码，我要从截图里读出链接', 'qr-code', 'scan'],
  ['不要扫码，把这条短链接做成二维码', 'qr-code', 'generate'],
  ['目标是 JSON，输入格式是 TSV', 'csv-json', 'tab'],
  ['现在有 JSON，希望得到逗号分隔的文本', 'json-csv', 'comma'],
  ['输入格式是 JSON，我要转成 YML', 'yaml', 'json-yaml'],
  ['这两张图能找出前后改动的部分吗', 'pixel-diff'],
  ['照片传不了，先把它的体积缩小', 'image-compress'],
  ['这个 TLS 证书离到期还差几天', 'cert-inspect'],
  ['把 JSON 里的换行和缩进去掉', 'json', 'compact'],
  ['我这串时间戳换算出来是几号', 'timestamp'],
  ['我想要一串难猜的密码', 'password'],
  ['可以检查字和底色放在一起是否容易辨认吗', 'color-contrast'],
  ['我想知道图片某个点的颜色是什么', 'color-picker'],
  ['网络请求的时间都花在哪一步了', 'har-waterfall'],
  ['想让手机收到电脑里的这份文件', 'transfer'],
  ['网站没法访问时通知我', 'monitor'],
  ['给 WebSocket 服务发条消息试一试', 'protocol-lab'],
  ['看看这份 JAR 的内部文件目录', 'zip-inventory'],
  ['两个文件夹的文件版本都相同吗', 'hash'],
  ['这个定时表达式会在几点执行', 'cron'],
  ['文本里重复的行我只想留一条', 'text', 'dedupe'],
  ['我有一份 SQL 日志，问号的参数能不能替回去', 'mybatis-sql'],
  ['把这个项目的全部代码打成一个包', 'project-archive'],
  ['帮我展开 JWT 的载荷，看看里面发给了谁', 'jwt'],
  ['我想用离线工具看看 Parquet 里的字段', 'parquet-view'],
  ['把这些 Unicode 转义还原成中文', 'unicode', 'decode'],
  ['帮我看看 SQLite 数据库里有哪几张表', 'sqlite-inspect'],
  ['我想在浏览器里模拟这个接口的 JSON 响应', 'mock'],
  ['哪些服务日志属于同一个 traceId', 'trace-stitch'],
  ['想让 PostgreSQL 的查询语句也能在 MySQL 上跑', 'sql-dialect'],
  ['用这个主色做一组由浅到深的配色', 'color-palette'],
  ['帮我把 JSON 数组导出成多行带表头的 CSV 文件', 'json-csv', 'comma'],
  ['JSNO', 'json'],
  ['日志中芯', 'logs'],
  ['{"message":"查端口占用","port":4201}', 'json'],
  ['5092', 'radix'],
  ['端口通不通可以帮我测一下吗', 'monitor', 'tcp-check'],
  ['只想改端口号，不需要查谁在用', null],
  ['怎么把这段视频里的台词听写出来', null],
  ['旧合同和新合同哪个对我更有利', null],
  ['想知道我的域名什么时候到期', null],
  ['这个 RAR 文件能直接解包到桌面吗', null],
  ['可不可以把二维码中间加个头像', null],
  ['这月工资还有几天到账', null],
  ['怎么给手机通话录音', null],
  ['旧接口给我的是 JSON，新接口得交 YAML', 'yaml', 'json-yaml'],
  ['服务端启动不了，是哪个程序霸着 8181 号端口', 'net-diag', 'ports:8181'],
  ['这段带转义的 Unicode 怎么恢复成汉字', 'unicode', 'decode'],
  ['我只想知道 JWT 到底包含哪些字段', 'jwt'],
  ['帮我数一下 Parquet 一共有几列', 'parquet-view'],
  ['我不查 4700 端口的进程，只想看 status.example:4700 能否连接', 'monitor', 'tcp-check/status.example/4700'],
  ['图片的二维码是什么意思，能帮我解出来吗', 'qr-code', 'scan'],
  ['帮我找两张截屏上不一致的地方', 'pixel-diff'],
  ['能把压缩包里的说明文件给我列出来吗', 'zip-inventory'],
  ['想看看这个网址的响应耗时卡在哪儿', 'har-waterfall'],
  ['把我写的这一堆文字念出来', null],
  ['我要给 SQLite 数据库换个好看一点的图标', null],
  ['和密码无关，帮我播放这首歌', null],
  ['这段 JWT 的签名可信吗，能否验证签名', null],
];

const root = resolve(import.meta.dirname, '..');
const core = process.argv.includes('--core');
const server = await createServer({ root, configFile: false, appType: 'custom',
  server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true } });

try {
  const { searchFixture } = await import('./search-fixture.mjs');
  const { searchBindings } = await server.ssrLoadModule('/src/search-bindings.ts');
  const client = await searchFixture(searchBindings);
  if (core && !client) {
    const { detectTools } = await server.ssrLoadModule('/src/detection.ts');
    const { tools } = await server.ssrLoadModule('/src/tools.ts');
    for (const entry of tools) if (!detectTools(entry.name).some(item => item.id === entry.id))
      throw Error('缺少按名称打开工具的入口 ' + entry.id);
    if (detectTools('git status').length) throw Error('未安装智能搜索时不应解析命令');
    console.log('Verified literal catalog lookup without installed search rules.');
  } else {
  if (!client) throw Error('评估智能搜索需要已安装依赖的 DevKit-Plugins 源码。');
  (await server.ssrLoadModule('/src/task-discovery.ts')).setSearchProvider(client);
  const [{ taskActions, findTaskAction, isTaskQuery, normalizeActionQuery }, { requestedText }, { inspectContent }] = await Promise.all([
    server.ssrLoadModule('/src/task-discovery.ts'), server.ssrLoadModule('/src/task-language.ts'),
    server.ssrLoadModule('/src/detection.ts'),
  ]);
  const phrases = taskActions.map(action => [action.title, ...action.examples]);
  const indexed = new Set(phrases.flat().map(normalizeActionQuery));
  const queries = cases.filter(([query]) => inspectContent(query).plainText && isTaskQuery(query))
    .map(([query]) => requestedText(normalizeActionQuery(query)));
  let batch = [];
  if (!core) {
    await testPackage('task-search');
    const folder = await mkdtemp(join(tmpdir(), 'devkit-evaluation-'));
    try {
      const file = join(folder, 'scores.json');
      await writeFile(file, JSON.stringify({ queries, phrases }));
      execFileSync(process.execPath, [join(root, 'scripts/check-task-worker.cjs'), file], { stdio:'inherit', windowsHide:true });
      batch = JSON.parse(await readFile(file, 'utf8'));
      if (batch.length !== queries.length || batch.some(row => row.length !== phrases.length)) throw new Error('Incomplete plugin results');
    } finally { await rm(folder, { recursive: true, force: true }); }
  }
  const outcomes = { correct: 0, missed: 0, wrongTarget: 0, abstained: 0, falsePositive: 0 };
  let modelCalls = 0, optional = 0;
  let semanticHits = 0;
  for (const [query, target, parameter] of cases) {
    if (indexed.has(normalizeActionQuery(query))) throw new Error('Evaluation query also appears in the index: ' + query);
    const { suggestions, plainText } = inspectContent(query);
    let first = suggestions[0];
    let nearest;
    const infer = plainText && isTaskQuery(query);
    if (infer && core) {
      first = findTaskAction(query);
      if (!first && optionalQueries.has(query)) { optional++; continue; }
    } else if (infer) {
      const scores = batch[modelCalls++];
      if (process.argv.includes('--verbose')) {
        nearest = taskActions.map((action, i) => [action.title, Number(scores[i].toFixed(3))])
          .sort((a, b) => b[1] - a[1]).slice(0, 2);
      }
      first = findTaskAction(query, scores);
    }
    const actualParam = first?.resourceId ?? first?.options?.view ?? first?.options?.mode ?? first?.options?.delimiter;
    let outcome;
    if (target === null) outcome = first ? 'falsePositive' : 'abstained';
    else if (!first) outcome = 'missed';
    else if (first.id !== target || (parameter !== undefined && parameter !== actualParam)) outcome = 'wrongTarget';
    else outcome = 'correct';
    outcomes[outcome]++;
    if (!core && infer && outcome === 'correct') semanticHits++;
    if (outcome === 'missed' || outcome === 'wrongTarget' || outcome === 'falsePositive' || process.argv.includes('--verbose')) {
      console.log(JSON.stringify({ query, target, parameter, actual: first?.id ?? null, actualParam, infer: !!infer, nearest, outcome }));
    }
  }
  console.log(JSON.stringify({ cases: cases.length, ...outcomes, semanticHits, modelCalls, optional,
    runtime: process.version, platform: process.platform, arch: process.arch }));
  const supported = cases.filter(([, target]) => target !== null).length;
  if (outcomes.correct + optional !== supported || outcomes.falsePositive || (!core && !semanticHits)) {
    console.error(`Expected all ${supported} supported tasks and parameters to match, zero false positives and at least one match recovered by the model.`);
    process.exitCode = 1;
  }
  }
} finally {
  await server.close();
}
