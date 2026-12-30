import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import NginxDeployReview, {
  FileList,
  initialView,
  packageCount,
  packageFolders,
  readyToCommit,
  selectionRequest,
  TakeoverRows,
} from './NginxDeployReview';
import { ConfigurationDiff, configurationDiff, packageText } from './NginxDeployCompare';
import type { DeployFile, DeployPlan } from './nginx-api';

const config: DeployFile = {
  name: 'config/runtime.js', slot: 2, kind: '保留', config: true, keep: true, takeover: false,
  exists: true, compare: true, size: 2, companions: ['config/runtime.js.gz'],
};
const home: DeployFile = {
  name: 'index.html', slot: 0, kind: '覆盖', takeover: true, size: 10, exists: true,
  regenerate: ['index.html.br', 'index.html.gz'],
};
const plan: DeployPlan = {
  token: 'preview', plan: 'selection', directory: '/www', selectionVersion: 1, preserve: true,
  files: [config], count: 3, takeover: [0], added: 1, replaced: 1, kept: 1,
  skipped: 0, same: 0, changed: [0, 1], matched: 1, configs: 1, generated: 2,
  start: 0, total: 25, backupSize: 32, required: 128, free: 500, canManage: true,
};
function review(next: DeployPlan, rollback = false) {
  return renderToStaticMarkup(<NginxDeployReview active plan={next} rollback={rollback}
    files={[{ name: config.name, blob: new Blob(['{}']) }]} request={async () => { throw Error('not interactive'); }}
    accepted={new Set()} onAccept={vi.fn()} onUpdate={vi.fn()} onBusy={vi.fn()} onInvalid={vi.fn()} />);
}

