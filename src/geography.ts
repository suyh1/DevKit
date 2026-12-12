import type { GeoMode } from './geo-config';

export type GeoPoint = { lon: number; lat: number; rawLon?: string; rawLat?: string; source?: string; line?: number; direction?: string };
export type GeoIssue = { source: string; line: number; reason: string };
export type GeoResult = { mode: GeoMode; signature: string; points: GeoPoint[]; issues: GeoIssue[]; removed: number };
export function readGeoCache(output: string): Partial<Record<GeoMode, GeoResult>> {
  try {
    const value = JSON.parse(output), cache: Partial<Record<GeoMode, GeoResult>> = {};
    for (const mode of ['convert', 'circle', 'extract'] as const) {
      const r = value?.[mode];
      if (r?.mode !== mode || typeof r.signature !== 'string' || r.signature.length > 2_000_000 || !Number.isInteger(r.removed) || r.removed < 0 || !Array.isArray(r.points) || r.points.length > 5000 || !Array.isArray(r.issues) || r.issues.length > 10000) continue;
      if (!r.points.every((p: GeoPoint) => p && Number.isFinite(p.lon) && Math.abs(p.lon) <= 180 && Number.isFinite(p.lat) && Math.abs(p.lat) <= 90 && (p.source === undefined || typeof p.source === 'string') && (p.line === undefined || Number.isInteger(p.line)) && (p.direction === undefined || typeof p.direction === 'string'))) continue;
      if (!r.points.every((p: GeoPoint) => [p.rawLon, p.rawLat].every(raw => raw === undefined || typeof raw === 'string' && raw.length <= 200))) continue;
      if (!r.issues.every((p: GeoIssue) => p && typeof p.source === 'string' && typeof p.reason === 'string' && Number.isInteger(p.line))) continue;
      cache[mode] = r;
    }
    return cache;
  } catch { return {}; }
}
export function mergeGeoOutput(previous: string, fresh: string): string {
  const result = JSON.parse(fresh) as GeoResult;
  return JSON.stringify({ ...readGeoCache(previous), [result.mode]: result });
}
