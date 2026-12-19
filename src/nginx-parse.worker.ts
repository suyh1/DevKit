import { parseNginx } from '../shared/nginx.mjs';

self.onmessage = (event: MessageEvent<string>) => {
  try { self.postMessage({ nodes: parseNginx(event.data), error: '' }); }
  catch (failure) { self.postMessage({ nodes: [], error: (failure as Error).message }); }
};
