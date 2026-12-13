// Each name is an explicit part of the workspace API. Browser imports use this
// fixed list, never a filesystem path from the package.
const bindings: Record<string, () => Promise<unknown>> = {
  '../shared/file-timestamp.mjs': () => import('../shared/file-timestamp.mjs'),
  '../shared/routing-profiles.mjs': () => import('../shared/routing-profiles.mjs'),
  '../shared/sharing.mjs': () => import('../shared/sharing.mjs'),
  './HostPathPicker': () => import('./HostPathPicker'),
  './directory-room': () => import('./directory-room'),
  './planning-share-api': () => import('./planning-share-api'),
  './CodeEditor': () => import('./CodeEditor'),
  './Confirmation': () => import('./Confirmation'),
  './FileMeta': () => import('./FileMeta'),
  './FloatingDetails': () => import('./FloatingDetails'),
  './JsonViewer': () => import('./JsonViewer'),
  './Motion': () => import('./Motion'),
  './OpsEditor': () => import('./OpsEditor'),
  './PathSummary': () => import('./PathSummary'),
  './ResultPager': () => import('./ResultPager'),
  './SegmentedControl': () => import('./SegmentedControl'),
  './SessionClipboard': () => import('./SessionClipboard'),
  './SessionDock': () => import('./SessionDock'),
  './Skeleton': () => import('./Skeleton'),
  './TextControl': () => import('./TextControl'),
  './ToastStack': () => import('./ToastStack'),
  './analysis/tabular': () => import('./analysis/tabular'),
  './audit-labels': () => import('./audit-labels'),
  './catalog': () => import('./catalog'),
  './api-library': () => import('./api-library'),
  './collab-api': () => import('./collab-api'),
  './developer': () => import('./developer'),
  './files': () => import('./files'),
  './knowledge-language': () => import('./knowledge-language'),
  './lan-api': () => import('./lan-api'),
  './motion-primitives': () => import('./motion-primitives'),
  './ops-api': () => import('./ops-api'),
  './project-api': () => import('./project-api'),
  './project-components': () => import('./project-components'),
  './related-workspaces': () => import('./related-workspaces'),
  './remote-clipboard': () => import('./remote-clipboard'),
  './result-model': () => import('./result-model'),
  './tool-card-motion': () => import('./tool-card-motion'),
  './tools': () => import('./tools'),
  './useDirectoryDetail': () => import('./useDirectoryDetail'),
  './useInputSeed': () => import('./useInputSeed'),
  './useNarrowWorkspace': () => import('./useNarrowWorkspace'),
  './workspace-links': () => import('./workspace-links'),
  './workspace-remote': () => import('./workspace-remote'),
  '@codemirror/view': () => import('@codemirror/view'),
  'react': () => import('react'),
  'react-dom': () => import('react-dom'),
  'react/jsx-runtime': () => import('react/jsx-runtime'),
};

export async function workspaceBindings(names: string[]) {
  return Object.fromEntries(await Promise.all(names.map(async name => {
    if (!Object.hasOwn(bindings, name)) throw Error('主程序暂不支持此工作区接口。');
    return [name, await bindings[name]()] as const;
  })));
}
