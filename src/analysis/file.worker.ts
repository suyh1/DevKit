import { toolFailure } from '../tool-failure';
import { analyzeFile } from './file-analysis';
self.onmessage = async (e) => {
  try {
    const { id, file, options, right } = e.data;
    self.postMessage({ report: await analyzeFile(id, file, options, right) });
  } catch (error) {
    self.postMessage({ error: toolFailure(error) });
  }
};
