import { copyFile, cp, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { root } from './desktop-files.mjs';
import { releaseTargets } from './release-integrity.mjs';

// Load the same registry as the UI, including definitions spread from other modules.
// No HTTP listener, dependency scan, tool execution or network service is started.
export async function readReadmeInputs(directory = root) {
  const manifest = JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8'));
  const server = await createServer({
    root: directory, configFile: false, logLevel: 'error', appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  try {
    const { tools, coreTools = tools } = await server.ssrLoadModule('/src/tools.ts');
    const { categories, workspaceModules = [], coreCategories = categories, coreWorkspaces = workspaceModules } = await server.ssrLoadModule('/src/catalog.ts');
    return { manifest, tools:coreTools, categories:coreCategories, workspaceModules:coreWorkspaces };
  } finally {
    await server.close();
  }
}

const cell = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '&#124;').replace(/\r?\n/g, '<br>');

export function renderReadme(template, { manifest, tools, categories, workspaceModules = [] }, english) {
  if (!manifest.version || !manifest.devDependencies?.electron) throw new Error('README 元数据不完整');
  if (!tools.length || !categories.length) throw new Error('README 工具注册表为空');
  const byId = new Map();
  for (const tool of tools) {
    if (!tool.id || !tool.name || !tool.description || byId.has(tool.id)) throw new Error(`README 工具定义缺失或重复：${tool.id}`);
    byId.set(tool.id, tool);
  }
  const seen = new Set();
  const translated = (section, id) => {
    const value = english[section]?.[id];
    if (!value) throw new Error(`Missing English README entry: ${section}.${id}`);
    return cell(value);
  };
  const catalog = categories.map(category => {
    const rows = category.ids.map(id => {
      const tool = byId.get(id);
      if (!tool || seen.has(id)) throw new Error(`README 分类包含缺失或重复工具：${id}`);
      seen.add(id);
      if (english && !tool.english) throw new Error(`Missing English README tool name: ${id}`);
      if (english) return `| ${cell(tool.english)} | ${translated('tools', id)} | ${cell(tool.name)} |`;
      return `| ${cell(tool.name)} | ${cell(tool.description)} |`;
    });
    if (english) return `<details>\n<summary>${translated('categories', category.key)} (${rows.length})</summary>\n\n| Tool | What you can do | Find it in the app |\n| --- | --- | --- |\n${rows.join('\n')}\n\n</details>`;
    return `### ${category.name}（${rows.length}）\n\n${category.description}\n\n| 工具 | 功能 |\n| --- | --- |\n${rows.join('\n')}`;
  }).join('\n\n');
  if (seen.size !== tools.length) throw new Error(`README 分类未收录工具：${tools.filter(tool => !seen.has(tool.id)).map(tool => tool.id).join(', ')}`);

  const labels = english
    ? ['Windows x64', 'Linux amd64 DEB', 'Linux ARM64 DEB', 'macOS Apple Silicon', 'Linux x86_64 RPM', 'Linux aarch64 RPM']
    : ['Windows x64 安装包', 'Linux amd64 DEB 安装包', 'Linux ARM64 DEB 安装包', 'macOS Apple Silicon (ARM64) 安装包', 'Linux x86_64 RPM 安装包', 'Linux aarch64 RPM 安装包'];
  const commands = ['bundle:windows', 'bundle:linux', 'bundle:linux:arm64', 'bundle:macos:arm64', 'bundle:linux:rpm:x64', 'bundle:linux:rpm:arm64'];
  const packageRows = releaseTargets(manifest.version).map((target, index) => [labels[index], commands[index], `artifacts/${target.folder}/${target.name}`]);
  packageRows.push(
    [english ? 'Kylin Desktop ARM64 (DEB)' : '麒麟桌面 ARM64（DEB）', 'bundle:kylin', english ? 'Same as Linux ARM64' : '同 Linux ARM64'],
    [english ? 'Kylin Advanced Server ARM64 (RPM)' : '麒麟高级服务器 ARM64（RPM）', 'bundle:kylin:server:arm64', english ? 'Same as Linux aarch64 RPM' : '同 Linux aarch64 RPM'],
    [english ? 'Unpacked desktop app' : '当前系统解压版', 'bundle:host', `artifacts/release-${manifest.version}/DevKit-<platform>-<arch>/`],
    [english ? 'Desktop release bundle' : '多平台安装包合集', 'bundle:all', `artifacts/release-${manifest.version}/`],
    [english ? 'Standalone project server' : '独立项目中心服务', 'bundle:project-server', `artifacts/release-${manifest.version}/DevKit_ProjectCenter_${manifest.version}_node24.zip`],
  );
  for (const [, command] of packageRows) {
    if (!manifest.scripts?.[command]) throw new Error(`README 打包命令不存在：${command}`);
  }
  const values = {
    VERSION: manifest.version, ELECTRON_VERSION: manifest.devDependencies.electron,
    PROJECT_AUTHOR: manifest.author?.name || '',
    PROJECT_EMAIL: manifest.author?.email || '',
    PROJECT_LICENSE: manifest.license || '',
    TOOL_COUNT: tools.length, CATEGORY_COUNT: categories.length, MODULE_COUNT: workspaceModules.length,
    TOOL_CATALOG: catalog,
    WORKSPACE_MODULES: [english ? '| What you can do | Find it in the app |' : '| 模块 | 分类 | 功能 |', english ? '| --- | --- |' : '| --- | --- | --- |', ...workspaceModules.map(item => {
      if (!item.id || !item.name || !item.description || !item.category) throw new Error('README 工作台模块定义不完整');
      if (english) return `| ${translated('modules', item.id)} | ${cell(item.name)} |`;
      return `| ${cell(item.name)} | ${cell(item.category)} | ${cell(item.description)} |`;
    })].join('\n'),
    PACKAGE_TABLE: [english ? '| Target | Command | Output |' : '| 目标 | 命令 | 输出 |', '| --- | --- | --- |', ...packageRows.map(([label, command, output]) => `| ${label} | \`npm run ${command}\` | \`${output}\` |`)].join('\n'),
  };
  // Replace only template tokens; descriptions may legitimately contain {{variables}}.
  const result = template.replace(/\{\{([A-Z_]+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(values, key)) throw new Error(`README 模板占位符未知：${key}`);
    return String(values[key]);
  });
  return result.replace(/\r\n/g, '\n').trimEnd() + '\n';
}

const editions = [
  { filename: 'README.md', template: 'README.en.template.md' },
  { filename: 'README.zh-CN.md', template: 'README.template.md' },
];

export async function updateReadme({ directory = root, check = false } = {}) {
  const inputs = await readReadmeInputs(directory);
  const english = JSON.parse(await readFile(path.join(directory, 'scripts/readme-en.json'), 'utf8'));
  const changes = [];
  for (const { filename, template } of editions) {
    const source = await readFile(path.join(directory, 'docs', template), 'utf8');
    const expected = renderReadme(source, inputs, filename === 'README.md' ? english : undefined);
    const output = path.join(directory, filename);
    const current = await readFile(output, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    if (current.replace(/\r\n/g, '\n') !== expected) changes.push({ output, filename, expected });
  }
  if (check && changes.length) throw new Error(`${changes.map(item => item.filename).join(', ')} 与当前功能不一致，请运行 npm run docs:update`);
  for (const { output, filename, expected } of changes) {
    await writeFile(output, expected, 'utf8');
    console.log(`${filename} 已更新：v${inputs.manifest.version}，${inputs.tools.length} 个工具`);
  }
  return changes.length > 0;
}

export async function copyReadme(destination, licenseFilename = 'LICENSE') {
  for (const { filename } of editions) {
    const readme = await readFile(path.join(root, filename), 'utf8');
    await writeFile(path.join(destination, filename), readme.replaceAll('](LICENSE)', `](${licenseFilename})`));
  }
  await copyFile(path.join(root, 'app-icon.svg'), path.join(destination, 'app-icon.svg'));
  await copyFile(path.join(root, 'LICENSE'), path.join(destination, licenseFilename));
  // Skip design sources at the directory boundary, without touching existing destination files.
  const docs = path.join(root, 'docs');
  const design = path.join(docs, 'design');
  await cp(docs, path.join(destination, 'docs'), {
    recursive: true,
    filter: filename => filename !== design && !editions.some(edition => path.basename(filename) === edition.template),
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--check')) throw new Error('Supported option: --check');
  await updateReadme({ check: args.includes('--check') });
}
