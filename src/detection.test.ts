import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { configSuggestion, detectTools, inspectContent, matchingFileTools, pluginSuggestion } from './detection';
import { isPluginLibraryIPv4, normalizePluginLibraryAddress } from '../shared/plugin-library-address.mjs';
import { parseHttpConfig } from './http-model';
import { findArchiveFolder } from './archive-path';
import { tools, type ToolId } from './tools';
import { workspaceModules, type WorkspaceModuleId } from './catalog';

// Prefer the actual tool's example. Generators, file pickers and ambiguous free text
// use the discovery input documented in the overview instead.
const examples: Partial<Record<ToolId, string>> = {
  base64: '5L2g5aW9', gzip: 'H4sIAAAAAAACA/NIzcnJBwCCidH3BQAAAA==',
  unicode: '\\u4F60\\u597D', diff: '第一行\n第二行', regex: '/订单\\d+/g',
  ulid: '01ARZ3NDEKTSV4RRFFQ69G5FAV', password: '生成密码', uuid: '生成 UUID',
  'css-flex': '.items { display: flex; }', 'qr-code': 'https://example.org/',
  'encoding-repair': 'notes.txt', 'pixel-diff': 'screen.png', 'image-compress': 'photo.jpg',
  'favicon-kit': 'icon.png', 'file-signature': 'sample.bin', 'jar-inspect': 'service.jar',
  'parquet-view': 'users.pq', 'excel-inspect': 'report.xlsx', 'cert-inspect': 'root.der',
  'zip-inventory': 'archive.zip',
  'sqlite-inspect': 'app.sqlite', 'font-inspect': 'Inter.woff2',
  'binary-struct': 'firmware.bin', 'vision-sim': 'screen.png',
  'css-motion-shadow': 'transition: transform 280ms cubic-bezier(0.22, 0.82, 0.23, 1);',
  'template-render': 'upstream {{name}} { server {{host}}; }',
  'otp-debug': 'otpauth://totp/DevKit:demo@example.com?secret=JBSWY3DPEHPK3PXP&issuer=DevKit',
};
const workspaces: Record<WorkspaceModuleId, string> = {
  logs: '[WARN] cache unavailable', http: 'GET /hello HTTP/1.1', monitor: 'tcp://localhost:8080',
  'dev-docs': 'df -h', git: 'git status', projects: '{"format":"devkit-project-center"}', knowledge: '# 交接记录', 'project-todos': '- [ ] 核对订单',
  'project-archive': '打包代码项目 /srv/repos/api',
  'file-shares': 'D:\\资料\\年度报告', transfer: 'report.xlsx', mock: '{"type":"object","properties":{}}',
  relay: 'B 通过 A 访问 C', whiteboard: '设计稿.png', nginx: 'server { listen 80; }', jar: 'java -jar app.jar', 'lan-hosts': 'ssh dev@server',
  'db-workbench': 'app.sqlite', containers: 'docker compose up -d', 'cron-jobs': '*/15 * * * *',
  'env-vault': 'APP_PORT=8080', runbooks: '运维脚本', 'audit-release': '发布单', 'net-diag': '127.0.0.1 api.dev.local',
  'traffic-proxy': '多代理抓包', 'incident-blackbox': '故障快照', 'protocol-lab': 'ws://127.0.0.1:8080/ws', 'fleet-radar': '多机巡检',
};

