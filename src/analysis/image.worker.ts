import { toolFailure } from '../tool-failure';
import { imageReport } from './images';

self.onmessage = async event => {
  const { id, file, options, right } = event.data;
  try { self.postMessage({ report: await imageReport(id, file, options, right) }); }
  catch (error) { self.postMessage({ error: toolFailure(error) }); }
};
