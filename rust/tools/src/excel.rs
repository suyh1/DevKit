use crate::csv_row;
use calamine::{DataRef, Reader, SheetVisible, Xlsx};
use serde_json::json;
use std::{collections::HashMap, io::Cursor, rc::Rc};
use wasm_bindgen::prelude::*;

fn address((row, mut col): (u32, u32)) -> String {
    let mut letters = Vec::new();
    loop {
        letters.push(b'A' + (col % 26) as u8);
        if col < 26 {
            break;
        }
        col = col / 26 - 1;
    }
    letters.reverse();
    format!("{}{}", String::from_utf8(letters).unwrap(), row + 1)
}

fn value(cell: &DataRef<'_>) -> String {
    match cell {
        DataRef::Empty => String::new(),
        DataRef::String(s) | DataRef::DateTimeIso(s) | DataRef::DurationIso(s) => s.clone(),
        DataRef::SharedString(s) => (*s).to_owned(),
        DataRef::Float(n) => n.to_string(),
        DataRef::Int(n) => n.to_string(),
        DataRef::Bool(b) => b.to_string(),
        DataRef::Error(e) => e.to_string(),
        DataRef::DateTime(d) => d
            .as_datetime()
            .map(|t| t.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
            .unwrap_or_else(|| d.as_f64().to_string()),
    }
}

fn extend(size: &mut (u32, u32), pos: (u32, u32)) -> Result<(), JsError> {
    size.0 = size.0.max(pos.0.saturating_add(1));
    size.1 = size.1.max(pos.1.saturating_add(1));
    if u64::from(size.0) * u64::from(size.1) > 1_000_000 {
        return Err(JsError::new("工作表超过 1,000,000 个单元格"));
    }
    Ok(())
}

#[wasm_bindgen]
pub fn excel_report(bytes: &[u8], sheet: &str) -> Result<String, JsError> {
    let mut book = Xlsx::new(Cursor::new(bytes))?;
    let choices = book.sheet_names();
    let name = choices
        .iter()
        .find(|s| s.eq_ignore_ascii_case(sheet))
        .or_else(|| choices.first())
        .ok_or_else(|| JsError::new("工作簿中没有工作表"))?;
    let states = book
        .sheets_metadata()
        .iter()
        .map(|s| {
            let state = match s.visible {
                SheetVisible::Hidden => "hidden",
                SheetVisible::VeryHidden => "veryHidden",
                SheetVisible::Visible => "visible",
            };
            format!("{} ({state})", s.name)
        })
        .collect::<Vec<_>>()
        .join("、");
    let merges = book.merge_cells_by_sheet_name(name)?;
    let mut size = (0, 0);
    let mut cells = HashMap::new();
    let mut formulas = "单元格,公式,缓存结果".to_string();
    let mut stream = book.worksheet_cells_reader(name)?;
    while let Some(cell) = stream.next_cell_with_formula()? {
        extend(&mut size, cell.pos)?;
        let text = value(&cell.value);
        if let Some(formula) = cell.formula.filter(|s| !s.is_empty()) {
            formulas.push_str("\r\n");
            csv_row(&mut formulas, &[address(cell.pos), formula, text.clone()]);
        }
        if !text.is_empty() {
            cells.insert(cell.pos, Rc::<str>::from(text));
        }
    }
    let mut merge_names = Vec::new();
    let mut merged_cells = 0u64;
    for m in merges {
        extend(&mut size, m.end)?;
        let master = cells.get(&m.start).cloned().unwrap_or_default();
        merge_names.push(format!("{}:{}", address(m.start), address(m.end)));
        merged_cells += u64::from(m.end.0 - m.start.0 + 1) * u64::from(m.end.1 - m.start.1 + 1);
        if merged_cells > 1_000_000 {
            return Err(JsError::new("合并区域超过工作表限制"));
        }
        if !master.is_empty() {
            for row in m.start.0..=m.end.0 {
                for col in m.start.1..=m.end.1 {
                    cells.insert((row, col), master.clone());
                }
            }
        }
    }
    let mut data = String::new();
    for row in 0..size.0 {
        if row > 0 {
            data.push_str("\r\n");
        }
        let line = (0..size.1)
            .map(|col| cells.get(&(row, col)).map(AsRef::as_ref).unwrap_or(""))
            .collect::<Vec<_>>();
        csv_row(&mut data, &line);
    }
    let merged = if merge_names.is_empty() {
        "无".into()
    } else {
        merge_names.join(", ")
    };
    Ok(json!({"summary":format!("{states}\n合并区域：{merged}"),"choices":choices,"rows":formulas,"data":data,"ext":"csv"}).to_string())
}