describe('总览匹配清单', () => {
  it('保留结构化敏感匹配并带入共享栏目草稿', () => {
    const rules = '{"rules":[{"effect":"allow","action":"read"}],"password":"example"}';
    expect(detectTools(rules)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'state-rbac-verify', options: expect.objectContaining({ mode: 'rbac' }) }),
      expect.objectContaining({ id: 'repro-anonymize' }),
    ]));
    for (const [id, input] of [
      ['db-workbench', 'postgresql://reader@db.example/app'],
      ['cron-jobs', '0,30 * * * * *'],
      ['containers', 'services:\n  web:\n    image: nginx'],
      ['net-diag', '127.0.0.1 api.local'],
      ['protocol-lab', 'udp://127.0.0.1:9000'],
      ['env-vault', 'APP_PORT=8080'],
    ]) {
      expect(detectTools(input), input).toContainEqual(expect.objectContaining({ kind: 'workspace', id, workspaceInput: input }));
    }
  });
  const guide = readFileSync(new URL('../docs/overview-matching.md', import.meta.url), 'utf8');
  it.each(tools)('$name 有内容或操作示例，清单与名称入口均可用', t => {
    const source = examples[t.id] ?? t.sample;
    const matches = detectTools(source);
    expect(matches, source).toContainEqual(expect.objectContaining({ id: t.id, kind: 'tool' }));
    expect(new Set(matches.map(s => s.id)).size).toBe(matches.length);
    expect(detectTools(t.name)[0]).toMatchObject({ id: t.id, kind: 'tool' });
    expect(guide).toContain(t.name + '（`' + t.id + '`）');
  });
  it.each(workspaceModules)('$name 能按内容和名称导航', w => {
    expect(detectTools(workspaces[w.id])).toContainEqual(expect.objectContaining({ id: w.id, kind: 'workspace' }));
    expect(detectTools(w.name)[0]).toMatchObject({ id: w.id, kind: 'workspace' });
    expect(guide).toContain(w.name + '（`' + w.id + '`）');
  });
  it.each([
    ['项目打包', 'project-archive'], ['知识库', 'knowledge'], ['开发文档', 'dev-docs'], ['白板', 'whiteboard'],
    ['Git 仓库管理', 'git'], ['数据库与缓存', 'db-workbench'], ['容器与 Compose', 'containers'],
    ['定时任务', 'cron-jobs'], ['运维脚本库', 'runbooks'], ['Mock 接口', 'mock'], ['HTTP 代理', 'traffic-proxy'],
    ['网络协议调试', 'protocol-lab'], ['多机基线', 'fleet-radar'], ['故障复盘', 'incident-blackbox'],
    ['发布单', 'audit-release'], ['环境密钥', 'env-vault'], ['跨网隧道', 'relay'],
    ['高级终端', 'lan-hosts'], ['VNC 与 RDP 远程桌面', 'lan-hosts'], ['FTP 与 FTPS', 'lan-hosts'],
  ])('按插件入口「%s」进入对应的共享栏目，不预填无关会话', (source, id) => {
    const [match] = detectTools(source);
    expect(match).toMatchObject({ kind: 'workspace', id });
    expect(match).not.toHaveProperty('hostDraft');
  });
  it('区分批量 Mock 示例、Schema 与共享接口模拟', () => {
    const input = '[{"id":1}]';
    const matches = detectTools(input);
    expect(matches).toContainEqual(expect.objectContaining({ kind: 'tool', id: 'mock-data', input, options: { source: 'example' } }));
    expect(matches.map(s => s.id)).not.toContain('mock');
    expect(detectTools('[]').map(s => s.id)).not.toContain('mock-data');
    const schema = '{"type":"array","items":{"type":"string"}}';
    expect(detectTools(schema)[0]).toMatchObject({ id: 'mock-data', input: schema, options: { source: 'schema' } });
    expect(detectTools('{"type":"object","properties":{"name":{"type":"string"}}}')[0].id).toBe('mock-data');
    expect(detectTools(schema).map(s => s.id)).toContain('mock');
    expect(detectTools('Mock 数据与接口').map(s => s.id)).toEqual(['mock-data', 'mock']);
    expect(detectTools('Mock 数据')[0]).toMatchObject({ kind: 'tool', id: 'mock-data' });
  });
  it('保留本机的 Markdown、环境变量、Cron、HTTP 和 SQLite 工具与相关共享入口', () => {
    for (const [input, local, workspace] of [
      ['项目交接.md', 'markdown-lint', 'knowledge'], ['APP_PORT=8080', 'env', 'env-vault'],
      ['*/15 * * * *', 'cron', 'cron-jobs'], ['GET /v1/status HTTP/1.1', 'http-raw', 'traffic-proxy'],
      ['app.sqlite', 'sqlite-inspect', 'db-workbench'], ['设计稿.png', 'pixel-diff', 'whiteboard'],
    ]) expect(detectTools(input).map(s => s.id), input).toEqual(expect.arrayContaining([local, workspace]));
    expect(detectTools('docker psbackup').map(s => s.id)).not.toContain('containers');
    expect(detectTools('tcp://db.example:5432')[0]).toMatchObject({ id: 'monitor' });
    expect(detectTools('串口调试').map(s => s.id)).toEqual(['protocol-lab']);
  });
});

