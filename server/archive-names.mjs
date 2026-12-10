import { localFileTimestamp } from '../shared/file-timestamp.mjs';

export function archiveOutputName(label, created, timeZone) {
  const safe = label.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_');
  let name = '';
  for (const character of safe) {
    // Leave room for the prefix, timestamp, archive extension and collision suffix on UTF-8 filesystems.
    if (Buffer.byteLength(name + character) > 210) break;
    name += character;
  }
  return `code-bak-${name.trim().replace(/[ .]+$/, '') || '打包'}-${localFileTimestamp(new Date(created), timeZone)}`;
}

export const isArchiveOutput = name => /^\.?devkit-archive-[a-f0-9-]{36}(?:\.part)?$/.test(name) ||
  /^code-bak-.+-\d{14}(?:-\d+)?(?:\.zip|\.tar\.gz|\.z\d{2,4})?$/is.test(name);

export function archiveExtension(name) {
  const match = /(?:\.zip|\.tar\.gz|\.z\d{2,4})$/.exec(name);
  if (!match) throw new Error('无法识别成品的压缩格式。');
  return match[0];
}

export function archiveStem(name) {
  return name.slice(0, -archiveExtension(name).length);
}

export function legacyProjectName(name) {
  return archiveStem(name).replace(/_backup_\d{8}_\d{6}_[a-f0-9]{8}$/, '') + archiveExtension(name);
}
