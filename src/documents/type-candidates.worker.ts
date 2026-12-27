import { typeCandidates } from '../type-samples';

self.onmessage = async (event: MessageEvent<{ input: string; language: string }>) => {
  const { input, language } = event.data;
  try {
    self.postMessage(await typeCandidates(input, { language }));
  } catch {
    // Keep the manual entry available while the document is incomplete.
    self.postMessage([]);
  }
};