describe('推荐顺序和打开方式', () => {
  it.each([
    ['  const user={name:"张三"};\n', 'babel', 'ast-search'],
    ['export default function App(){return <div>你好</div>}', 'babel', 'ast-search'],
    ['<button onClick={save}>保存</button>', 'babel', 'ast-search'],
    ['type User={name:string};const user:User={name:"Alice"}', 'typescript', 'type-json'],
    ['const count: number = 10', 'typescript', 'ast-search'],
    ['const greet = (a, b: number) => a+b', 'typescript', 'ast-search'],
    ['const obj = { a: 1, b: 2 }', 'babel', 'ast-search'],
    ['function count(): number { return 0 }', 'typescript', 'ast-search'],
    ['import type { User } from "./user"', 'typescript', 'ast-search'],
    ['const Card = ({title}: Props) => <div>{title}</div>', 'typescript', 'ast-search'],
    ['.card{display:flex;gap:16px;color:#147d64}', 'css', 'css-flex'],
    ['@media screen { .card { display:flex; } }', 'css', 'css-flex'],
    ['$accent:#147d64;.card{display:flex;color:$accent;&:hover{opacity:.8}}', 'scss', 'css-flex'],
    ['.card{display:flex;color:$accent}', 'scss', 'css-flex'],
    ['<main>\n<script>\nconst x=1\n</script>\n</main>', 'html', 'html'],
    ['<article><h1>标题</h1></article>', 'html', 'xml'],
  ])('保留前端源码并选择 %s 对应的 %s 模式', (input, language, related) => {
    const results = detectTools(input);
    expect(results.find(match => match.id === 'code-format')).toMatchObject({ input, options: { language } });
    expect(results.map(match => match.id)).toContain(related);
  });
  it.each([
    ['export class Example { a: number=1 }', 'typescript'],
    ['export class User { name = "A" }', 'babel'],
    ['export default class User {}', 'babel'],
    ['export class User { profile = { name: "A" } }', 'babel'],
    ['/* card */\n.card{color:red}', 'css'],
  ])('将 %s 带入前端代码格式化且不推荐 Java 类型转换', (input, language) => {
    const matches = detectTools(input);
    expect(matches[0]).toMatchObject({ id: 'code-format', input, options: { language } });
    expect(matches.map(match => match.id)).not.toContain('type-json');
  });
  it.each([
    ['components/Title.tsx', 'const Title=()=> <h1>Hello</h1>', 'typescript'],
    ['D:\\样式\\card.SCSS', '.card{color:red}', 'scss'],
    ['index.mjs', 'run()', 'babel'],
  ])('实际导入 %s 使用扩展名消歧，单独粘贴路径不把路径当源码', (file, input, language) => {
    const imported = inspectContent(input, file).suggestions.find(match => match.id === 'code-format');
    expect(imported).toMatchObject({ input, options: { language } });
    const matches = detectTools(file);
    const path = matches.find(match => match.id === 'code-format');
    expect(path).toMatchObject({ options: { language } });
    expect(path).not.toHaveProperty('input');
    expect(matches.map(match => match.id)).toContain('transfer');
    if (language === 'babel') expect(matches).toContainEqual(expect.objectContaining({ id: 'jar', service: { kind: 'script', script: file } }));
  });
  it.each([
    ['{"code":"const value=1"}', 'json'],
    ['这是普通文本，保留原文。', 'text-stats'],
    ['import java.util.List;\npublic class Users { private List<String> names; }', 'type-json'],
    ['node server.js', 'jar'],
    ['<svg viewBox="0 0 10 10"></svg>', 'svg-optimize'],
  ])('不会把 %s 误判为前端源码', (input, related) => {
    const matches = detectTools(input).map(match => match.id);
    expect(matches).toContain(related);
    expect(matches).not.toContain('code-format');
  });
  it('配置恢复与插件核对只导航到配置面板，不接管普通 ZIP 或项目导入', () => {
    for (const input of ['恢复 configs ZIP', '导出插件配置', '迁移 DevKit 工作台配置', '核对恢复后的插件清单', '补齐备份中缺少的插件']) {
      expect(configSuggestion(input), input).toMatchObject({ kind: 'config', id: 'config-storage' });
    }
    for (const input of ['不要恢复 configs ZIP','导入项目 JSON','configs.zip','导出离线插件库','备份数据库','https://host/configs'])
      expect(configSuggestion(input), input).toBeUndefined();
  });
  it('桌面端总览区分官方插件和离线安装，不从输入或文件名直接执行安装', () => {
    for (const input of ['官方插件', '管理官方插件', '打开插件管理', 'DevKit 官方插件']) {
      expect(pluginSuggestion(input), input).toMatchObject({ kind: 'plugin', view: 'catalog' });
    }
    for (const input of ['一键下载全部插件', '下载离线插件库', '批量下载所有插件', '导出离线插件库',
      '请帮我下载所有官方插件包', '如何下载离线插件库？', '不用离线安装插件，我要一键下载全部插件']) {
      expect(pluginSuggestion(input), input).toMatchObject({
        kind: 'plugin', id: 'official-plugins', view: 'catalog', name: '下载离线插件库',
      });
    }
    for (const input of ['离线安装插件', '怎么离线安装官方插件？', '设置插件文件夹', '指定插件目录', '从文件夹安装插件',
      '打开离线插件库', '切换到离线插件库', '不要下载离线插件库，我要离线安装插件',
      '扩展包.devkit-plugin', '"D:\\插件 安装\\excel-1.0.0.devkit-plugin"', '/media/usb/mermaid-1.0.0.DEVKIT-PLUGIN']) {
      expect(pluginSuggestion(input), input).toMatchObject({ kind: 'plugin', view: 'offline' });
    }
    for (const input of ['不要离线安装插件', '别打开插件管理', '不要安装 excel.devkit-plugin', 'plugins.zip', '官方插件.txt',
      '不要一键下载全部插件', '不需要导出离线插件库', '下载全部文件', '离线插件库.zip', 'https://example.org/下载离线插件库',
      '插件文件夹/README.md', 'https://example.org/test.devkit-plugin', 'foo.devkit-plugin.bak', '设置新文件夹']) {
      expect(pluginSuggestion(input), input).toBeUndefined();
    }
    expect(detectTools('plugins.zip').map(s => s.id)).toContain('zip-inventory');
  });
  it('桌面端总览区分连接插件库和共享本机离线库，只传入导航意图', () => {
    for (const input of ['连接局域网插件库', '打开内网插件库', '通过局域网安装官方插件', '请帮我连接共享插件库', '局域网安装插件']) {
      expect(pluginSuggestion(input), input).toMatchObject({ kind: 'plugin', view: 'lan' });
      expect(pluginSuggestion(input)?.intent).toBeUndefined();
    }
    for (const [input, address] of [
      ['从 192.168.0.5:48731 安装插件', 'http://192.168.0.5:48731'],
      ['请帮我连接局域网插件库 http://192.168.1.10:48731/', 'http://192.168.1.10:48731'],
      ['局域网插件库地址：172.16.0.7:80', 'http://172.16.0.7:80'],
      ['从 http://10.0.0.10:1024 下载官方插件包', 'http://10.0.0.10:1024'],
      ['连接插件库 HTTP://LOCALHOST:12345', 'http://127.0.0.1:12345'],
    ]) {
      const match = pluginSuggestion(input);
      expect(match, input).toMatchObject({ kind: 'plugin', view: 'lan' });
      expect(match?.intent).toEqual({ address });
    }
    for (const input of ['共享离线插件库', '共享插件库', '在局域网共享本机插件库', '把离线插件库共享到局域网', '开启插件库共享', '停止共享离线插件库']) {
      expect(pluginSuggestion(input), input).toMatchObject({ kind: 'plugin', view: 'offline', intent: { share: true } });
    }
    for (const input of ['不要共享插件库', '不要连接局域网插件库', '局域网共享', '共享文件夹', '连接 192.168.0.5:48731',
      '192.168.0.5:48731', 'localhost:48731 连不上', 'curl http://192.168.0.5:48731', 'ssh user@192.168.0.5', 'sftp://192.168.0.5:48731',
      '不要从 192.168.0.5:48731 安装插件', '连接插件库\nhttp://192.168.0.5:48731']) {
      expect(pluginSuggestion(input), input).toBeUndefined();
    }
    for (const url of ['http://192.168.0.5:48731', 'http://localhost:48731/', 'https://example.org/局域网插件库']) {
      expect(pluginSuggestion(url)).toBeUndefined();
      const request = detectTools(url).find(match => match.kind === 'workspace' && match.id === 'http');
      expect(request?.kind === 'workspace' && request.httpDraft && parseHttpConfig(request.httpDraft.config)).toMatchObject({ url, method: 'GET' });
    }
  });
  it('局域网插件库只接受规范私网 IPv4 或本机地址、显式端口和 HTTP 根路径', () => {
    for (const host of ['10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.1.100', '127.0.0.1']) {
      expect(isPluginLibraryIPv4(host)).toBe(true);
      expect(normalizePluginLibraryAddress(host + ':65535')).toBe('http://' + host + ':65535');
    }
    for (const host of ['172.15.0.1', '172.32.0.1', '192.169.0.1', '8.8.8.8', '127.0.0.2', '0.0.0.0', '169.254.1.1',
      '127.1', '0177.0.0.1', '0x7f000001', '2130706433', '192.168.01.1', '10.0.0.256', '[::1]', 'devkit.local']) {
      expect(isPluginLibraryIPv4(host)).toBe(false);
      expect(normalizePluginLibraryAddress(host + ':48731')).toBeUndefined();
    }
    for (const address of ['https://10.0.0.1:80', 'http://user@10.0.0.1:80', 'http://10.0.0.1:80/plugins', '10.0.0.1:80?x',
      '10.0.0.1:80#', '10.0.0.1:80\\', '10.0.0.1:8 0', '10.0.0.1:0', '10.0.0.1:65536', '10.0.0.1', 'http://localhost']) {
      expect(normalizePluginLibraryAddress(address), address).toBeUndefined();
      expect(pluginSuggestion('连接局域网插件库 ' + address), address).toBeUndefined();
    }
  });
  it('把多行待办传给清单导入预览', () => {
    const text = '  - [ ] 核对输入\n  - [x] 发布清单\n';
    expect(detectTools(text)).toContainEqual(expect.objectContaining({ kind: 'workspace', id: 'project-todos', workspaceInput: text }));
  });
  it('Mermaid 绘图入口带入图定义，文件路径只提示选择源文件', () => {
    for (const input of ['flowchart TD\n  A --> B', 'stateDiagram-v2\n  [*] --> Ready']) {
      expect(detectTools(input)).toContainEqual(expect.objectContaining({ kind: 'tool', id: 'mermaid-diagram', input }));
    }
    const match = detectTools('/work/order-flow.mmd').find(item => item.id === 'mermaid-diagram');
    expect(match?.kind).toBe('tool');
    expect(match).not.toHaveProperty('input');
  });
  it('联调抓包可从总览进入，原始 HTTP 请求仍匹配本机解析和共享栏目', () => {
    for (const intent of ['联调抓包', '共享抓包']) {
      expect(detectTools(intent)).toContainEqual(expect.objectContaining({ id: 'traffic-proxy', kind: 'workspace' }));
    }
    const matches = detectTools('POST /orders HTTP/1.1\nHost: localhost');
    expect(matches).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'http-raw', kind: 'tool', options: { mode: 'http' } }),
      expect.objectContaining({ id: 'http', kind: 'workspace' }),
      expect.objectContaining({ id: 'traffic-proxy', kind: 'workspace' }),
    ]));
  });
  it.each([
    ['linux', '/srv/repos', '/srv/repos/app'],
    ['darwin', '/Users/team/repos', '/Users/team/repos/app'],
    ['win32', 'D:\\源码', 'D:\\源码\\app'],
    ['win32', '\\\\nas\\code', '\\\\nas\\code\\app'],
  ])('总览项目路径复用最具体的本机授权 %s %s', (platform, path, target) => {
    const root = { path, platform }, nested = { path: target, platform };
    const suggestion = detectTools('项目打包 "' + target + '"')[0];
    expect(suggestion).toMatchObject({ id: 'project-archive', archivePath: target });
    expect(findArchiveFolder([root], target)).toEqual({ root, folder: ['app'] });
    expect(findArchiveFolder([root, nested], target)).toEqual({ root: nested, folder: [] });
    expect(findArchiveFolder([root], path + '-other')).toBeUndefined();
    expect(findArchiveFolder([{ ...root, hostId: 'ssh' }], target)).toBeUndefined();
  });
  it.each([['仅打包', 0], ['极速压缩', 1], ['快速压缩', 3], ['普通压缩', 6], ['极限压缩', 9]])(
    '按指定等级带入项目和路径 %s', (name, level) => {
      expect(detectTools(name + '项目 "/srv/my app"')[0]).toMatchObject({
        id: 'project-archive', archivePath: '/srv/my app', archiveLevel: level,
      });
      expect(detectTools(name + '图片 /srv/photo.jpg').some(s => s.id === 'project-archive')).toBe(false);
    });
  it.each(['/srv/repos/api', 'D:\\研发项目\\API 服务', '\\\\nas\\code\\前端'])('项目打包带入完整目录 %s', path => {
    expect(detectTools('代码项目打包 "' + path + '"')[0]).toMatchObject({ id: 'project-archive', archivePath: path });
  });
  it.each([
    ['[{"id":1}]', '$[*]'],
    ['{"items":[{"id":1}],"total":1}', '$["items"][*]'],
    ['{"a.b":[{"id":1}]}', '$["a.b"][*]'],
    ['{"one":[{"id":1}],"two":[{"id":2}]}', '$'],
  ])('从 %s 提取对象记录并保留原文', (source, path) => {
    expect(detectTools(source)).toContainEqual(expect.objectContaining({ id: 'json-path', input: source, options: { path } }));
  });
  it.each([
    ['SFTP 上传文件夹', { mode: 'sftp', port: 22 }],
    ['FileZilla', { mode: 'sftp', port: 22 }],
    ['VNC 远程桌面', { mode: 'vnc', port: 5900 }],
    ['RDP 远程桌面', { mode: 'rdp', port: 3389 }],
    ['串口驱动', { mode: 'serial', port: 0 }],
    ['Telnet 终端', { mode: 'telnet', port: 23 }],
    ['FTP 文件传输', { mode: 'ftp', port: 21 }],
    ['FTPS 文件传输', { mode: 'ftp', port: 990, ftpSecurity: 'implicit' }],
    ['vnc 10.190.11.17:1', { mode: 'vnc', address: '10.190.11.17', port: 5901 }],
    ['vnc [::1]:0', { mode: 'vnc', address: '::1', port: 5900 }],
    ['vnc example.org:6100', { mode: 'vnc', address: 'example.org', port: 6100 }],
    ['vnc://desk:1', { mode: 'vnc', address: 'desk', port: 1 }],
    ['vnc://[::1]:5901', { mode: 'vnc', address: '::1', port: 5901 }],
    ['telnet switch.local 2323', { mode: 'telnet', address: 'switch.local', port: 2323 }],
    ['ftp://nas', { mode: 'ftp', address: 'nas', port: 21 }],
    ['ftps://dev@nas/backups', { mode: 'ftp', address: 'nas', port: 990, ftpSecurity: 'implicit', user: 'dev', startDirectory: '/backups' }],
    ['COM3 9600', { mode: 'serial', address: 'COM3', port: 0, baudRate: 9600 }],
    ['/dev/ttyUSB0', { mode: 'serial', address: '/dev/ttyUSB0', port: 0, baudRate: 115200 }],
    ['/dev/ttyAMA0', { mode: 'serial', address: '/dev/ttyAMA0', port: 0, baudRate: 115200 }],
    ['/dev/cu.usbserial-A10 9600', { mode: 'serial', address: '/dev/cu.usbserial-A10', port: 0, baudRate: 9600 }],
    ['serial:///dev/tty.usbmodem1421', { mode: 'serial', address: '/dev/tty.usbmodem1421', port: 0, baudRate: 115200 }],
    ['telnet://switch.local:2323', { mode: 'telnet', address: 'switch.local', port: 2323 }],
    ['ssh://admin@localhost:22', { mode: 'ssh', address: 'localhost', user: 'admin', port: 22 }],
    ['vnc://desktop.local', { mode: 'vnc', address: 'desktop.local', port: 5900 }],
    ['rdp://desktop.local', { mode: 'rdp', address: 'desktop.local', port: 3389 }],
    ['新建 VNC 会话', { mode: 'vnc', port: 5900 }],
    ['sftp -P 2222 dev@server', { mode: 'sftp', address: 'server', user: 'dev', port: 2222 }],
    ['rdp://desk.local:3390', { mode: 'rdp', address: 'desk.local', port: 3390 }],
    ['rdp://desk.local', { mode: 'rdp', address: 'desk.local', port: 3389 }],
    ['sftp://dev@nas:2222', { mode: 'sftp', address: 'nas', user: 'dev', port: 2222 }],
    ['ssh -p 2222 dev@server', { mode: 'ssh', address: 'server', user: 'dev', port: 2222 }],
    ['192.0.2.8', { mode: 'ssh', address: '192.0.2.8', port: 22 }],
  ])('预填远程会话 %s', (source, hostDraft) => {
    expect(detectTools(String(source))).toContainEqual(expect.objectContaining({ id: 'lan-hosts', hostDraft }));
  });
  it.each(['vnc://host:99999', 'vnc [::1]:66000', 'rdp://desk/logs', 'COM3 9999999', '/dev/cu../test', '/dev/null',
    'ftp://dev:secret@nas', 'vnc://user:secret@desk', '192.0.2.0/24', 'ssh://dev:secret@host', 'ssh dev@host -p 70000',
    'sftp -p 22 dev@host', 'ftps://nas:70000'])('忽略非主机会话输入 %s', source => {
    expect(detectTools(source).map(match => match.id)).not.toContain('lan-hosts');
  });
  it.each([
    ['ssh dev@server', 'ssh'], ['sftp -P 22 dev@server', 'sftp'], ['ssh://dev@server', 'ssh'], ['sftp://dev@server', 'sftp'],
  ])('常驻协议 %s 只进入对应主机草稿', (source, mode) => {
    expect(detectTools(source)).toEqual([expect.objectContaining({
      id: 'lan-hosts', hostDraft: { mode, address: 'server', user: 'dev', port: 22 },
    })]);
  });
  it('将服务地址带入单机转发，普通 SSH 命令继续匹配主机栏目', () => {
    expect(detectTools('跨网转发 c.example:8080')[0]).toMatchObject({ kind: 'workspace', id: 'relay', resourceId: 'new/c.example/8080' });
    expect(detectTools('服务转发')[0]).toMatchObject({ kind:'workspace', id:'relay', resourceId:'services' });
    for (const source of ['一键接入网段', '取消网段部署', '网段互联', '局域网互通', 'B 通过 A 访问 C', '访问 A 可达的所有网段'])
      expect(detectTools(source)[0]).toMatchObject({ id:'relay', resourceId:'gateway' });
    for (const source of ['A=192.0.2.1','跳板机 A 192.0.2.1','跨网互联 192.0.2.1'])
      expect(detectTools(source)[0]).toMatchObject({ id:'relay', resourceId:'gateway/192.0.2.1' });
    for (const source of ['192.0.2.1','192.0.2.0/24','A=127.0.0.1','A=192.0.2.399'])
      expect(detectTools(source).map(item => item.id)).not.toContain('relay');
    expect(detectTools('服务转发 c.example:22')[0]).toMatchObject({ id:'relay', resourceId:'new/c.example/22' });
    expect(detectTools('A=192.0.2.1 B=192.0.2.2 C=192.0.2.6')[0]).toMatchObject({ id:'relay', resourceId:'routing/new/192.0.2.1/192.0.2.2/192.0.2.6' });
    expect(detectTools('A=999.0.2.1 B=192.0.2.2 C=192.0.2.6').map(item => item.id)).not.toContain('relay');
    for (const source of ['B 和 C 想互相访问', 'B、C 双向互通', '原 IP 整机互通', '检测双向互通', '双向路由', '跨网互联补录 SSH 管理档案', 'B 经 A 补录 C', 'C 经 A 补录 B'])
      expect(detectTools(source)[0]).toMatchObject({ id:'relay', resourceId:'routing' });
    for (const source of ['检测 A 的能力', 'B 通过 A 访问 C']) expect(detectTools(source)[0].id).toBe('relay');
    for (const source of ['wg show','ssh dev@server','https://example.org/','转发 c:88888']) expect(detectTools(source).map(s => s.id)).not.toContain('relay');
  });
  it.each(['#36c', '#3366cc88', 'rgba(20, 70, 80, .5)', 'hsl(120 50% 50%)', 'rebeccapurple', '336699'])(
    '%s 带入六种颜色工具', value => {
      const colors = detectTools(value).filter(s => s.id.startsWith('color-'));
      expect(colors).toHaveLength(6);
      expect(colors.every(s => s.kind === 'tool' && s.input === value)).toBe(true);
    },
  );
  it('从命令或章节链接定位开发文档', () => {
    for (const [input, term] of [['df -h', 'df'], ['sudo journalctl -b', 'journalctl'], ['tail -f /var/log/app.log', 'tail'], ['uname -a', 'uname']])
      expect(detectTools(input)).toContainEqual(expect.objectContaining({ id: 'dev-docs', resourceId: 'search:' + term }));
    expect(detectTools('Linux 命令大全')[0]).toMatchObject({ id: 'dev-docs', resourceId: 'folder:Linux 命令大全' });
    expect(detectTools('团队知识库与开发文档').map(s => s.id)).toEqual(['knowledge', 'dev-docs']);
    expect(detectTools('https://kit.example/#dev-docs/linux-storage')[0]).toMatchObject({ id: 'dev-docs', resourceId: 'linux-storage' });
    expect(detectTools('difference').map(s => s.id)).not.toContain('dev-docs');
  });
  it('按 Git 输入打开正确视图，并保留本机工具匹配', () => {
    for (const [source, gitMode] of [['git status', 'changes'], ['diff --git a/a b/a', 'changes'], ['git log --graph', 'history'], ['git switch demo', 'refs'], ['git stash list', 'stash']])
      expect(detectTools(source)).toContainEqual(expect.objectContaining({ id: 'git', gitMode }));
    for (const [input, seed] of [
      ['git add -- "src/file name.ts"', { mode: 'changes', path: 'src/file name.ts' }],
      ['git restore --staged src/unit.ts', { mode: 'changes', staged: true, path: 'src/unit.ts' }],
      ['git diff --cached -- src/unit.ts', { mode: 'changes', staged: true, path: 'src/unit.ts' }],
      ['git reset HEAD -- "src/file name.ts"', { mode: 'changes', staged: true, path: 'src/file name.ts' }],
      ['git restore --worktree -- tracked.ts', { mode: 'changes', path: 'tracked.ts' }],
      ['git add -A', { mode: 'changes' }],
      ['git commit --amend', { mode: 'changes', staged: true, compose: true, amend: true }],
      ['git add a.ts b.ts', { mode: 'changes' }],
      ['git diff -S needle', { mode: 'changes' }],
      ['git commit', { mode: 'changes', staged: true, compose: true }],
      ['git log --graph --decorate --all', { mode: 'history' }],
    ] as const) {
      const match = detectTools(input)[0];
      expect(match.id).toBe('git');
      expect(match.kind === 'workspace' && match.gitSeed).toEqual(seed);
    }
    expect(detectTools('feat: 完成搜索').map(s => s.id)).toContain('changelog');
    expect(detectTools('*.log').map(s => s.id)).not.toContain('git');
    for(const [command,seed] of [['git push',{mode:'changes',push:true}],['git merge feature/demo',{mode:'refs',branch:'feature/demo'}],['git clone https://git.example/team/demo.git',{mode:'changes',clone:'https://git.example/team/demo.git'}],['git log -- "src/file name.ts"',{mode:'history',path:'src/file name.ts'}]] as const)
      expect(detectTools(command)[0]).toMatchObject({id:'git',gitSeed:seed});
    const id = 'ffb7a698-c851-4294-94f4-5651e4b33fe9';
    expect(detectTools('https://kit.example/#git/' + id)[0]).toMatchObject({ id: 'git', resourceId: id });
    expect(detectTools('digital art').map(s => s.id)).not.toContain('git');
  });
  it('共享资源链接保留目标主机、实例与已选日志来源', () => {
    const host = '49147d8b-2d49-4f1f-b60e-abdbb6c00492', service = '75d77e09-cbd2-468b-a2ea-5df6eb80bf57';
    for (const [id, resourceId] of [['jar', service], ['nginx', host + ':' + service], ['lan-hosts', host], ['logs', 'instance:' + service], ['knowledge', 'doc1~h2']]) {
      expect(detectTools('https://kit.example/#' + id + '/' + encodeURIComponent(resourceId))[0]).toMatchObject({ id, resourceId });
    }
  });
  it('替换操作打开服务列表，JAR 路径保留登记、归档检查与传输入口', () => {
    for (const command of ['替换服务文件', '替换 JAR', '恢复服务备份', '恢复 JAR 备份']) {
      expect(detectTools(command)[0]).toMatchObject({ id: 'jar', kind: 'workspace' });
      expect(detectTools(command)[0]).not.toHaveProperty('service');
    }
    const jar = '/srv/订单 服务/app.jar', matches = detectTools('"' + jar + '"');
    expect(matches).toContainEqual(expect.objectContaining({ id: 'jar', service: { kind: 'jar', jar } }));
    expect(matches.map(m => m.id)).toEqual(expect.arrayContaining(['jar-inspect', 'zip-inventory', 'file-shares', 'transfer']));
  });
  it.each(['ZIP 压缩包查看与对比', 'ZIP 清单与比较', '对比压缩包', 'build.zip'])('打开 ZIP 工具时保留文件选择入口（%s）', input => {
    const match = detectTools(input).find(item => item.id === 'zip-inventory');
    expect(match).toMatchObject({ kind: 'tool', id: 'zip-inventory' });
    expect(match).not.toHaveProperty('input');
  });
  it('从脚本命令带入启动方式、含空格的脚本路径和逐行参数', () => {
    expect(detectTools('python3 "/srv/my app/main.py" --port 9000')).toContainEqual(expect.objectContaining({
      id: 'jar', service: { kind: 'script', script: '/srv/my app/main.py', args: '--port\n9000' },
    }));
    expect(detectTools('java -Xmx1g -jar app.jar --port 9000')).toContainEqual(expect.objectContaining({
      id: 'jar', service: { kind: 'jar', jar: 'app.jar', jvm: '-Xmx1g', args: '--port\n9000' },
    }));
    expect(detectTools('npm run dev -- --host 0.0.0.0')).toContainEqual(expect.objectContaining({
      id: 'jar', service: { kind: 'npm', script: 'dev', args: '--host\n0.0.0.0' },
    }));
    expect(detectTools('node --version').some(match => match.id === 'jar')).toBe(false);
    expect(detectTools('后端管理')[0].id).toBe('jar');
  });
  it('从 CSS 声明带入实际色值，并区分纯数字状态码', () => {
    expect(detectTools('--brand: #237abc;')[0]).toMatchObject({ id: 'color-convert', input: '#237abc' });
    expect(detectTools('404').map(s => s.id)).not.toContain('color-convert');
  });
  it('识别复制的带引号路径和指向共享栏目的链接', () => {
    const file = detectTools('"D:\\资料\\年度 报表.xlsx"');
    expect(file.map(s => s.id)).toEqual(expect.arrayContaining(['excel-inspect', 'file-shares', 'transfer']));
    const [first] = detectTools('https://kit.example/#knowledge/doc1').filter(s => s.kind === 'workspace');
    expect(first.id).toBe('knowledge');
  });
  it('JSON 专用格式优先，同一契约同时匹配共享栏目', () => {
    const original = '{"openapi":"3.0.0","paths":{}}';
    const matches = detectTools(original);
    expect(matches[0]).toMatchObject({ id: 'openapi-diff', input: original });
    expect(matches.filter(s => s.kind === 'workspace').map(s => s.id)).toEqual(['http', 'mock']);
    expect(detectTools('{"type":"object","properties":{}}')[0]).toMatchObject({ id: 'mock-data', options: { source: 'schema' } });
  });
  it('按原始输入设置 TSV、YAML、经纬度、数值和正则选项', () => {
    expect(detectTools('name\tqty\n一\t2')[0]).toMatchObject({ id: 'csv-json', options: { delimiter: 'tab' } });
    expect(detectTools('[app]\nport = 1420')).toContainEqual(expect.objectContaining({ id: 'yaml', options: { mode: 'toml-yaml' } }));
    expect(detectTools('name: 工具')[0]).toMatchObject({ id: 'yaml', options: { mode: 'yaml-json' } });
    expect(detectTools('116.5,39.9')[0]).toMatchObject({ options: { lon: '116.5', lat: '39.9' } });
    expect(detectTools('1.25rem')[0]).toMatchObject({ id: 'css-unit', options: { from: 'rem', to: 'px' } });
    expect(detectTools('/订单\\d+/gi')[0]).toMatchObject({ id: 'regex', input: '', options: { pattern: '订单\\d+', flags: 'gi' } });
    expect(detectTools('192.168.1.1')[0]).toMatchObject({ id: 'ipv4', input: '192.168.1.1/32' });
  });
  it('名称、文件、共享栏目只打开入口', () => {
    for (const term of ['快速链接设置', '快传链接设置']) {
      expect(detectTools(term)).toEqual([expect.objectContaining({ kind: 'workspace', id: 'transfer' })]);
    }
    expect(detectTools('生成 UUID')[0]).not.toHaveProperty('input');
    for (const result of detectTools('设计稿.png')) expect(result).not.toHaveProperty('input');
    const url = 'https://example.org/search?q=secret';
    expect(detectTools(url).filter(s => s.kind === 'workspace').every(s => !('input' in s))).toBe(true);
  });
  it('排除无效色值、地址、非法子网和二进制伪文本', () => {
    for (const source of ['#12xy56', 'rgb(1 2)', '随意聊聊 #fff']) expect(detectTools(source).map(s => s.id)).not.toContain('color-convert');
    expect(detectTools('http://?').map(s => s.id)).not.toContain('url-inspect');
    expect(detectTools('999.2.1.1/34').map(s => s.id)).not.toContain('ipv4');
    expect(detectTools('//8=').map(s => s.id)).not.toContain('base64');
    expect(detectTools('\uFEFF{"id":1}').map(s => s.id)).toContain('invisible');
  });
});

