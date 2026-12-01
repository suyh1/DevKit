import { transform } from '/src/tools.ts';

self.onmessage = async ({ data: { id, input, options } }) => {
  try {
    self.postMessage({ output: await transform(id, input, options) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
