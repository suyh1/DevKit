import { digestChunks } from './digest-chunks';

self.onmessage = async (event: MessageEvent<Blob>) => {
  try {
    const digest = await digestChunks(event.data, bytes => self.postMessage({ bytes }));
    self.postMessage({ digest });
  } catch (failure) { self.postMessage({ error: (failure as Error).message || '文件读取失败。' }); }
};
