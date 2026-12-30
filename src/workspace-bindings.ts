/// <reference path="../shared/sdk/workspace-v1.d.ts" />
import { createElement } from 'react';
import exportsV1 from '../shared/sdk/workspace-exports-v1.json';
import { localEntry, resolveEntry, type PluginRegistry } from '../shared/workspace-plugins.mjs';

type Name = keyof DevKitWorkspaceV1;
type Route = (page: string, operation?: string) => string;
type OwnRoutes = (group?: "protocols" | "workspaces") => Map<string, string>;
type Loaders = { [K in Name]: (route: Route, own: OwnRoutes, request: Route) => Promise<DevKitWorkspaceV1[K]> };

// Implementations can use internal modules. Only projected, versioned exports
// cross the boundary, including for hand-written workspace factories.
const loaders: Loaders = {
  'devkit:v1/timestamp': () => import('../shared/file-timestamp.mjs'),
  'devkit:v1/CodeEditor': () => import('./CodeEditor'),
  'devkit:v1/Confirmation': () => import('./Confirmation'),
  'devkit:v1/FileMeta': () => import('./FileMeta'),
  'devkit:v1/FloatingDetails': () => import('./FloatingDetails'),
  'devkit:v1/JsonViewer': () => import('./JsonViewer'),
  'devkit:v1/Motion': () => import('./Motion'),
  'devkit:v1/OpsEditor': () => import('./OpsEditor'),
  'devkit:v1/PathSummary': () => import('./PathSummary'),
  'devkit:v1/ResultPager': () => import('./ResultPager'),
  'devkit:v1/SegmentedControl': () => import('./SegmentedControl'),
  'devkit:v1/SessionDock': () => import('./SessionDock'),
  'devkit:v1/Skeleton': () => import('./Skeleton'),
  'devkit:v1/TextControl': () => import('./TextControl'),
  'devkit:v1/ToastStack': () => import('./ToastStack'),
  'devkit:v1/csv': () => import('./analysis/tabular'),
  'devkit:v1/audit': () => import('./audit-labels'),
  'devkit:v1/env': () => import('./developer'),
  'devkit:v1/files': () => import('./files'),
  'devkit:v1/syntax': () => import('./knowledge-language'),
  'devkit:v1/clipboard': () => import('./motion-primitives'),
  'devkit:v1/forms': () => import('./project-components'),
  'devkit:v1/json': () => import('./result-model'),
  'devkit:v1/card': () => import('./tool-card-motion'),
  'devkit:v1/useDirectoryDetail': () => import('./useDirectoryDetail'),
  'devkit:v1/useInputSeed': () => import('./useInputSeed'),
  'devkit:v1/useNarrowWorkspace': () => import('./useNarrowWorkspace'),
  'react': () => import('react'),
  'react-dom': () => import('react-dom'),
  'react/jsx-runtime': () => import('react/jsx-runtime'),
  'devkit:v1/HostPathPicker': () => import('./HostPathPicker'),
  'devkit:v1/directory': () => import('./directory-room'),
  'devkit:v1/catalog': async () => {
    const { workspaceModules } = await import('./catalog');
    return { get workspaceModules() { return workspaceModules.map(({ id, name, description }) => ({ id, name, description })); } };
  },
  'devkit:v1/tools': async () => {
    const { tools, formatJson } = await import('./tools');
    return { formatJson, get tools() { return tools.map(({ id, name }) => ({ id, name })); } };
  },
  'devkit:v1/operations': async (_route, _own, request) => {
    const { isOpsDesktop, opsRequest } = await import('./ops-api');
    return { isOpsDesktop, opsRequest: (page, ...args) => opsRequest(request(page), ...args) };
  },
  'devkit:v1/collaboration': async (_route, _own, request) => {
    const { collab, useCollabList, useLive, useOperation } = await import('./collab-api');
    return {
      useLive, useOperation, isCollabDesktop: () => !!window.devkitCollab,
      collab: (page, ...args) => collab(request(page), ...args),
      useCollabList: (page, ...args) => useCollabList(request(page), ...args),
    };
  },
  'devkit:v1/grants': async (_route, own) => ({
    async visitorGrants(section) {
      const page = own().get(section);
      if (!page) throw Error('无法查看其他工作区的权限。');
      const { projectRequest, isProjectDesktop } = await import('./project-api');
      if (!isProjectDesktop()) throw Error('请在桌面端管理访客权限。');
      const { visitorServices } = await import('../shared/sharing.mjs');
      const sharing = await projectRequest<import('./project-api').Sharing>('sharing');
      if (page !== own().get(section)) throw Error('工作区授权已变更。');
      return (sharing.visitors ?? []).map(({ name, services }) => ({
        name, grants: visitorServices(sharing.services, services)[page] ?? {},
      }));
    },
  }),
  'devkit:v1/endpoints': async () => ({
    async readEndpoints() {
      const { apiLibrary } = await import('./api-library');
      const { state } = await apiLibrary('get-library');
      return state.projects.map(({ id, name, endpoints }) => ({
        id, name, endpoints: endpoints.map(({ id, name, method, path, requestSchema, parameters, responses }) => ({
          id, name, method, path, requestSchema,
          parameters: parameters.map(({ name, location }) => ({ name, location })),
          responses: responses.map(({ status, description, contentType, schema, example }) =>
            ({ status, description, contentType, schema, example })),
        })),
      }));
    },
  }),
  'devkit:v1/connections': async (_route, own) => {
    const { lanRequest, sharedLanInventory } = await import('./lan-api');
    const hasDesktopConnections = () => !!window.devkitDesktop?.lanHosts;
    return {
      hasDesktopConnections, desktopPlatform: () => window.devkitDesktop?.platform,
      async lanRequest<T>(action: import('devkit:v1/connections').ConnectionAction, value?: unknown): Promise<T> {
        if (action === 'protocol-call') {
          const call = value as { slot?: string; action?: string; payload?: unknown };
          const slot = call?.slot && own('protocols').get(call.slot);
          if (!slot) throw Error('此连接入口未授权。');
          return lanRequest<T>(action, { slot, action: call.action, payload: call.payload });
        }
        if (action === 'list') {
          const rows = await lanRequest<import('./lan-api').LanHost[]>('list');
          return rows.map(({ id, name, mode, address, port, user, auth, hasPassword, revision, fingerprint, jumpHostId }) =>
            ({ id, name, mode, address, port, user, auth, hasPassword, revision, fingerprint, jumpHostId })) as T;
        }
        if (!['test','ssh-ipv4-fingerprint','ssh-ipv4-enroll','clipboard-write','clipboard-write-image','clipboard-read','clipboard-content'].includes(action))
          throw Error('此连接操作未开放。');
        return lanRequest<T>(action, value);
      },
      async connectionSummaries() {
        const hosts = hasDesktopConnections() ? await lanRequest<import('./lan-api').LanHost[]>('list') : (await sharedLanInventory()).hosts;
        return hosts.map(({ id, name, address, mode }) => ({ id, name, address, mode }));
      },
    };
  },
  'devkit:v1/file-shares': async () => {
    const { publishedShares, fileShareRequest } = await import('./planning-share-api');
    return { publishedShares, fileShareRequest: () => fileShareRequest('get') };
  },
  'devkit:v1/remote': async (_route, own, request) => {
    const { remoteAccess, remoteRequest, remoteResponse } = await import('./workspace-remote');
    return {
      workspaceUrl(page, action) {
        if (!/^[a-zA-Z0-9_-]+$/.test(action)) throw Error('无效的工作区操作。');
        return '/api/' + encodeURIComponent(request(page, action)) + '/' + action;
      },
      remoteResponse(path, options) {
        const parts = /^[/]api[/]([^/]+)[/]([a-zA-Z0-9_-]+)([?].*)?$/.exec(path);
        if (!parts) throw Error('无效的工作区地址。');
        return remoteResponse('/api/' + encodeURIComponent(request(decodeURIComponent(parts[1]), parts[2])) + '/' + parts[2] + (parts[3] ?? ''), options);
      },
      remoteRequest: (page, action, ...args) => remoteRequest(request(page, action), action, ...args),
      remoteAccess() {
        const current = remoteAccess();
        if (!current) return null;
        const { visitor, role, services } = current;
        const allowed = [...own()].flatMap(([local, page]) => {
          const access = services?.[page as keyof typeof services];
          return access?.enabled ? [[local, { ...access }]] : [];
        });
        return { visitor, role, ...(current.remoteAdmin && { remoteAdmin: true }), services: services && Object.fromEntries(allowed) };
      },
    };
  },
  'devkit:v1/navigation': async route => {
    const { useWorkspaceResource, openWorkspaceLink, workspaceHash, workspaceSearch, ResourceLink } = await import('./workspace-links');
    return {
      ResourceLink: props => createElement(ResourceLink, { ...props, page: route(props.page) }),
      useWorkspaceResource: page => useWorkspaceResource(route(page)),
      openWorkspaceLink: (page, id) => openWorkspaceLink(route(page), id),
      workspaceHash: (page, id) => workspaceHash(route(page), id),
      workspaceSearch: (pages, ...args) => workspaceSearch(pages.map(page => route(page)), ...args),
    };
  },
  'devkit:v1/related': async route => {
    const { useRelatedCreation, useWorkspaceGuard, workspaceRestriction, RelatedLink, CreateRelated, ...other } = await import('./related-workspaces');
    return {
      ...other, CreateRelated: props => createElement(CreateRelated, { ...props, page: route(props.page), from: route(props.from) }),
      RelatedLink: props => createElement(RelatedLink, { ...props, page: route(props.page) }),
      useRelatedCreation: (page, ...args) => useRelatedCreation(route(page), ...args),
      workspaceRestriction: (page, ...permissions) => workspaceRestriction(route(page), ...permissions),
      useWorkspaceGuard() {
        const guard = useWorkspaceGuard();
        return (page, ...permissions) => guard(route(page), ...permissions);
      },
    };
  },
};

