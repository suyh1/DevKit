//! Pure-Rust line diff (LCS) and safe bounded Regex engine (zero extra deps).
#![forbid(unsafe_code)]

use std::fmt::Write as _;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DiffOp<'a> {
    Equal(&'a str),
    Delete(&'a str),
    Insert(&'a str),
}

/// Computes an exact line-level diff between `left` and `right` (bounded O(N*M) LCS with fast common prefix/suffix trim).
pub fn diff_lines<'a>(left: &'a str, right: &'a str) -> Vec<DiffOp<'a>> {
    let a: Vec<&str> = left.lines().collect();
    let b: Vec<&str> = right.lines().collect();
    let mut prefix = 0;
    while prefix < a.len() && prefix < b.len() && a[prefix] == b[prefix] {
        prefix += 1;
    }
    let mut suffix = 0;
    while suffix < (a.len() - prefix)
        && suffix < (b.len() - prefix)
        && a[a.len() - 1 - suffix] == b[b.len() - 1 - suffix]
    {
        suffix += 1;
    }
    let mut ops = Vec::with_capacity(a.len() + b.len());
    for &line in &a[..prefix] {
        ops.push(DiffOp::Equal(line));
    }
    let mid_a = &a[prefix..a.len() - suffix];
    let mid_b = &b[prefix..b.len() - suffix];

    if mid_a.len() * mid_b.len() <= 250_000 {
        let m = mid_a.len();
        let n = mid_b.len();
        let mut dp = vec![0u32; (m + 1) * (n + 1)];
        let idx = |i: usize, j: usize| i * (n + 1) + j;
        for i in (0..m).rev() {
            for j in (0..n).rev() {
                dp[idx(i, j)] = if mid_a[i] == mid_b[j] {
                    dp[idx(i + 1, j + 1)] + 1
                } else {
                    dp[idx(i + 1, j)].max(dp[idx(i, j + 1)])
                };
            }
        }
        let (mut i, mut j) = (0, 0);
        while i < m && j < n {
            if mid_a[i] == mid_b[j] {
                ops.push(DiffOp::Equal(mid_a[i]));
                i += 1;
                j += 1;
            } else if dp[idx(i + 1, j)] >= dp[idx(i, j + 1)] {
                ops.push(DiffOp::Delete(mid_a[i]));
                i += 1;
            } else {
                ops.push(DiffOp::Insert(mid_b[j]));
                j += 1;
            }
        }
        while i < m {
            ops.push(DiffOp::Delete(mid_a[i]));
            i += 1;
        }
        while j < n {
            ops.push(DiffOp::Insert(mid_b[j]));
            j += 1;
        }
    } else {
        for &line in mid_a {
            ops.push(DiffOp::Delete(line));
        }
        for &line in mid_b {
            ops.push(DiffOp::Insert(line));
        }
    }
    for &line in &a[a.len() - suffix..] {
        ops.push(DiffOp::Equal(line));
    }
    ops
}

/// Formats unified diff output (also supports JSON normalization mode).
pub fn unified_diff(left: &str, right: &str, json_mode: bool) -> Result<String, String> {
    let (a, b) = if json_mode {
        (
            crate::transform_json(left, "format")?,
            crate::transform_json(right, "format")?,
        )
    } else {
        (left.to_owned(), right.to_owned())
    };
    let ops = diff_lines(&a, &b);
    let mut added = 0usize;
    let mut deleted = 0usize;
    let mut out = String::from("--- 原始文本\n+++ 修改后文本\n");
    for op in &ops {
        match op {
            DiffOp::Equal(l) => {
                let _ = writeln!(out, " {l}");
            }
            DiffOp::Delete(l) => {
                deleted += 1;
                let _ = writeln!(out, "-{l}");
            }
            DiffOp::Insert(l) => {
                added += 1;
                let _ = writeln!(out, "+{l}");
            }
        }
    }
    if added == 0 && deleted == 0 {
        return Ok("两份内容完全一致（0 处差异）。".into());
    }
    Ok(format!("@@ 新增 +{added} 行 · 删除 -{deleted} 行 @@\n{out}"))
}

// ---------- Safe Bounded Regex Engine ----------

#[derive(Clone, Debug)]
enum Atom {
    Any,
    Lit(char),
    Digit(bool),
    Word(bool),
    Space(bool),
    Class { negated: bool, ranges: Vec<(char, char)> },
    Group { index: usize, alts: Vec<Vec<Node>> },
    StartAnchor,
    EndAnchor,
}

#[derive(Clone, Debug)]
struct Node {
    atom: Atom,
    min: usize,
    max: Option<usize>,
    lazy: bool,
}

struct Parser<'a> {
    chars: Vec<char>,
    pos: usize,
    groups: usize,
    _marker: std::marker::PhantomData<&'a ()>,
}

impl<'a> Parser<'a> {
    fn parse(pattern: &'a str) -> Result<(Vec<Vec<Node>>, usize), String> {
        let mut p = Self {
            chars: pattern.chars().collect(),
            pos: 0,
            groups: 0,
            _marker: std::marker::PhantomData,
        };
        let alts = p.parse_alts(false)?;
        Ok((alts, p.groups))
    }

    fn peek(&self) -> Option<char> {
        self.chars.get(self.pos).copied()
    }

    fn next(&mut self) -> Option<char> {
        let c = self.peek()?;
        self.pos += 1;
        Some(c)
    }

    fn parse_alts(&mut self, in_group: bool) -> Result<Vec<Vec<Node>>, String> {
        let mut alts = vec![self.parse_seq(in_group)?];
        while self.peek() == Some('|') {
            self.pos += 1;
            alts.push(self.parse_seq(in_group)?);
        }
        Ok(alts)
    }

    fn parse_seq(&mut self, in_group: bool) -> Result<Vec<Node>, String> {
        let mut seq = Vec::new();
        while let Some(c) = self.peek() {
            if c == '|' {
                break;
            }
            if c == ')' {
                if in_group {
                    break;
                }
                return Err("正则表达式包含未匹配的 ')'。".into());
            }
            let atom = match c {
                '^' => {
                    self.pos += 1;
                    Atom::StartAnchor
                }
                '$' => {
                    self.pos += 1;
                    Atom::EndAnchor
                }
                '.' => {
                    self.pos += 1;
                    Atom::Any
                }
                '\\' => {
                    self.pos += 1;
                    match self.next() {
                        Some('d') => Atom::Digit(false),
                        Some('D') => Atom::Digit(true),
                        Some('w') => Atom::Word(false),
                        Some('W') => Atom::Word(true),
                        Some('s') => Atom::Space(false),
                        Some('S') => Atom::Space(true),
                        Some('n') => Atom::Lit('\n'),
                        Some('r') => Atom::Lit('\r'),
                        Some('t') => Atom::Lit('\t'),
                        Some(esc) => Atom::Lit(esc),
                        None => return Err("正则表达式以孤立的反斜杠结尾。".into()),
                    }
                }
                '[' => self.parse_class()?,
                '(' => {
                    self.pos += 1;
                    let non_cap = self.chars.get(self.pos..self.pos + 2) == Some(&['?', ':']);
                    let index = if non_cap {
                        self.pos += 2;
                        0
                    } else {
                        self.groups += 1;
                        self.groups
                    };
                    let alts = self.parse_alts(true)?;
                    if self.next() != Some(')') {
                        return Err("正则表达式括号未闭合。".into());
                    }
                    Atom::Group { index, alts }
                }
                '*' | '+' | '?' => {
                    return Err(format!("量词 '{c}' 缺少前导元素。"));
                }
                _ => {
                    self.pos += 1;
                    Atom::Lit(c)
                }
            };
            let (min, max, lazy) = self.parse_quantifier()?;
            seq.push(Node { atom, min, max, lazy });
        }
        Ok(seq)
    }

    fn parse_class(&mut self) -> Result<Atom, String> {
        self.pos += 1; // '['
        let negated = if self.peek() == Some('^') {
            self.pos += 1;
            true
        } else {
            false
        };
        let mut ranges = Vec::new();
        while let Some(c) = self.next() {
            if c == ']' && !ranges.is_empty() {
                return Ok(Atom::Class { negated, ranges });
            }
            let mut push_single = |ch: char| {
                ranges.push((ch, ch));
            };
            if c == '\\' {
                match self.next() {
                    Some('d') => ranges.push(('0', '9')),
                    Some('w') => {
                        ranges.push(('0', '9'));
                        ranges.push(('A', 'Z'));
                        ranges.push(('a', 'z'));
                        ranges.push(('_', '_'));
                    }
                    Some('s') => {
                        for sp in [' ', '\t', '\n', '\r'] {
                            ranges.push((sp, sp));
                        }
                    }
                    Some(esc) => push_single(esc),
                    None => return Err("字符类未闭合。".into()),
                }
                continue;
            }
            if self.peek() == Some('-') && self.chars.get(self.pos + 1).is_some_and(|&n| n != ']') {
                self.pos += 1;
                if let Some(end) = self.next() {
                    ranges.push((c, end));
                    continue;
                }
            }
            push_single(c);
        }
        Err("正则表达式字符类 '[' 未闭合。".into())
    }

    fn parse_quantifier(&mut self) -> Result<(usize, Option<usize>, bool), String> {
        let (min, max) = match self.peek() {
            Some('*') => {
                self.pos += 1;
                (0, None)
            }
            Some('+') => {
                self.pos += 1;
                (1, None)
            }
            Some('?') => {
                self.pos += 1;
                (0, Some(1))
            }
            Some('{') => {
                let save = self.pos;
                self.pos += 1;
                let mut a = String::new();
                while let Some(c) = self.peek().filter(|c| c.is_ascii_digit()) {
                    a.push(c);
                    self.pos += 1;
                }
                let min_v = a.parse::<usize>().ok();
                let res = match (min_v, self.peek()) {
                    (Some(n), Some('}')) => {
                        self.pos += 1;
                        Some((n, Some(n)))
                    }
                    (Some(n), Some(',')) => {
                        self.pos += 1;
                        let mut b = String::new();
                        while let Some(c) = self.peek().filter(|c| c.is_ascii_digit()) {
                            b.push(c);
                            self.pos += 1;
                        }
                        if self.peek() == Some('}') {
                            self.pos += 1;
                            if b.is_empty() {
                                Some((n, None))
                            } else {
                                b.parse::<usize>().ok().map(|m| (n, Some(m)))
                            }
                        } else {
                            None
                        }
                    }
                    _ => None,
                };
                if let Some((mn, mx)) = res {
                    (mn, mx)
                } else {
                    self.pos = save;
                    (1, Some(1))
                }
            }
            _ => return Ok((1, Some(1), false)),
        };
        let lazy = if self.peek() == Some('?') {
            self.pos += 1;
            true
        } else {
            false
        };
        Ok((min, max, lazy))
    }
}

#[derive(Clone, Debug)]
pub struct RegexMatch {
    pub start: usize,
    pub end: usize,
    pub text: String,
    pub groups: Vec<Option<String>>,
}

struct Matcher<'a> {
    chars: &'a [char],
    ignore_case: bool,
    multiline: bool,
    steps: usize,
}

