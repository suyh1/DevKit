use crate::csv_row;
use rusqlite::{types::ValueRef, Connection};
use serde_json::{json, Value};
use std::io::Read;
use wasm_bindgen::prelude::*;

fn display(value: ValueRef<'_>) -> String {
    match value {
        ValueRef::Null => String::new(),
        ValueRef::Integer(n) => n.to_string(),
        ValueRef::Real(n) => n.to_string(),
        ValueRef::Text(bytes) => String::from_utf8_lossy(bytes).into_owned(),
        ValueRef::Blob(bytes) => {
            use std::fmt::Write;
            let mut hex = String::new();
            for b in bytes.iter().take(24) {
                write!(hex, "{b:02x}").unwrap();
            }
            let suffix = if bytes.len() > 24 { "…" } else { "" };
            format!("BLOB({}B: 0x{hex}{suffix})", bytes.len())
        }
    }
}

#[wasm_bindgen]
pub fn sqlite_report(
    bytes: &[u8],
    sheet: &str,
    query: &str,
    offset: u32,
    limit: u32,
) -> Result<String, JsError> {
    if bytes.len() < 100 {
        return Err(JsError::new("文件过小，不是有效的 SQLite 3 数据库"));
    }
    if !bytes.starts_with(b"SQLite format 3\0") {
        return Err(JsError::new("文件头不是 SQLite format 3"));
    }
    if bytes.len() > 128 * 1024 * 1024 {
        return Err(JsError::new("单个文件上限 128 MiB"));
    }
    let mut db = Connection::open_in_memory()?;
    let checkpointed = bytes[18..20] == [2, 2];
    if checkpointed {
        // deserialize has no WAL sidecar. Open the checkpointed main-file snapshot
        // in rollback mode in memory, leaving the caller's file untouched.
        let snapshot = bytes[..18].chain(&[1, 1][..]).chain(&bytes[20..]);
        db.deserialize_read_exact("main", snapshot, bytes.len(), true)?;
    } else {
        db.deserialize_read_exact("main", bytes, bytes.len(), true)?;
    }
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY;")?;
    let header = |at| u32::from_be_bytes(bytes[at..at + 4].try_into().unwrap());
    let version = header(96);
    let encoding = match header(56) {
        2 => "UTF-16LE",
        3 => "UTF-16BE",
        _ => "UTF-8",
    };
    let encoded = u16::from_be_bytes([bytes[16], bytes[17]]);
    let size = if encoded == 1 {
        65536
    } else {
        u32::from(encoded)
    };
    let pages: u32 = db.query_row("PRAGMA page_count", [], |r| r.get(0))?;
    let mut schema = db.prepare(
        "SELECT type,name,tbl_name,rootpage,coalesce(sql,'') FROM sqlite_schema ORDER BY rowid",
    )?;
    let mut cursor = schema.query([])?;
    let mut choices = Vec::<String>::new();
    let mut counts = [0usize; 3];
    let mut rows = "类型,名称,所属表,根页,列数,DDL 定义".to_owned();
    while let Some(r) = cursor.next()? {
        let kind: String = r.get(0)?;
        let name: String = r.get(1)?;
        let root: i64 = r.get(3)?;
        let ddl: String = r.get(4)?;
        let columns = if kind == "table" && root > 0 {
            choices.push(name.clone());
            db.query_row("SELECT count(*) FROM pragma_table_info(?1)", [&name], |r| {
                r.get::<_, i64>(0)
            })?
            .to_string()
        } else {
            String::new()
        };
        match kind.as_str() {
            "index" => counts[0] += 1,
            "view" => counts[1] += 1,
            "trigger" => counts[2] += 1,
            _ => {}
        }
        rows.push_str("\r\n");
        csv_row(
            &mut rows,
            &[
                kind,
                name,
                r.get(2)?,
                root.to_string(),
                columns,
                ddl.split_whitespace().collect::<Vec<_>>().join(" "),
            ],
        );
    }
    let mut summary=format!("SQLite {}.{}.{} · {encoding} · 页大小 {size} B · 共 {pages} 页（空闲页 {}）\n表 {} 张 · 索引 {} 个 · 视图 {} 个 · 触发器 {} 个 · user_version={} · app_id={} · schema={}",
        version/1_000_000,version/1000%1000,version%1000,header(36),choices.len(),counts[0],counts[1],counts[2],header(60),header(68),header(40));
    if checkpointed {
        summary.push_str("\nWAL 模式：展示主文件中已检查点写入的数据。");
    }
    let mut data = Value::Null;
    if let Some(name) = choices
        .iter()
        .find(|s| s.as_str() == sheet)
        .or_else(|| choices.first())
    {
        let identifier = name.replace('"', "\"\"");
        let filter = query.trim().to_lowercase();
        let source = format!("main.\"{identifier}\"");
        let total: i64 =
            db.query_row(&format!("SELECT count(*) FROM {source}"), [], |r| r.get(0))?;
        let mut sql = format!("SELECT * FROM {source}");
        if filter.is_empty() {
            sql.push_str(" LIMIT ?1 OFFSET ?2");
        }
        let mut stmt = db.prepare(&sql)?;
        let cols = stmt.column_count();
        let mut output = String::new();
        csv_row(&mut output, &stmt.column_names().collect::<Vec<_>>());
        let mut matched = 0u64;
        let mut shown = 0u32;
        let mut cursor = if filter.is_empty() {
            stmt.query([limit, offset])?
        } else {
            stmt.query([])?
        };
        while let Some(r) = cursor.next()? {
            let cells = (0..cols)
                .map(|i| r.get_ref(i).map(display))
                .collect::<rusqlite::Result<Vec<_>>>()?;
            if !filter.is_empty() && !cells.iter().any(|s| s.to_lowercase().contains(&filter)) {
                continue;
            }
            if (filter.is_empty() || matched >= u64::from(offset)) && shown < limit {
                output.push_str("\r\n");
                csv_row(&mut output, &cells);
                shown += 1;
            }
            matched += 1;
        }
        let hits = if filter.is_empty() {
            String::new()
        } else {
            format!("（筛选命中 {matched} 行）")
        };
        summary.push_str(&format!(
            "\n当前表 {name}：共 {total} 行{hits}，导出第 {}–{} 行",
            u64::from(offset) + 1,
            u64::from(offset) + u64::from(shown)
        ));
        data = Value::String(output);
    }
    let mut result = json!({"summary":summary,"rows":rows,"choices":choices,"ext":"csv"});
    if !data.is_null() {
        result["data"] = data;
    }
    Ok(result.to_string())
}
