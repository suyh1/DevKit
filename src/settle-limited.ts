export async function settleLimited<T>(items: T[], concurrency: number, job: (item: T) => Promise<void>, signal?: AbortSignal) {
  const results: PromiseSettledResult<void>[] = [];
  let cursor = 0;
  async function run() {
    while (!signal?.aborted && cursor < items.length) {
      const i = cursor++;
      try { await job(items[i]); results[i] = { status: 'fulfilled', value: undefined }; }
      catch (reason) { results[i] = { status: 'rejected', reason }; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, run));
  return results;
}
