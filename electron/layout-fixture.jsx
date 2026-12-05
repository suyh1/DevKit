import React from 'react';
import { createRoot } from 'react-dom/client';
import Overview from '../src/Overview';
import { ScreenshotBoard } from '../src/ScreenshotBoard';
import CommandPalette from '../src/CommandPalette';
import { createTask } from '../src/workbench';

export function mountFixture() {
  const container = document.createElement('main');
  document.body.appendChild(container);
  document.getElementById('root').hidden = true;
  const root = createRoot(container);
  const noop = () => {};
  return {
    overview(count) {
      const states = ['idle','running','success','error','stale','cancelled'];
      const tasks = Array.from({length:count}, (_,i) => ({...createTask('json'),status:states[i%states.length]}));
      root.render(<Overview mode="home" homeVisit={{screen:'launch'}} favorites={[]} recent={[]} tasks={tasks} library="grid"
        onDetect={noop} onChoose={noop} onFavorite={noop} onBrowse={noop} onResume={noop} onLibrary={noop} />);
    },
    board(edit) { root.render(<section className="collab-page"><ScreenshotBoard active edit={edit}/></section>); },
    search() { root.render(<CommandPalette open onClose={noop} pages={['knowledge']} />); },
    remove() { root.unmount(); container.remove(); document.getElementById('root').hidden = false; },
  };
}
