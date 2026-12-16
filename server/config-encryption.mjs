import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import { promisify } from 'node:util';

// v1 fixes the KDF, cipher and all lengths. The file cannot select a more expensive KDF.
// Header "DKCFG" | version | 16 byte salt | 12 byte IV. The final 16 bytes are the GCM tag.
const magic = Buffer.from([0x44, 0x4b, 0x43, 0x46, 0x47, 1]);
const headerSize = magic.length + 16 + 12, tagSize = 16;
const limit = 64 * 1024 * 1024;
const tooLarge = '加密备份的压缩数据最多 64 MiB。请检查配置目录大小。';
const derive = promisify(scrypt);
let deriving = false;
async function getKey(password, salt) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 256 || !password.trim())
    throw Error('请输入 12 至 256 个字符的备份口令。');
  if (deriving) throw Error('已有备份正在处理，请稍后重试。');
  deriving = true;
  const bytes = Buffer.from(password, 'utf8');
  try { return await derive(bytes, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }); }
  finally { bytes.fill(0); deriving = false; }
}

export async function* encryptArchive(stream, password) {
  const salt = randomBytes(16), iv = randomBytes(12);
  const header = Buffer.concat([magic, salt, iv]);
  const key = await getKey(password, salt);
  try {
    const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: tagSize });
    cipher.setAAD(header);
    yield header;
    let size = 0;
    for await (const chunk of stream) {
      if ((size += chunk.length) > limit) throw Error(tooLarge);
      yield cipher.update(chunk);
    }
    yield cipher.final();
    yield cipher.getAuthTag();
  } finally { key.fill(0); }
}

export async function openArchive(filename, password) {
  const blob = await openAsBlob(filename);
  const header = Buffer.from(await blob.slice(0, headerSize).arrayBuffer());
  if (!header.subarray(0, magic.length - 1).equals(magic.subarray(0, -1))) {
    if (password !== undefined || /\.dkcfg$/i.test(filename)) throw Error('请选择有效的 DevKit 加密备份。');
    return blob;
  }
  if (!header.subarray(0, magic.length).equals(magic)) throw Error('无法识别此加密备份的版本。');
  if (blob.size <= headerSize + tagSize) throw Error('加密备份不完整。');
  if (blob.size > headerSize + limit + tagSize) throw Error(tooLarge);
  if (password === undefined) throw Error('请在 DevKit 桌面端选择口令保护后再恢复此加密备份。');
  const key = await getKey(password, header.subarray(magic.length, magic.length + 16));
  let plaintext;
  try {
    const data = Buffer.from(await blob.slice(headerSize).arrayBuffer());
    const decipher = createDecipheriv('aes-256-gcm', key, header.subarray(-12), { authTagLength: tagSize });
    decipher.setAAD(header);
    decipher.setAuthTag(data.subarray(-tagSize));
    plaintext = decipher.update(data.subarray(0, -tagSize));
    let last;
    try { last = decipher.final(); }
    catch { throw Error('口令错误或加密备份已损坏。没有更改当前配置。'); }
    // Blob copies input bytes. The ZIP parser never sees unauthenticated plaintext.
    return new Blob([plaintext, last]);
  } finally { key.fill(0); plaintext?.fill(0); }
}
