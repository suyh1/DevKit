import { toolFailure } from '../tool-failure';
import { analyzeFile, certificateBlocks } from './file-analysis';
self.onmessage = async (e) => {
  try {
    const { id, file, options, right } = e.data;
    if (id === 'cert-inspect' && e.data.probe === 'certificate-count') {
      if (file.size > 128 * 1024 * 1024) throw Error('单个文件上限 128 MiB');
      const blocks = certificateBlocks(await file.text());
      self.postMessage({ count: blocks?.length ?? 1, pem: !!blocks });
      return;
    }
    self.postMessage({ report: await analyzeFile(id, file, options, right) });
  } catch (error) {
    self.postMessage({ error: toolFailure(error) });
  }
};
