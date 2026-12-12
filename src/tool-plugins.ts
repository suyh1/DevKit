import { useEffect, useState } from 'react';
import { pluginAssetUrl, useOfficialPlugins, type OfficialPlugin } from './official-plugins';
import type { PluginRegistry } from '../shared/workspace-plugins.mjs';
import type { Options } from './tools';
import type { GeoPoint } from './geography';

type WorkerState = {
  registry: PluginRegistry;
  plugins: readonly Pick<OfficialPlugin, 'id' | 'capability'>[];
};

export function toolWorkerUrl(id: string, { registry, plugins }: WorkerState) {
  const provider = registry.tools[id];
  if (!provider || !plugins.some(plugin => plugin.id === provider && plugin.capability === 'tool-worker-v1')) return;
  return pluginAssetUrl(provider, 'tool.js');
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
  return { view:result?.view, failed:!!result && !result.view, retry:() => { setLoaded(undefined); retry(i=>i+1); } };
}
