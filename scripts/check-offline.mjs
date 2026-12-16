import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { registerHooks } from 'node:module';

const examples = {
  schema: { schema: { type: 'integer', minimum: 0 }, sample: 1 },
  'i18n-diff': { source: { title: 'Hello {name}' }, target: { title: '你好 {name}' } },
  'openapi-diff': { source: { openapi: '3.0.3', paths: { '/ping': { get: { responses: {} } } } },
                    target: { openapi: '3.0.3', paths: { '/ping': { get: { responses: {} } } } } },
};
const result = (code, details = {}) => ({ version: 1, code, status: ['pass','fail','invalid','error'][code], ...details });
const invalid = result(2, { reason: 'invalid_input' });
const failed = result(3, { reason: 'runtime_error' });
const maxBytes = 1024 * 1024;

async function check(id, stream) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > maxBytes) return result(2, { reason: 'input_limit' });
    chunks.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (!data || Object.keys(data).length !== 2 || !Object.keys(examples[id]).every(key => Object.hasOwn(data, key))) return invalid;
  } catch { return invalid; }
  // Keep the CLI's module hooks and compute budget isolated from the calling process.
  return await new Promise(resolve => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { id, data }, resourceLimits: { maxOldGenerationSizeMb: 128, stackSizeMb: 4 },
    });
    worker.once('message', resolve);
    worker.once('error', () => resolve(failed));
    worker.once('exit', () => resolve(failed));
  });
}

async function main([op, id, file, ...rest]) {
  if (op === 'list' && id === undefined) return result(0, { checks: Object.keys(examples) });
  if (Object.hasOwn(examples, id) && !rest.length) {
    if (op === 'example' && !file) return examples[id];
    if (op === 'check') {
      if (file && file !== '-') {
        if (/^(?:[\\/]{2}|[a-z]+:\/\/)/i.test(file)) return invalid;
        const info = await stat(file);
        if (!info.isFile() || info.size > maxBytes) return invalid;
      }
      return check(id, file && file !== '-' ? createReadStream(file) : process.stdin);
    }
  }
  return result(2, { reason: 'usage', usage: 'list | example ID | check ID [FILE|-]' });
}

function send(value) {
  process.stdout.write(JSON.stringify(value) + '\n', () => process.exit(value.code ?? 0));
}

if (isMainThread) {
  let sent = false;
  function finish(value) {
    if (sent) return;
    sent = true;
    clearTimeout(timer);
    send(value);
  }
  const timer = setTimeout(() => finish(result(3, { reason: 'timeout' })), 10000);
  main(process.argv.slice(2)).then(finish, err => finish(err?.code === 'ENOENT' ? invalid : failed));
} else {
  const source = new URL('../src/', import.meta.url).href;
  registerHooks({
    resolve(name, context, next) {
      if (context.parentURL?.startsWith(source) && /^\.{1,2}\//.test(name)) {
        if (name.endsWith('.json')) return { ...next(name, context), importAttributes: { type: 'json' } };
        if (!/\.\w+$/.test(name)) return next(name + '.ts', context);
      }
      return next(name, context);
    },
  });
  const { id, data } = workerData;
  const modules = {
    schema: () => import('../src/schema-sample.ts'),
    'i18n-diff': () => import('../src/analysis/content.ts'),
    'openapi-diff': () => import('../src/analysis/network.ts'),
  };
  const core = await modules[id]();
  const report = count => result(count ? 1 : 0, { check: id, count, unit: id === 'openapi-diff' ? 'operation' : id === 'schema' ? 'sample' : 'key' });
  const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
  async function compute() {
    if (id === 'schema') {
      const message = core.validateSample(JSON.stringify(data.schema), JSON.stringify(data.sample));
      if (message.startsWith('无法判定')) return result(2, { reason: 'unsupported_schema' });
      return report(message === '校验通过' ? 0 : 1);
    }
    if (![data.source, data.target].every(object)) return invalid;
    const input = JSON.stringify(data.source), options = { target: JSON.stringify(data.target) };
    if (id === 'i18n-diff') return report((await core.localeRows(input, options)).length - 1);
    if (![data.source, data.target].every(spec => /^3\./.test(spec.openapi) && object(spec.paths))) return invalid;
    return report((await core.contractBlocks(input, options)).length);
  }
  try { parentPort.postMessage(await compute()); }
  catch (error) { parentPort.postMessage(error?.code === 'ERR_MODULE_NOT_FOUND' ? failed : invalid); }
}
