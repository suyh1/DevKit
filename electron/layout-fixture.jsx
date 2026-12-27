import React from 'react';
import { createRoot } from 'react-dom/client';
import Overview from '../src/Overview';
import { RunningTasks, StatusMenu } from '../src/TaskStatusMenus';
import { PluginPanel } from '../src/WorkspacePlugin';
import CommandPalette from '../src/CommandPalette';
import { createTask } from '../src/workbench';

export function mountFixture({provider, component, page}) {
  const container = document.createElement('main');
  document.body.appendChild(container);
  document.getElementById('root').hidden = true;
  const root = createRoot(container);
  const noop = () => {};
  return {
    overview(count) {
      const states = ['idle','running','success','error','stale','cancelled'];
      const tasks = Array.from({length:count}, (_,i) => ({...createTask('json'),status:states[i%states.length]}));
      const tabs = tasks.map(task => ({id:task.id, name:'JSON 格式化'}));
      const running = tasks.filter(task => task.status==='running');
      root.render(<div style={{display:'grid',gridTemplateRows:'minmax(0,1fr) auto',height:'100dvh'}}>
        <section className="workspace overview-workspace">
          <Overview mode="home" homeVisit={{screen:'launch'}} favorites={[]} recent={[]} tasks={tasks} library="grid"
          onMode={noop} onScreen={noop} onClearRecent={noop} onDetect={noop} onChoose={noop} onFavorite={noop} onBrowse={noop} onResume={noop} onLibrary={noop} />
        </section>
        <footer className="app-statusbar">
          <RunningTasks tabs={tabs} running={running} toolName={()=>'JSON 格式化'} jump={noop}/>
          <StatusMenu tabs={tabs} toolCount={count} running={running} jump={noop}
            status={[{key:'test-count',name:'已打开',layout:{variant:'opened'}}]}/>
        </footer>
      </div>);
    },
    board(edit) { root.render(<section className="collab-page"><PluginPanel id={provider} component={component} props={{active:true,edit}}/></section>); },
    search() { root.render(<CommandPalette open onClose={noop} pages={[page]} />); },
    remove() { root.unmount(); container.remove(); document.getElementById('root').hidden = false; },
  };
}
