import {
  access,
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { acquireProjectLock } from "./project-lock.mjs";
import { readProjectEnvelope, profileFilename, projectSnapshotFiles } from "./project-store.mjs";

import { configGuide } from '../shared/config-directory.mjs';
import { configGroup, organizeConfigs, projectProfile, projectSnapshot } from './config-layout.mjs';
import { applyConfigRestore } from './config-restore.mjs';

const exists = async (file) => {
  try {
    await access(file);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
};

// Missing indexes can indicate either an interrupted copy or damage to a
// newer store. Check every existing project file before copying the first.
async function copyMissingProjectFiles(source, destination, index, validated) {
  const pending = new Set(projectSnapshotFiles(index).keys());
  if (index.current.schemaVersion === 2) {
    for (const profile of validated.current.profiles) pending.add(profileFilename(profile.id));
  }
  for (const name of await readdir(destination)) {
    if (!projectProfile.test(name) && !projectSnapshot.test(name)) continue;
    const file = path.join(destination, name), original = path.join(source, name);
    const info = await lstat(file);
    if (!pending.has(name) || !info.isFile() || info.size !== (await lstat(original)).size ||
        !(await readFile(file)).equals(await readFile(original)))
      throw new Error('项目索引缺失，现有档案或快照与旧配置不一致。请先核对并恢复完整备份，原文件已保留：' + name);
    pending.delete(name);
  }
  for (const name of pending)
    await copyFile(path.join(source, name), path.join(destination, name), constants.COPYFILE_EXCL);
}

const instructions = guides => `DevKit 配置目录

${configGuide(guides).map(group => [
  group.path + '  ' + group.title,
  ...Object.entries(group.files).map(([name, detail]) => '  ' + name + '  ' + detail),
].join('\n')).join('\n\n')}

桌面顶栏「配置文件」可下载 configs ZIP，或选择备份并让 DevKit 自动重启以完成恢复。
独立服务停止后可运行 node server/start.mjs --restore-configs <备份.zip>。
加上 --preview 可先核对插件差异。恢复后请按需安装缺少的插件。
原配置会保存在 .devkit-restore 下。目录含有共享凭据，请妥善保管。
仅迁移项目时可使用项目中心的 JSON 导出和合并导入。
`;

export async function prepareProjectConfigs(directory, legacyDirectories = [], plugins, onRollback) {
  directory = path.resolve(directory);
  let release;
  try {
    const restoredConfig = await applyConfigRestore(directory, plugins).catch(error => {
      // The desktop can show a retry prompt and keep using the original
      // workspace. Never start services against a partial or unknown state.
      if (!error.rolledBack || !onRollback) throw error;
      onRollback(error.message);
    });
    await mkdir(directory, { recursive: true });
    release = await acquireProjectLock(directory);
    await organizeConfigs(directory);
    const projects = await configGroup(directory, 'projects');
    const sharing = await configGroup(directory, 'sharing');
    let migratedFrom = "";
    if (
      !(await exists(path.join(projects, "projects.json"))) &&
      !(await exists(path.join(projects, ".projects-pending.json")))
    ) {
      for (const legacy of legacyDirectories.map((item) =>
        path.resolve(item),
      )) {
        if (
          legacy === directory ||
          !(await exists(path.join(legacy, "projects.json")))
        )
          continue;
        const unlockLegacy = await acquireProjectLock(legacy);
        try {
          const bytes = await readFile(path.join(legacy, "projects.json"));
          const validated = await readProjectEnvelope(legacy);
          if (await exists(path.join(legacy, ".projects-pending.json")))
            throw new Error(
              "来源目录存在待恢复的保存，请先启动来源主机完成恢复，再迁移。",
            );
          const index = JSON.parse(bytes.toString("utf8"));
          await copyMissingProjectFiles(legacy, projects, index, validated);
          // Commit projects.json last; a partial migration is retried on next start.
          if (
            (await exists(path.join(legacy, "sharing.json"))) &&
            !(await exists(path.join(sharing, "sharing.json")))
          ) {
            JSON.parse(
              await readFile(path.join(legacy, "sharing.json"), "utf8"),
            );
            await copyFile(
              path.join(legacy, "sharing.json"),
              path.join(sharing, "sharing.json"),
              constants.COPYFILE_EXCL,
            );
          }
          const temporary = path.join(
            directory,
            `.migration-${randomUUID()}.tmp`,
          );
          try {
            await writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
            await writeFile(
              path.join(projects, "migration.json"),
              JSON.stringify(
                { migratedFrom: legacy, migratedAt: new Date().toISOString() },
                null,
                2,
              ),
              { mode: 0o600 },
            );
            await rename(temporary, path.join(projects, "projects.json"));
          } finally {
            await unlink(temporary).catch((error) => {
              if (error.code !== "ENOENT") throw error;
            });
          }
          migratedFrom = legacy;
        } finally {
          await unlockLegacy();
        }
        break;
      }
    }
    const guides = await (plugins?.recordedConfigGuides?.() ?? plugins?.list?.());
    await writeFile(path.join(directory, "README.txt"), instructions(guides), {
      mode: 0o600,
    });
    return { directory, portable: true, migratedFrom, restoredConfig };
  } catch (error) {
    if (["EACCES", "EPERM", "EROFS"].includes(error.code))
      throw new Error(
        `配置目录不可写：${directory}\n请将 DevKit 安装到当前用户可写的位置，或由管理员授予当前用户该 configs 目录的写入权限。不会改存到其他目录。`,
      );
    throw new Error(`配置目录：${directory}\n${error.message}`);
  } finally {
    await release?.();
  }
}
