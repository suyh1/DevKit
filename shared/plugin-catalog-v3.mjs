// Node-only distribution contract. The plugin repository pins a byte-for-byte
// SDK copy. Package format and application permissions have their own contract.
import { createHash, sign, verify } from 'node:crypto';

export const limits = Object.freeze({
  head: 16384, index: 65536, page: 262144, receipt: 196608,
  total: 64 * 1024 * 1024, count: 10000, objects: 4096, depth: 4, children: 128,
});
export const libraryName = 'plugin-catalog-v3.json';
const downloads = 'https://github.com/suyh1/DevKit-Plugins/releases/download/';
export const catalogUrl = downloads + 'plugin-catalog-v3/catalog-head.json';
const sha = data => createHash('sha256').update(data).digest('hex');
const encode = data => Buffer.from(JSON.stringify(data));
const size = data => Buffer.byteLength(JSON.stringify(data));
const logical = p => p.publisher + '/' + p.logicalId;
const positive = n => Number.isSafeInteger(n) && n > 0;
function check(ok, message = '插件目录格式无效。') {
  if (!ok) throw Error(message);
}
function shape(value, type, fields) {
  check(value?.schema === 3 && value.type === type &&
    Object.keys(value).length === fields.length + 2 && fields.every(k => Object.hasOwn(value,k)));
}
function bounded(value, cap) {
  check(size(value) <= cap, '插件目录超出大小限制。');
}
function signed(body, key) {
  return { ...body, signature: sign(null, encode(body), key).toString('base64') };
}
function authenticate(value, key) {
  const {signature, ...body} = value;
  const raw = typeof signature === 'string' && signature.length === 88 && Buffer.from(signature,'base64');
  check(raw?.length === 64 && raw.toString('base64') === signature && verify(null,encode(body),key,raw),
    '官方插件清单签名无效。');
}
function refCheck(ref) {
  check(ref && Object.keys(ref).length === 5 && ['index','page'].includes(ref.type) &&
    positive(ref.count) && ref.count <= limits.count && positive(ref.size) && ref.size <= limits[ref.type] &&
    typeof ref.sha256 === 'string' && /^[a-f0-9]{64}$/.test(ref.sha256) &&
    typeof ref.release === 'string' && /^catalog-v3-[1-9]\d{0,15}-\d{1,4}$/.test(ref.release));
}
export function objectName(ref) { refCheck(ref); return ref.sha256 + '.json'; }
export function objectUrl(ref) { return downloads + ref.release + '/' + objectName(ref); }
export function verifyHead(head, key) {
  shape(head, 'head', ['sequence','root','count','signature']);
  bounded(head, limits.head);
  authenticate(head, key);
  refCheck(head.root);
  check(positive(head.sequence) && head.count === head.root.count);
  return head;
}

export function sealCatalog(plugins, privateKey) {
  check(Array.isArray(plugins) && plugins.length > 0 && plugins.length <= limits.count);
  const receipts = Array.from(Map.groupBy(plugins,logical).values(), group => {
    const proof = signed({ schema:3, type:'receipt', plugins:group }, privateKey);
    bounded(proof, limits.receipt);
    return proof;
  });
  const library = {schema:3, type:'library', receipts};
  bounded(library, limits.total);
  return library;
}

// Stable prefix splitting keeps unrelated pages unchanged on insertion.
// Never split variants of one logical plugin between receipts or pages.
// Each row's width includes one comma. The last row needs no separator.
const pageBase = size({schema:3,type:'page',receipts:[]}) - 1;
const width = (sum,row) => sum + row.width;
function partition(rows, depth = 0) {
  if (rows.length === 1 || rows.reduce(width,pageBase) <= limits.page / 2) return [rows];
  check(depth < 64);
  const buckets = Map.groupBy(rows, row => row.key[depth]);
  return Array.from(buckets.values()).flatMap(group=>partition(group,depth+1));
}

