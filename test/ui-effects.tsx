import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BentoGrid, BentoGridItem } from '../build/ui-sources/bento-grid';
import { ShortDetail, SummaryNumber, SurfaceLight, TabHighlight, TaskBeam } from '../src/SurfaceEffects';
import { DisplayModeProvider } from '../src/DisplayMode';
import '../src/theme-tokens.css';

function Check() {
  const [fast, performance] = useState(false);
  const [tab, select] = useState('a');
  const [open, expand] = useState(false);
  const [active, pulse] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  return <DisplayModeProvider mode={fast ? 'performance' : 'normal'}>
    <button id="mode" onClick={() => performance(!fast)}>性能模式</button>
    <section style={{position:'relative', isolation:'isolate', height:100, width:300}}>
      <SurfaceLight/><textarea aria-label="内容识别" />
    </section>
    <BentoGrid className="home-bento">
      <BentoGridItem title="示例主机" description={<SummaryNumber value={tab === 'a' ? 12 : 34} />} />
    </BentoGrid>
    <div className="api-view-toolbar">
      <div className="api-tabs" ref={group}>
        {['a','b'].map(id => <button key={id} data-view={id} aria-selected={id === tab}
          onClick={() => select(id)}>{id}</button>)}
        <TabHighlight group={group} value={tab} />
      </div>
    </div>
    <button id="expand" onClick={() => expand(!open)}>说明</button>
    <ShortDetail open={open}><p id="hint">安装命令</p></ShortDetail>
    <div className="pc-probe-progress">
      <TaskBeam active={active} />
      <button id="task" onClick={() => pulse(!active)}>{active ? '停止' : '开始'}</button>
    </div>
  </DisplayModeProvider>;
}

createRoot(document.getElementById('root')!).render(<Check/>);