impl<'a> Matcher<'a> {
    const STEP_LIMIT: usize = 200_000;

    fn match_char(&self, atom: &Atom, c: char) -> bool {
        match atom {
            Atom::Any => c != '\n',
            Atom::Lit(t) => {
                if self.ignore_case {
                    c.to_ascii_lowercase() == t.to_ascii_lowercase()
                } else {
                    c == *t
                }
            }
            Atom::Digit(neg) => c.is_ascii_digit() ^ neg,
            Atom::Word(neg) => (c.is_ascii_alphanumeric() || c == '_') ^ neg,
            Atom::Space(neg) => c.is_whitespace() ^ neg,
            Atom::Class { negated, ranges } => {
                let hit = ranges.iter().any(|&(lo, hi)| {
                    if self.ignore_case {
                        let cl = c.to_ascii_lowercase();
                        cl >= lo.to_ascii_lowercase() && cl <= hi.to_ascii_lowercase()
                    } else {
                        c >= lo && c <= hi
                    }
                });
                hit ^ negated
            }
            _ => false,
        }
    }

    fn run_alts(
        &mut self,
        alts: &[Vec<Node>],
        pos: usize,
        caps: &mut Vec<Option<(usize, usize)>>,
    ) -> Result<Option<usize>, String> {
        for seq in alts {
            let mut try_caps = caps.clone();
            if let Some(end) = self.run_seq(seq, 0, pos, &mut try_caps)? {
                *caps = try_caps;
                return Ok(Some(end));
            }
        }
        Ok(None)
    }