// Near a reader budget, pack whole receipts in the same hash order. Keep
// boundaries between the 256 prefixes so an insertion stays local.
function pack(rows, prefix) {
  const pages = [];
  let bucket, page, bytes = pageBase;
  for (const row of rows) {
    const key = row.key.slice(0,prefix);
    if (key!==bucket || bytes+row.width>limits.page) {
      bucket = key;
      bytes = pageBase;
      page = [];
      pages.push(page);
    }
    page.push(row);
    bytes+=row.width;
  }
  return pages;
}

export function buildSnapshot(plugins, privateKey, sequence = 1, previous = null) {
  check(positive(sequence));
  const {receipts} = sealCatalog(plugins,privateKey);
  const old = new Map();
  let packed = false;
  if (previous) {
    check(previous.head.sequence < sequence);
    for (const ref of snapshotRefs(previous)) {
      old.set(ref.sha256,ref);
      // The original splitter never makes multi-receipt pages this large.
      if (ref.type==='page' && ref.size>limits.page/2 && previous.objects[ref.sha256].receipts.length>1)
        packed = true;
    }
  }
  const rows = receipts.map(receipt=>({receipt,key:sha(logical(receipt.plugins[0])),width:size(receipt)+1}));
  rows.sort((a,b)=>a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  let pages = partition(rows);
  // Separate entry and exit thresholds prevent small edits from alternating
  // between layouts. Neither layout adds fields or changes any reader limit.
  if (pages.length>=limits.objects*(packed?0.80:0.90) || rows.reduce(width,0)>=limits.total*(packed?0.98:0.99)) {
    const compact = pack(rows,2);
    if (compact.length<pages.length) pages=compact;
  }
  const assemble = groups => assembleSnapshot(groups,plugins.length,privateKey,sequence,old);
  const first = assemble(pages);
  if (size(first)<=limits.total) return first;
  // Remove the bucket boundaries only if their overhead blocks publication.
  const last = assemble(pack(rows,0));
  bounded(last,limits.total);
  return last;
}

function assembleSnapshot(pages, packageCount, privateKey, sequence, old) {
  const objects = Object.create(null);
  let added = 0, count = 0;
  function put(node, countHere) {
    const bytes = encode(node), digest = sha(bytes);
    check(++count <= limits.objects && bytes.length <= limits[node.type], '插件目录超出大小限制。');
    objects[digest] = node;
    return old.get(digest) ?? {
      type:node.type,release:'catalog-v3-' + sequence + '-' + Math.floor(added++/800),
      sha256:digest,size:bytes.length,count:countHere,
    };
  }
  let refs = pages.map(rows=>put({schema:3,type:'page',receipts:rows.map(r=>r.receipt)},
    rows.reduce((n,r)=>n+r.receipt.plugins.length,0)));
  for (let depth=1; refs.length>1; depth++) {
    check(depth <= limits.depth);
    const level=[];
    for (let i=0; i<refs.length; i+=limits.children) {
      const children = refs.slice(i,i+limits.children);
      level.push(put({schema:3,type:'index',children},children.reduce((n,r)=>n+r.count,0)));
    }
    refs=level;
  }
  const head = signed({ schema:3,type:'head',sequence,count:packageCount,root:refs[0] },privateKey);
  bounded(head,limits.head);
  return {schema:3,type:'snapshot',head,objects};
}

function checkNode(node, ref) {
  if (ref.type === 'page') {
    shape(node,'page',['receipts']);
    check(Array.isArray(node.receipts) && node.receipts.length && node.receipts.length <= ref.count &&
      node.receipts.reduce((n,r)=>n+r.plugins.length,0) === ref.count);
    return [];
  }
  shape(node,'index',['children']);
  check(Array.isArray(node.children) && node.children.length && node.children.length <= limits.children);
  node.children.forEach(refCheck);
  check(node.children.reduce((n,r)=>n+r.count,0) === ref.count);
  return node.children;
}
function budget() {
  const seen = new Set();
  let bytes = 0;
  return (ref,depth) => {
    refCheck(ref);
    bytes += ref.size;
    check(!seen.has(ref.sha256) && seen.size < limits.objects && bytes <= limits.total &&
      depth <= limits.depth, '插件目录重复引用或超出读取限制。');
    seen.add(ref.sha256);
  };
}
export function snapshotRefs(snapshot) {
  shape(snapshot,'snapshot',['head','objects']);
  const refs = [], accept = budget();
  function walk(ref,depth) {
    accept(ref,depth);
    refs.push(ref);
    const node = snapshot.objects[ref.sha256];
    check(node && size(node) === ref.size && sha(encode(node))===ref.sha256, '插件目录分片缺失或与签名不符。');
    for (const child of checkNode(node,ref)) walk(child,depth+1);
  }
  walk(snapshot.head.root,0);
  check(refs.length === Object.keys(snapshot.objects).length);
  return refs;
}
export function snapshotFiles(snapshot) {
  const files = new Map([[catalogUrl,encode(snapshot.head)]]);
  for (const ref of snapshotRefs(snapshot)) files.set(objectUrl(ref),encode(snapshot.objects[ref.sha256]));
  return files;
}

export function verifyCatalog(input, publicKey) {
  bounded(input,limits.total);
  let receipts;
  if (input?.type === 'snapshot') {
    verifyHead(input.head,publicKey);
    receipts = snapshotRefs(input).filter(ref=>ref.type==='page').flatMap(ref=>input.objects[ref.sha256].receipts);
  } else if (input?.type === 'receipt') {
    receipts = [input];
  } else {
    const page = input?.type === 'page';
    shape(input,page?'page':'library',['receipts']);
    if (page) bounded(input,limits.page);
    receipts = input.receipts;
  }
  check(Array.isArray(receipts) && receipts.length && receipts.length <= limits.count);
  const groups = new Set(), plugins = [];
  for (const proof of receipts) {
    shape(proof,'receipt',['plugins','signature']);
    bounded(proof,limits.receipt);
    authenticate(proof,publicKey);
    check(Array.isArray(proof.plugins) && proof.plugins.length && plugins.length + proof.plugins.length <= limits.count);
    const id = logical(proof.plugins[0]);
    check(!groups.has(id) && proof.plugins.every(item=>logical(item)===id));
    groups.add(id);
    plugins.push(...proof.plugins);
  }
  return {plugins,receipts};
}

// Walk only authenticated references. Do not schedule unbounded requests from
// an index and never expose a partial result to the store.
export async function fetchSnapshot(head, publicKey, read) {
  return (await fetchInventory(head,publicKey,read)).source;
}

// Keep the verified rows together with their snapshot so consumers can
// validate local policies without repeating every signature verification.
export async function fetchInventory(head, publicKey, read) {
  verifyHead(head,publicKey);
  const objects = Object.create(null), accept = budget();
  let queue = [head.root];
  for (let depth=0; queue.length; depth++) {
    queue.forEach(ref=>accept(ref,depth));
    const next = [], iterator = queue.values();
    let stopped = false;
    async function worker() {
      for (const ref of iterator) {
        if (stopped) break;
        try {
          const data = await read(ref);
          check(data instanceof Uint8Array && data.length===ref.size && sha(data)===ref.sha256, '插件目录分片缺失或与签名不符。');
          const node = JSON.parse(Buffer.from(data).toString('utf8'));
          next.push(...checkNode(node,ref));
          objects[ref.sha256]=node;
        } catch(error) { stopped=true; throw error; }
      }
    }
    await Promise.all(Array.from({length:Math.min(queue.length,4)},worker));
    queue=next;
  }
  const snapshot = {schema:3,type:'snapshot',head,objects};
  return {source:snapshot, ...verifyCatalog(snapshot,publicKey)};
}
