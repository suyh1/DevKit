import { toolFailure } from '../tool-failure';
import { imageReport } from './images';

self.onmessage = async event => {
  const { id, file, options } = event.data;
  try { self.postMessage({ report: await imageReport(id, file, options) }); }
  catch (error) { self.postMessage({ error: toolFailure(error) }); }
};