    fn run_seq(
        &mut self,
        seq: &[Node],
        idx: usize,
        pos: usize,
        caps: &mut Vec<Option<(usize, usize)>>,
    ) -> Result<Option<usize>, String> {
        self.steps += 1;
        if self.steps > Self::STEP_LIMIT {
            return Err("正则匹配步数超过安全上限，请简化表达式后重试。".into());
        }
        if idx >= seq.len() {
            return Ok(Some(pos));
        }
        let node = &seq[idx];
        match &node.atom {
            Atom::StartAnchor => {
                let ok = pos == 0 || (self.multiline && self.chars.get(pos - 1) == Some(&'\n'));
                return if ok { self.run_seq(seq, idx + 1, pos, caps) } else { Ok(None) };
            }
            Atom::EndAnchor => {
                let ok = pos == self.chars.len()
                    || (self.multiline && self.chars.get(pos) == Some(&'\n'));
                return if ok { self.run_seq(seq, idx + 1, pos, caps) } else { Ok(None) };
            }
            Atom::Group { index, alts } => {
                return self.repeat_group(seq, idx, *index, alts, node, pos, 0, caps);
            }
            _ => {}
        }
        // Character-consuming atom with quantifier
        let mut ends = vec![pos];
        let max_reps = node.max.unwrap_or(self.chars.len() - pos);
        let mut cur = pos;
        for _ in 0..max_reps {
            if let Some(&ch) = self.chars.get(cur) {
                if self.match_char(&node.atom, ch) {
                    cur += 1;
                    ends.push(cur);
                } else {
                    break;
                }
            } else {
                break;
            }
        }
        if ends.len() - 1 < node.min {
            return Ok(None);
        }
        let valid = &ends[node.min..];
        let iter: Vec<usize> = if node.lazy {
            valid.to_vec()
        } else {
            valid.iter().copied().rev().collect()
        };
        for next_pos in iter {
            let mut try_caps = caps.clone();
            if let Some(end) = self.run_seq(seq, idx + 1, next_pos, &mut try_caps)? {
                *caps = try_caps;
                return Ok(Some(end));
            }
        }
        Ok(None)
    }

