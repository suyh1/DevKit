import { lstat, mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Refuse junctions/symlinks when reading or updating public package outputs.
export async function plainPath(filename, directory = false) {
  const info = await lstat(filename);
  if (!(directory ? info.isDirectory() : info.isFile()) || path.relative(filename, await realpath(filename))) {
    throw new Error(`Unsafe artifact path: ${filename}`);
  }
  return filename;
}

export async function artifactDirectory(...parts) {
  let dir = await realpath(root);
  for (const part of ['artifacts', ...parts]) {
    dir = path.join(dir, part);
    await mkdir(dir).catch(error => { if (error.code !== 'EEXIST') throw error; });
    await plainPath(dir, true);
  }
  return dir;
}