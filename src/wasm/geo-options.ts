import type { Options } from '../tools';
import { geoDefaults, validateGeoOptions as validateLegacyOptions } from '../geo-config';
import { initSync, cacheSignature, checkOptions } from './geo.js';
import binary from './geo_bg.wasm?url&inline';
import { embeddedWasm } from './bytes';

let ready = false;
function ensureReady() {
  if (!ready) {
    initSync({ module: embeddedWasm(binary) });
    ready = true;
  }
}

const optionKeys = Object.keys(geoDefaults);

export function validateGeoOptions(options: Options): Options {
  ensureReady();
  const snapshot = { ...geoDefaults, ...options };
  // Untyped callers may provide objects with observable RegExp/Number coercions.
  if (typeof snapshot.decimals !== 'string' || typeof snapshot.seconds !== 'string') return validateLegacyOptions(snapshot);
  checkOptions(snapshot, optionKeys);
  return snapshot;
}

export function geoSignature(input: string, options: Options): string {
  ensureReady();
  return cacheSignature(input, { ...geoDefaults, ...options });
}
