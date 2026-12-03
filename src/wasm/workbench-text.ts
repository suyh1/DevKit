import { initSync, transformText } from './text.js';
import binary from './text_bg.wasm?url&inline';
import { embeddedWasm } from './bytes';

initSync({ module: embeddedWasm(binary) });
export { transformText };
export { convertRadix, transformUnicode } from './text.js';