describe('总览导入交接', () => {
  it.each([
    ['"worker"\n   java.lang.Thread.State: RUNNABLE', 'thread-dump', 'logs'],
    ['[0.1s] GC(2) Pause Young 64M->8M 0.8ms', 'gc-pauses', 'logs'],
    ['[INFO] +- org.example:app:jar:1.2:compile', 'maven-path', 'logs'],
    ['Preparing: SELECT ?\nParameters: 1(Integer)', 'mybatis-sql', 'logs'],
    ['[{"Plan":{"Node Type":"Seq Scan","Plan Rows":1}}]', 'pg-plan', 'json'],
    ['{"version":3,"sources":["main.ts"],"mappings":"AAAA"}', 'source-map', 'json'],
    ['{"nodes":[{"id":1}],"samples":[1],"timeDeltas":[10]}', 'cpu-profile', 'json'],
  ])('分析 %s 保留原文与相关入口', (input, id, related) => {
    const matches = detectTools(input);
    expect(matches.find(item => item.id === id)).toMatchObject({ input });
    expect(matches.map(item => item.id)).toContain(related);
  });
  it.each([
    ['app.js.map', 'source-map'], ['app.cpuprofile', 'cpu-profile'], ['user.proto', 'proto-diff'],
  ])('粘贴 %s 仅提示导入，不把路径当作内容', (file, id) => {
    const match = detectTools(file).find(item => item.id === id);
    expect(match?.kind).toBe('tool');
    expect(match).not.toHaveProperty('input');
  });
  it('为构建统计和消息定义选择匹配的模式，留空对比资料', () => {
    for (const [input, mode] of [
      ['{"modules":[{"name":"./index.js","size":123}]}', 'package'],
      ['{"assets":[{"name":"app.js","size":123}]}', 'output'],
      ['{"outputs":{"app.js":{"bytes":20}}}', 'package'],
    ]) expect(detectTools(input)[0]).toMatchObject({ id: 'bundle-size', input, options: { mode, target: '' } });
    const schema = 'syntax="proto3"; message User { string name=1; }';
    expect(detectTools(schema)[0]).toMatchObject({ id: 'proto-diff', input: schema, options: { mode: 'diff', target: '' } });
    const generic = detectTools('{"nodes":[],"samples":[],"outputs":{"ok":true}}').map(item => item.id);
    expect(generic).not.toContain('bundle-size');
    expect(generic).not.toContain('cpu-profile');
  });
  it('DDL 推荐风险评估并保留基础 SQL 和数据库查询入口', () => {
    const input = 'CREATE UNIQUE INDEX orders_ref ON orders (ref)';
    const matches = detectTools(input);
    expect(matches.map(item => item.id)).toEqual(expect.arrayContaining(['sql', 'sql-dialect', 'ddl-impact', 'db-workbench']));
    expect(matches.find(item => item.id === 'ddl-impact')).toMatchObject({ input, options: { target: '', outputMode: 'report' } });
    expect(matches.find(item => item.id === 'db-workbench')).toMatchObject({ workspaceInput: input });
    expect(detectTools("SELECT 'DROP TABLE x'").map(item => item.id)).not.toContain('ddl-impact');
  });
  it('将 HTTP 地址和请求配置带入快速请求并保留方法与正文', () => {
    const url = 'https://example.test/health';
    const config = '{"url":"https://example.test/service","method":"POST","body":{"id":9007199254740993}}';
    const draft = (text: string) => detectTools(text).flatMap(match =>
      match.kind === 'workspace' && match.id === 'http' && match.httpDraft ? [match.httpDraft] : [])[0];
    expect(parseHttpConfig(draft(url).config)).toMatchObject({ url, method: 'GET' });
    expect(parseHttpConfig(draft(config).config)).toMatchObject({ method: 'POST', body: '{"id":9007199254740993}' });
  });
  it.each([
    ['screen.png', 'pixel-diff'], ['report.XLSX', 'excel-inspect'], ['example.pem', 'cert-inspect'],
    ['sample.parquet', 'parquet-view'], ['fixture.sqlite', 'sqlite-inspect'],
  ])('allows passing a selected %s to %s', (name, id) => {
    expect(matchingFileTools(name).map(match => match.id)).toContain(id);
  });
});

it('keeps plugin tools discoverable alongside related core and shared tools', () => {
  for (const [input, expected] of [
    ['logo.svg', ['svg-optimize','image-compress','pixel-diff','favicon-kit','whiteboard','transfer']],
    ['district.geojson', ['geojson-map','transfer']], ['local.db', ['sqlite-inspect','db-workbench']],
    ['April.XLSX',['excel-inspect','transfer']], ['report.pq',['parquet-view']], ['Text.woff2',['font-inspect']],
  ] as const) expect(detectTools(input).map(p=>p.id),input).toEqual(expect.arrayContaining([...expected]));
  expect(detectTools('POINT (116.3 39.9)').find(p=>p.id==='coord-convert')).toMatchObject({options:{format:'wkt'}});
  expect(detectTools('116.3,39.9').find(p=>p.id==='geo-coordinates')).toMatchObject({options:{lon:'116.3',lat:'39.9'}});
});
