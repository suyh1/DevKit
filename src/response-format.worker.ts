import { formatJson } from './json-format';

self.onmessage = ({ data }: MessageEvent<string>) => {
  try { self.postMessage(formatJson(data, { indent: '2' })); }
  catch { self.postMessage(null); }
};
