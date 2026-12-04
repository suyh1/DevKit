//! File operations shared by the native dialogs. Write beside the destination so
//! cancelling or failing partway through never truncates an existing backup.
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::Path,
};
use tempfile::NamedTempFile;
use zip::{ZipWriter, write::SimpleFileOptions};

pub fn read_limited(path: &Path, limit: usize) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    File::open(path)?
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() > limit {
        return Err(io::Error::other(format!(
            "文件超过 {} MB 限制。",
            limit / 1_000_000
        )));
    }
    Ok(bytes)
}

pub fn read_text(path: &Path) -> io::Result<String> {
    let bytes = read_limited(path, 8_000_000)?;
    let (encoding, bom) = encoding_rs::Encoding::for_bom(&bytes).unwrap_or((encoding_rs::UTF_8, 0));
    if encoding == encoding_rs::UTF_8 && bytes.contains(&0) {
        return Err(io::Error::other("文件包含二进制内容。"));
    }
    let text = encoding
        .decode_without_bom_handling_and_without_replacement(&bytes[bom..])
        .ok_or_else(|| io::Error::other("请选择 UTF-8 或带 BOM 的 UTF-16 文本。"))?;
    if text.encode_utf16().count() > 2_000_000 {
        return Err(io::Error::other("文本超过 2,000,000 字符限制。"));
    }
    Ok(text.into_owned())
}

fn atomic_write(path: &Path, write: impl FnOnce(&mut File) -> io::Result<()>) -> io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::other("目标缺少目录"))?;
    let mut tmp = NamedTempFile::new_in(parent)?;
    write(tmp.as_file_mut())?;
    tmp.as_file().sync_all()?;
    tmp.persist(path)?;
    Ok(())
}

pub fn save_text(path: &Path, text: &str) -> io::Result<()> {
    atomic_write(path, |file| file.write_all(text.as_bytes()))
}

pub fn backup(root: &Path, path: &Path) -> io::Result<()> {
    let root = root.canonicalize()?;
    let dest = path
        .parent()
        .ok_or_else(|| io::Error::other("目标缺少目录"))?
        .canonicalize()?;
    if dest.starts_with(&root) {
        return Err(io::Error::other("请将 ZIP 保存到 configs 目录以外的位置。"));
    }
    atomic_write(path, |file| {
        let mut zip = ZipWriter::new(file);
        add_directory(&mut zip, &root, Path::new(""), "configs/")?;
        zip.finish()?;
        Ok(())
    })
}

fn add_directory(
    zip: &mut ZipWriter<&mut File>,
    root: &Path,
    relative: &Path,
    prefix: &str,
) -> io::Result<()> {
    let dir = root.join(relative);
    if dir.canonicalize()? != dir {
        return Err(io::Error::other("打包期间目录发生变化。"));
    }
    zip.add_directory(prefix, SimpleFileOptions::default())?;
    for entry in fs::read_dir(&dir)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        if !ty.is_dir() && !ty.is_file() {
            continue;
        }
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| io::Error::other("配置文件名不是 UTF-8。"))?;
        if name.contains('\\') {
            return Err(io::Error::other("配置文件名包含反斜线。"));
        }
        if (name == ".lock"
            && matches!(
                relative.to_str(),
                Some("" | "http" | "jar" | "monitor" | "nginx")
            ))
            || (name.starts_with(".devkit-") && name.ends_with(".tmp"))
        {
            continue;
        }
        let member = format!("{prefix}{name}");
        if ty.is_dir() {
            add_directory(zip, root, &relative.join(&name), &format!("{member}/"))?;
        } else {
            let path = entry.path();
            let mut file = File::open(&path)?;
            let before = file.metadata()?;
            if !before.is_file() || path.canonicalize()? != path {
                return Err(io::Error::other("打包期间文件发生变化。"));
            }
            zip.start_file(member, SimpleFileOptions::default().unix_permissions(0o600))?;
            let size = io::copy(&mut file, zip)?;
            let after = file.metadata()?;
            if size != before.len()
                || after.modified()? != before.modified()?
                || path.canonicalize()? != path
            {
                return Err(io::Error::other("打包期间文件发生变化，请重新下载。"));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_unicode_and_archives_only_config_members() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("configs");
        fs::create_dir_all(root.join("projects")).unwrap();
        let path = root.join("projects/data.txt");
        fs::write(&path, [0xff, 0xfe, 0x60, 0x4f]).unwrap();
        assert_eq!(read_text(&path).unwrap(), "你");
        fs::write(root.join(".lock"), "lock").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(tmp.path(), root.join("outside")).unwrap();
        assert!(backup(&root, &root.join("loop.zip")).is_err());
        let archive = tmp.path().join("backup.zip");
        backup(&root, &archive).unwrap();
        let zip = zip::ZipArchive::new(File::open(archive).unwrap()).unwrap();
        assert!(zip.file_names().any(|n| n == "configs/projects/data.txt"));
        assert_eq!(zip.len(), 3);
    }
}