    #[allow(clippy::too_many_arguments)]
    fn repeat_group(
        &mut self,
        seq: &[Node],
        idx: usize,
        group_idx: usize,
        alts: &[Vec<Node>],
        node: &Node,
        pos: usize,
        count: usize,
        caps: &mut Vec<Option<(usize, usize)>>,
    ) -> Result<Option<usize>, String> {
        let can_stop = count >= node.min;
        let can_more = node.max.is_none_or(|m| count < m);
        if node.lazy && can_stop {
            let mut try_caps = caps.clone();
            if let Some(end) = self.run_seq(seq, idx + 1, pos, &mut try_caps)? {
                *caps = try_caps;
                return Ok(Some(end));
            }
        }
        if can_more {
            let mut try_caps = caps.clone();
            if let Some(next_pos) = self.run_alts(alts, pos, &mut try_caps)? {
                if group_idx > 0 && group_idx < try_caps.len() {
                    try_caps[group_idx] = Some((pos, next_pos));
                }
                if next_pos > pos || count < node.min {
                    if let Some(end) =
                        self.repeat_group(seq, idx, group_idx, alts, node, next_pos, count + 1, &mut try_caps)?
                    {
                        *caps = try_caps;
                        return Ok(Some(end));
                    }
                }
            }
        }
        if !node.lazy && can_stop {
            let mut try_caps = caps.clone();
            if let Some(end) = self.run_seq(seq, idx + 1, pos, &mut try_caps)? {
                *caps = try_caps;
                return Ok(Some(end));
            }
        }
        Ok(None)
    }
}

