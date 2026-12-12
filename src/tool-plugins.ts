import { useEffect, useState } from 'react';
import catalog from '../official-plugins.json';
import { pluginAssetUrl, useOfficialPlugins } from './official-plugins';
import type { Options } from './tools';
import type { GeoPoint } from './geography';

const providers = new Map<string, {id:string; name:string}>();
for (const plugin of catalog.plugins) {
  if (plugin.capability !== 'tool-worker-v1' || !('tools' in plugin)) continue;
  for (const id of plugin.tools || []) providers.set(id, {id:plugin.id, name:plugin.name});
}

export const pluginForTool = (id: string) => providers.get(id);

type State = ReturnType<typeof useOfficialPlugins>;
export function toolPluginAction(id: string, state: State) {
  const plugin = pluginForTool(id);
  if (!plugin || state.installed.has(plugin.id)) return;
  if (!state.ready) return { id:plugin.id, label:'正在检查插件', checking:true };
  const status = state.plugins.find(p => p.id === plugin.id)?.status;
  const action = status === 'disabled' ? '启用' : status === 'incompatible' ? '更新' : '安装';
  return { id:plugin.id, label:action + '「' + plugin.name + '」插件', checking:false };
}

export function toolWorkerUrl(id:string, state: State) {
  const plugin = pluginForTool(id);
  if (!plugin || !state.installed.has(plugin.id)) return;
  return pluginAssetUrl(plugin.id,'tool.js');
}

type CoordinateFields = { lon:string; lat:string };
export type GeographyView = {
  coordinateCells(point:GeoPoint, options:Options): [string,string];
  coordinatesText(points:GeoPoint[], options:Options, column?:'lon'|'lat'):string;
  coordinateInput(point:GeoPoint):CoordinateFields;
  splitCoordinatePair(text:string, order?:string):CoordinateFields;
  decimalText(value:number, places:number):string;
  dmsText(value:number, axis:'lon'|'lat', places:number, style:string):string;
  shapes(input:string): { type:string; paths:number[][][]; name:string }[];
};

// Coordinate entry and rendering need the same formatting and parsing as the worker.
export function useGeographyView() {
  const plugins = useOfficialPlugins();
  const url = toolWorkerUrl('geo-coordinates', plugins);
  const [loaded, setLoaded] = useState<{url:string; view?:GeographyView}>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    if (url) {
      const source = url + '&attempt=' + attempt;
      void import(/* @vite-ignore */ source).then(view => {
        if (current) setLoaded({url,view});
      }, () => { if (current) setLoaded({url}); });
    } else setLoaded(undefined);
    return () => { current = false; };
  }, [url,attempt]);
  const result = loaded && loaded.url === url ? loaded : undefined;
  return { view:result?.view, failed:!!result && !result.view, retry:() => { setLoaded(undefined); retry(i=>i+1); },
    action:toolPluginAction('geo-coordinates', plugins) };
}
