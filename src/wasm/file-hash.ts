import { FileHash, initSync } from './hash.js';
import binary from './hash_bg.wasm?url&inline';
import { embeddedWasm } from './bytes';
initSync({ module: embeddedWasm(binary) });
export { FileHash };
