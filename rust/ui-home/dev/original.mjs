import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import OriginalOverview from '../../../src/Overview.tsx?home-original';
import { workspaceModules, defaultPinnedSharedModules } from '../../../src/catalog.ts';
import '../../../src/theme.css';

const root = createRoot(document.getElementById('root'));
let Overview = OriginalOverview;
export async function selectHost(candidate) {
  Overview = candidate ? (await import('../../../src/Overview.tsx')).default : OriginalOverview;
}
export const opened = [];
const noop = () => {};
const visit = { screen: 'launch' };
export const order = workspaceModules.map(item => item.id);
export const pinned = [...defaultPinnedSharedModules];
export function render(ids, pins, apple, workspace, search) {
  window.devkitDesktop = { platform: apple ? 'darwin' : 'linux' };
  flushSync(() => root.render(React.createElement(Overview, {
    // A fresh App.tsx session starts with these two favorites.
    active: true, mode: 'home', homeVisit: visit, tasks: [], favorites: ['json', 'timestamp'], recent: [], library: 'list',
    onLibrary: noop, onDetect: noop, onChoose: noop, onCatalogChoose: noop, onFavorite: noop, onBrowse: noop, onResume: noop,
    sharedModules: ids.map(id => workspaceModules.find(w => w.id === id)).filter(Boolean),
    pinnedShared: pins, onOpenWorkspace: workspace ? id => opened.push(id) : undefined,
    onOpenSearch: search ? () => opened.push('search') : undefined,
  })));
  const card = document.querySelector('.home-launch .home-bento.has-shared > .home-bento-card.home-bento-shared');
  const section = document.querySelector('.home-launch');
  const button = b => ({ name: b.title, icon: b.querySelector('svg').outerHTML });
  const actions = [...section.querySelectorAll('.smart-open-actions > button')];
  return {
    html: card?.outerHTML ?? '',
    section: section.outerHTML,
    quick: [...section.querySelectorAll('.quick-start > button')].map(button),
    actionIcons: actions.map(b => [...b.querySelectorAll('svg')].map(svg => svg.outerHTML)),
    labelWidths: actions.map(b => b.querySelector('.motion-label-slot').style.minWidth),
    browse: section.querySelector('.overview-library-entry > svg').outerHTML,
    buttons: [...card?.querySelectorAll('.home-shared-shortcuts > button') ?? []].map(button),
  };
}