export async function workspaceBindings(names: string[], provider: string, live: () => PluginRegistry) {
  if (!Array.isArray(names) || names.length > Object.keys(loaders).length || new Set(names).size !== names.length ||
      names.some(name => typeof name !== 'string' || !Object.hasOwn(loaders, name) || !Object.hasOwn(exportsV1, name)))
    throw Error('主程序暂不支持此工作区接口。');

  // Bind the factory to this provider's stable identities. Recheck the
  // active view after activation, revocation, and the arrival of a namesake.
  const initial = live();
  const keysFor = (group: 'workspaces' | 'protocols') => Object.entries(initial.entries ?? {})
    .filter(([key, entry]) => entry.provider === provider && key.split('/')[2] === group && initial[group][entry.route] === provider)
    .map(([key]) => key);
  const keys = keysFor('workspaces'), protocols = keysFor('protocols');
  const own: OwnRoutes = (group = 'workspaces') => {
    const active = live(), pages = new Map<string, string>();
    for (const key of group === 'workspaces' ? keys : protocols) {
      const entry = active.entries?.[key];
      if (entry?.provider === provider && active[group][entry.route] === provider)
        pages.set(localEntry(key), entry.route);
    }
    return pages;
  };
  const request: Route = (page, operation) => {
    const current = live();
    if (operation && current.workspaces[page] === 'core' && current.allowedOperations?.some(item =>
        item.provider === provider && item.section === page && item.action === operation &&
        current.protocols[item.slot] === provider)) return page;
    const key = keys.find(key => key === page || localEntry(key) === page);
    const target = key && own().get(localEntry(key));
    if (!target) throw Error('工作区已停用或不再授权。');
    return target;
  };
  const route: Route = page => {
    if (keys.some(key => key === page || localEntry(key) === page)) {
      const target = own().get(localEntry(page));
      if (!target) throw Error('工作区已停用或不再授权。');
      return target;
    }
    return resolveEntry(live(), 'workspaces', page)?.route ?? page;
  };
  return Object.fromEntries(await Promise.all((names as Name[]).map(async name => {
    const implementation = await loaders[name](route, own, request);
    const projected = Object.create(null);
    for (const key of exportsV1[name]) {
      if (!Object.hasOwn(implementation, key)) throw Error('工作区接口版本不匹配。');
      Object.defineProperty(projected, key, { enumerable: true, get: () => Reflect.get(implementation, key) });
    }
    return [name, Object.freeze(projected)] as const;
  })));
}