pub fn run_regex(pattern: &str, flags: &str, text: &str) -> Result<Vec<RegexMatch>, String> {
    if pattern.is_empty() {
        return Err("请输入正则表达式。".into());
    }
    let (alts, group_count) = Parser::parse(pattern)?;
    let chars: Vec<char> = text.chars().collect();
    let global = flags.contains('g');
    let ignore_case = flags.contains('i');
    let multiline = flags.contains('m');
    let mut matcher = Matcher {
        chars: &chars,
        ignore_case,
        multiline,
        steps: 0,
    };
    let mut matches = Vec::new();
    let mut pos = 0;
    while pos <= chars.len() {
        let mut caps = vec![None; group_count + 1];
        if let Some(end) = matcher.run_alts(&alts, pos, &mut caps)? {
            let matched_text: String = chars[pos..end].iter().collect();
            let groups = caps[1..]
                .iter()
                .map(|opt| opt.map(|(s, e)| chars[s..e].iter().collect()))
                .collect();
            matches.push(RegexMatch {
                start: pos,
                end,
                text: matched_text,
                groups,
            });
            if !global {
                break;
            }
            pos = if end > pos { end } else { pos + 1 };
        } else {
            pos += 1;
        }
    }
    Ok(matches)
}

pub fn replace_regex(
    pattern: &str,
    flags: &str,
    text: &str,
    replacement: &str,
) -> Result<(String, usize), String> {
    let matches = run_regex(pattern, flags, text)?;
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut last = 0;
    for m in &matches {
        out.extend(&chars[last..m.start]);
        let mut rep_chars = replacement.chars().peekable();
        while let Some(c) = rep_chars.next() {
            if c == '$' {
                match rep_chars.peek().copied() {
                    Some('$') => {
                        rep_chars.next();
                        out.push('$');
                    }
                    Some('&') | Some('0') => {
                        rep_chars.next();
                        out.push_str(&m.text);
                    }
                    Some(d) if d.is_ascii_digit() => {
                        rep_chars.next();
                        let idx = (d as u8 - b'1') as usize;
                        if let Some(Some(g)) = m.groups.get(idx) {
                            out.push_str(g);
                        }
                    }
                    _ => out.push('$'),
                }
            } else {
                out.push(c);
            }
        }
        last = m.end;
    }
    out.extend(&chars[last..]);
    Ok((out, matches.len()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diff_and_regex_work_accurately() {
        let d = unified_diff("a\nb\nc", "a\nx\nc\nd", false).unwrap();
        assert!(d.contains("-b") && d.contains("+x") && d.contains("+d"));
        let matches = run_regex(r"([\w.+-]+)@([\w.-]+\.[a-zA-Z]{2,})", "g", "联系 hello@example.com 或 dev@toolkit.dev").unwrap();
        assert_eq!(matches.len(), 2);
        assert_eq!(matches[0].text, "hello@example.com");
        assert_eq!(matches[0].groups[0].as_deref(), Some("hello"));
        let (replaced, count) = replace_regex(r"(\w+)@(\w+)", "g", "a@b c@d", "$2:$1").unwrap();
        assert_eq!(count, 2);
        assert_eq!(replaced, "b:a d:c");
    }
}