describe('前端部署预览', () => {
  it('默认全部替换，即使有已记规则也只提供开启入口与接管确认', () => {
    const next: DeployPlan = { ...plan, preserve: false, saved: true, matched: 2, count: 2, kept: 0,
      files: [home, { ...config, keep: false, kind: '覆盖' }], changed: [0, 2] };
    expect(initialView(next, false)).toMatchObject({ filter: '', query: '', start: 0, count: 2 });
    const page = review(next);
    expect(page).toContain('配置文件保留');
    expect(page).toContain('默认全部替换');
    expect(page).not.toContain('checked=""');
    expect(page).toContain('接管并覆盖 index.html');
    expect(page).toContain('包括重建并覆盖');
    expect(page).toContain('index.html.br、index.html.gz');
    expect(page).toContain('config/runtime.js');
    for (const hidden of ['配置清单', '保留全部配置', '替换全部配置', '恢复推荐', '按目录选择', '应用已记规则',
      '对比配置', '保留 config/runtime.js', '同步选择', '筛选文件路径', '保留与跳过', '升级目标端'])
      expect(page).not.toContain(hidden);
    expect(readyToCommit(next, new Set())).toBe(false);
    expect(readyToCommit(next, new Set([0]))).toBe(true);
  });

  it('切换保留模式回到第一页并清除旧搜索，仅开启且有配置时定位配置清单', () => {
    const current = { start: 200, filter: 'keep', query: 'example' };
    expect(selectionRequest(plan, current, { preserve: true })).toEqual({
      token: plan.token, plan: plan.plan, query: '', start: 0, filter: 'config', change: { preserve: true },
    });
    expect(selectionRequest(plan, current, { preserve: false })).toEqual({
      token: plan.token, plan: plan.plan, query: '', start: 0, filter: '', change: { preserve: false },
    });
    expect(selectionRequest({ ...plan, configs: 0 }, current, { preserve: true }).filter).toBe('');
    expect(selectionRequest(plan, current, { slot: 2, keep: false })).toMatchObject(current);
  });

  it('默认全替换仍可检索大清单和分页，但不能提前对比或选择保留', () => {
    const page = review({ ...plan, preserve: false, files: [home], count: 20_000, matched: 20_000 });
    expect(page).toContain('筛选文件路径');
    expect(page).toContain('文件页码');
    expect(page).not.toContain('保留与跳过');
    expect(page).not.toContain('对比配置');
  });

  it('配置优先且压缩副本不计入包内总数，完整管理员可对比文本', () => {
    expect(initialView(plan, false)).toMatchObject({ filter: 'config', count: 1 });
    expect(initialView({ ...plan, configs: 0 }, false).filter).toBe('');
    expect(packageCount(plan)).toBe(3);
    const page = review({ ...plan, saved: true });
    for (const label of ['配置清单 1', '全部文件 3', '保留全部配置', '替换全部配置', '恢复推荐', '按目录选择',
      '应用已记规则', '对比配置 config/runtime.js', '同步选择', 'config/runtime.js.gz', '接管确认'])
      expect(page).toContain(label);
    expect(page).toContain('勾选表示保留线上文件');
    expect(page).toContain('此处勾选表示同意接管并覆盖');
  });
  it('普通访客可作单次选择，但对比原文按钮不可达', () => {
    const page = review({ ...plan, canManage: false });
    expect(page).toContain('保留 config/runtime.js');
    expect(page).toContain('目标主机管理员权限');
    expect(page).not.toContain('对比配置 config/runtime.js');
  });
  it('旧目标仅提供原预览能力，回滚不允许调整部署内容', () => {
    const old = { ...plan, selectionVersion: undefined, count: undefined, matched: undefined };
    expect(packageCount(old)).toBe(2);
    expect(review(old)).toContain('升级目标端');
    for (const html of [review(old), review(plan, true)]) {
      expect(html).not.toContain('配置文件保留');
      expect(html).not.toContain('按目录选择');
      expect(html).not.toContain('保留全部配置');
      expect(html).not.toContain('对比配置 config/runtime.js');
      expect(html).not.toContain('保留 config/runtime.js');
    }
    expect(review(plan, true)).toContain('回滚清单');
  });
  it('保留项按原始槽位切换。接管确认只改变接受集合并包含重建副本', () => {
    const select = vi.fn(), compare = vi.fn();
    const listing = FileList({ view: initialView(plan, false), editable: true, canManage: true, select, compare });
    const row = listing.props.children[0];
    row.props.children[0].props.children.props.onChange({ target: { checked: false } });
    expect(select).toHaveBeenCalledWith({ slot: 2, keep: false });
    row.props.children.at(-1).props.onClick();
    expect(compare).toHaveBeenCalledWith(config);
    const onAccept = vi.fn(), accepted = new Set([200]);
    const approval = TakeoverRows({ rows: [home], accepted, onAccept });
    expect(renderToStaticMarkup(approval)).toContain('index.html.br、index.html.gz');
    approval.props.children[0].props.children[0].props.children[0].props.onChange({ target: { checked: true } });
    expect(onAccept).toHaveBeenCalledWith(new Set([0, 200]));
    expect(accepted).toEqual(new Set([200]));
    expect(select).toHaveBeenCalledTimes(1);
  });
  it('清单无写入、存在阻断或槽位变化时都不能提交', () => {
    expect(readyToCommit(plan, new Set([0]))).toBe(true);
    expect(readyToCommit(plan, new Set([1]))).toBe(false);
    expect(readyToCommit({ ...plan, blocked: '首页不可用' }, new Set([0]))).toBe(false);
    expect(readyToCommit({ ...plan, changed: [], takeover: [] }, new Set())).toBe(false);
  });
  it('保留线上不存在的文件明确显示跳过，20,000 个文件仍可搜索和翻页', () => {
    const page = review({ ...plan, count: 20_000, matched: 20_000, configs: 0,
      files: [{ ...config, exists: false, kind: '跳过', compare: false }] });
    expect(page).toContain('线上不存在，本次不新增');
    expect(page).toContain('文件页码');
    expect(page).toContain('匹配 20000 项');
  });
  it('按完整目录分组，包含子目录，区分同前缀的目录，不对根文件创建空路径', () => {
    const names = ['index.html', 'config/a.js', 'config/regional/b.js', 'config/regional/b.js.gz', 'configs/a.js'];
    const folders = new Map(packageFolders(names.map(name => ({ name, blob: new Blob() }))));
    expect(folders).toEqual(new Map([['config/', 3], ['config/regional/', 2], ['configs/', 1]]));
  });
});

describe('管理员配置对比', () => {
  it('按相邻差异对齐两侧内容，渲染时转义文件文本', () => {
    const online = 'const host = "production";\nlet version = 1;\n';
    const incoming = 'const host = "production";\n<script>alert(1)</script>\n';
    const { blocks } = configurationDiff(online, incoming);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].same).toBe(true);
    expect(blocks[1].online).toContain('version');
    expect(blocks[1].incoming).toContain('<script>');
    const html = renderToStaticMarkup(<ConfigurationDiff online={online} incoming={incoming} />);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(renderToStaticMarkup(<ConfigurationDiff online={'abc\r\n'} incoming={'abc\n'} />)).toContain('换行格式不同');
  });
  it('仅读取清单中对应的 UTF-8 小文本，禁止混入错误路径、二进制和无效编码', async () => {
    const sample = { name: config.name, blob: new Blob(['{}']) };
    await expect(packageText(config, sample)).resolves.toBe('{}');
    await expect(packageText(config, { ...sample, name: 'other.js' })).rejects.toThrow('已变化');
    await expect(packageText(config, { ...sample, blob: new Blob(['a\0']) })).rejects.toThrow('二进制');
    await expect(packageText(config, { ...sample, blob: new Blob([new Uint8Array([255, 255])]) })).rejects.toThrow('UTF-8');
    await expect(packageText({ ...config, size: 131073 }, sample)).rejects.toThrow('128 KiB');
  });
});
