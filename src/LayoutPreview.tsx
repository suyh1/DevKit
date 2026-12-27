import type { Layout } from './AppearanceExtensions';
import { LayoutGrid, List, Star } from 'lucide-react';

type Props = { entry: Layout; frame?: string; navigation?: string };

// These examples never read the user's favorites, task inputs or usage history.
export default function LayoutPreview({ entry, frame, navigation }: Props) {
  const { slot, layout, read } = entry;
  if (slot === 'tool.card') return <div className="layout-example" data-example="cards">
    <span className="example-card"><LayoutGrid size={16} />卡片<span>当前工具</span></span>
    <span className="example-card"><List size={16} />列表<span>当前工具</span></span>
    {layout.variant === 'accent' && <small>起始侧深色线标出当前工具，外框显示键盘焦点。</small>}
  </div>;
  if (slot === 'shell.status') return <div className="layout-example" data-example="status">
    <span>工具任务 5</span><span>共享栏目 3</span><strong>{layout.variant === 'running' ? '运行中 1 项' : '已打开 8 项'}</strong>
    <small>底部状态栏示例</small>
  </div>;
  if (slot === 'overview.widgets' || slot === 'overview.layout') return <div className="layout-example"
    data-example={slot === 'overview.layout' ? layout.variant : 'widgets'}>
    <span className="example-wide">内容识别</span>
    {read && <strong className="example-wide">{read === 'history' ? '最近使用' : '收藏快捷入口'} · 最多 {layout.limit} 项</strong>}
    <span>常用工具</span><span>置顶栏目</span>
  </div>;
  if (slot !== 'shell.layout' && slot !== 'shell.navigation') return null;
  const side = slot === 'shell.layout' ? layout.variant : frame;
  const density = slot === 'shell.navigation' ? layout.variant : navigation;
  const position = density === 'top' ? '顶部' : density === 'floating' ? '浮动' : side === 'right' ? '右侧' : '左侧';
  const spacing = density === 'compact' ? '紧凑' : density === 'spacious' ? '宽松' : '默认';
  return <div className="layout-example" data-example="navigation" data-side={position} data-spacing={density}>
    <div className="example-rail"><span>工作台</span><span>工具库</span><span>工具分类</span></div>
    <div className="example-shell"><span>任务标签</span><span><Star size={13} /> 置顶栏目</span><span>状态栏</span></div>
    <small>导航位置 {position} · 行距 {spacing}</small>
  </div>;
}
