import { csv, type Opt } from './tabular';

// ── T02. DDL 变更风险与锁表评估 ──────────────────────────────────────────────

type Dialect = 'mysql' | 'postgresql' | 'oracle' | 'dm8' | 'kingbase' | 'sqlite';

function splitStatements(sql: string, separator = ';'): string[] {
  const out: string[] = [];
  let cur = '';
  let quote = '';
  let depth = 0;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      cur += ch;
      if (ch === quote && sql[i + 1] === quote) cur += sql[++i];
      else if (ch === quote && sql[i - 1] !== '\\') quote = '';
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      if (end < 0) break;
      i = end;
      cur += ' ';
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      if (end < 0) break;
      i = end + 1; cur += ' '; continue;
    }
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === separator && !depth) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function parseOldColumns(ddl: string): Map<string, Map<string, string>> {
  const tables = new Map<string, Map<string, string>>();
  const re = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"[]?([\w.]+)[`"\]]?\s*\(([\s\S]*?)\)\s*(?:ENGINE|;|$)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(ddl))) {
    const tbl = m[1].toLowerCase().split('.').at(-1)!;
    const cols = new Map<string, string>();
    for (const line of m[2].split(/,\s*\n/)) {
      const clean = line.trim();
      if (!clean || /^(?:PRIMARY|UNIQUE|KEY|INDEX|CONSTRAINT|FOREIGN|CHECK)\b/i.test(clean)) continue;
      const cm = /^[`"[]?(\w+)[`"\]]?\s+([A-Za-z0-9_(),\s]+)/.exec(clean);
      if (cm) cols.set(cm[1].toLowerCase(), cm[2].trim());
    }
    tables.set(tbl, cols);
  }
  return tables;
}

export function ddlImpact(input: string, o: Opt): string {
  if (!input.trim()) throw Error('请输入待评估的 DDL 变更 SQL（如 ALTER TABLE / CREATE INDEX）');
  const dialect = (o.dialect || 'mysql') as Dialect;
  const oldTables = o.target?.trim() ? parseOldColumns(o.target) : new Map<string, Map<string, string>>();
  const stmts = splitStatements(input);
  if (!stmts.length) throw Error('未解析到有效 SQL 语句');

  const rows: unknown[][] = [['序号', '目标对象', '变更动作', '风险等级', '锁表 / 兼容评估', '建议与回滚草案']];
  const rollbacks: string[] = [];

  const alterHeader = /^(ALTER\s+TABLE\s+[\x60"[]?[\w.]+[\x60"\]]?)\s+([\s\S]+)$/i;
  const clauses = stmts.flatMap((stmt, idx) => {
    const command = alterHeader.exec(stmt);
    return command ? splitStatements(command[2], ',').map(clause => ({ idx, stmt: command[1] + ' ' + clause })) : [{ idx, stmt }];
  });
  clauses.forEach(({ stmt, idx }) => {
    const oneLine = stmt.replace(/\s+/g, ' ').trim();
    const dropTbl = /^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?[`"[]?([\w.]+)[`"\]]?/i.exec(oneLine);
    if (dropTbl) {
      rows.push([idx + 1, dropTbl[1], 'DROP TABLE', '高危（不可逆）', '立即删除整表结构与全部数据，持有最高级排他元数据锁。', '建议先 RENAME 备份观察 7 天；回滚需从备份或旧 DDL 恢复。']);
      rollbacks.push(`-- [需人工恢复数据] 请使用旧表 DDL 重建 ${dropTbl[1]}`);
      return;
    }
    const truncTbl = /^TRUNCATE\s+(?:TABLE\s+)?[`"[]?([\w.]+)[`"\]]?/i.exec(oneLine);
    if (truncTbl) {
      rows.push([idx + 1, truncTbl[1], 'TRUNCATE', '高危（不可逆）', '不可通过事务安全回滚（MySQL/Oracle/DM8 隐式提交），会清空全表并阻塞并发访问。', '生产环境禁用；如需清理请分批 DELETE 并做好冷备。']);
      rollbacks.push(`-- [不可逆] TRUNCATE ${truncTbl[1]} 无法自动生成回滚 SQL`);
      return;
    }
    const idxStmt = /^CREATE\s+(UNIQUE\s+)?INDEX\s+(CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?[`"[]?([\w.]+)[`"\]]?\s+ON\s+[`"[]?([\w.]+)[`"\]]?/i.exec(oneLine);
    if (idxStmt) {
      const concurrent = Boolean(idxStmt[2]);
      const idxName = idxStmt[3];
      const tbl = idxStmt[4];
      const risk = dialect === 'postgresql' || dialect === 'kingbase'
        ? (concurrent ? '低' : '高危（写锁）')
        : dialect === 'mysql' ? '中（In-Place）' : '中';
      const detail = (dialect === 'postgresql' || dialect === 'kingbase') && !concurrent
        ? '未使用 CONCURRENTLY，建索引期间会加 SHARE 锁阻塞整表写入。'
        : dialect === 'mysql'
          ? 'MySQL InnoDB 支持 ALGORITHM=INPLACE, LOCK=NONE 在线建索引，但大表仍会消耗大量 IO。'
          : '建议在业务低峰期执行并关注临时表空间。';
      rows.push([idx + 1, `${tbl}.${idxName}`, 'CREATE INDEX', risk, detail, `回滚：DROP INDEX ${idxName}${dialect === 'mysql' ? ` ON ${tbl}` : ''};`]);
      rollbacks.push(`DROP INDEX ${idxName}${dialect === 'mysql' ? ` ON ${tbl}` : ''};`);
      return;
    }
    const alter = /^ALTER\s+TABLE\s+[`"[]?([\w.]+)[`"\]]?\s+([\s\S]+)$/i.exec(oneLine);
    if (alter) {
      const tbl = alter[1];
      const body = alter[2];
      const oldCols = oldTables.get(tbl.toLowerCase().split('.').at(-1)!);

      const addCol = /^ADD\s+(?!(?:INDEX|KEY|CONSTRAINT|UNIQUE|PRIMARY|FOREIGN|CHECK|FULLTEXT|SPATIAL)\b)(?:COLUMN\s+)?[`"[]?(\w+)[`"\]]?\s+(.+)$/i.exec(body);
      if (addCol) {
        const col = addCol[1];
        const def = addCol[2];
        const notNull = /\bNOT\s+NULL\b/i.test(def);
        const hasDefault = /\bDEFAULT\b/i.test(def);
        const hasAfter = /\b(?:AFTER|FIRST)\b/i.test(def);
        const risk = notNull && !hasDefault ? '高危（执行失败/锁表）' : hasAfter && dialect === 'mysql' ? '中（重建表）' : '低';
        const reason = notNull && !hasDefault
          ? '对存量非空表新增 NOT NULL 且无 DEFAULT 的列会直接报错或触发全表重写。'
          : hasAfter && dialect === 'mysql'
            ? '指定 AFTER/FIRST 调整列顺序无法走 MySQL 8.0 INSTANT，会退化为 INPLACE 重建表。'
            : dialect === 'dm8' || dialect === 'oracle'
              ? '达梦/Oracle 新增带常量默认值的列通常仅更新元数据，但仍需检查表级排他锁等待。'
              : '带默认值的末尾新增列在 MySQL 8.0 / PG 11+ 通常为瞬时元数据变更。';
        rows.push([idx + 1, `${tbl}.${col}`, 'ADD COLUMN', risk, reason, `回滚：ALTER TABLE ${tbl} DROP COLUMN ${col};`]);
        rollbacks.push(`ALTER TABLE ${tbl} DROP COLUMN ${col};`);
        return;
      }

      const dropCol = /^DROP\s+(?!(?:INDEX|KEY|CONSTRAINT|PRIMARY|FOREIGN|CHECK)\b)(?:COLUMN\s+)?[`"[]?(\w+)[`"\]]?/i.exec(body);
      if (dropCol) {
        const col = dropCol[1];
        const oldDef = oldCols?.get(col.toLowerCase());
        rows.push([idx + 1, `${tbl}.${col}`, 'DROP COLUMN', '高危（数据丢失）', '删除列会破坏仍在运行的旧版本应用代码，并永久丢失该列数据。', `先下线代码读写再删列；结构回滚：ALTER TABLE ${tbl} ADD COLUMN ${col} ${oldDef || '/* 请补全原类型 */'};`]);
        rollbacks.push(`ALTER TABLE ${tbl} ADD COLUMN ${col} ${oldDef || '/* 请补全原类型 */'};`);
        return;
      }

      const modCol = /^(?:MODIFY|ALTER)\s+(?:COLUMN\s+)?[`"[]?(\w+)[`"\]]?\s+(?:TYPE\s+)?(.+)$/i.exec(body);
      if (modCol) {
        const col = modCol[1];
        const newDef = modCol[2];
        const oldDef = oldCols?.get(col.toLowerCase());
        const shrinking = oldDef && /VARCHAR2?\((\d+)\)/i.test(oldDef) && /VARCHAR2?\((\d+)\)/i.test(newDef)
          && Number(/VARCHAR2?\((\d+)\)/i.exec(newDef)![1]) < Number(/VARCHAR2?\((\d+)\)/i.exec(oldDef)![1]);
        const risk = shrinking ? '高危（数据截断+锁表）' : '高危（全表重写锁表）';
        const detail = shrinking
          ? `字段长度从 ${oldDef} 缩窄为 ${newDef}，可能截断存量数据并触发全表 COPY 锁。`
          : dialect === 'mysql'
            ? 'MySQL 变更字段类型/字符集或跨 255 字节边界扩 VARCHAR 会触发 ALGORITHM=COPY 全表锁，建议使用 pt-osc / gh-ost。'
            : dialect === 'postgresql' || dialect === 'kingbase'
              ? 'PG/金仓更改列类型会加 ACCESS EXCLUSIVE 锁并重写整表与索引。'
              : '达梦/Oracle 修改已有数据的列类型往往要求列为空或需新建过渡列双写迁移。';
        rows.push([idx + 1, `${tbl}.${col}`, 'MODIFY COLUMN', risk, detail, `回滚：ALTER TABLE ${tbl} MODIFY COLUMN ${col} ${oldDef || '/* 请填入旧列定义 */'};`]);
        rollbacks.push(`ALTER TABLE ${tbl} ${dialect === 'postgresql' || dialect === 'kingbase' ? `ALTER COLUMN ${col} TYPE ${oldDef || '/* 旧类型 */'}` : `MODIFY COLUMN ${col} ${oldDef || '/* 旧定义 */'}`};`);
        return;
      }

      const addIdx = /^ADD\s+(?:(?:UNIQUE|FULLTEXT|SPATIAL)\s+)?(?:INDEX|KEY)\s+[`"[]?(\w+)[`"\]]?/i.exec(body);
      if (addIdx) {
        rows.push([idx + 1, `${tbl}.${addIdx[1]}`, 'ADD INDEX', '中（在线建索引）', '大表建索引会引起主从延迟与磁盘 IO 抖动，建议显式附加 ALGORITHM=INPLACE, LOCK=NONE。', `回滚：ALTER TABLE ${tbl} DROP INDEX ${addIdx[1]};`]);
        rollbacks.push(`ALTER TABLE ${tbl} DROP INDEX ${addIdx[1]};`);
        return;
      }

      if (/^ADD\s+(?:CONSTRAINT|PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY|CHECK)\b/i.test(body)) {
        rows.push([idx + 1, tbl, 'ADD CONSTRAINT', '中至高', '添加约束可能扫描存量数据并持有表锁。请先在验证库检查数据和并发影响。', '请根据约束类型核对回滚语句。']);
        rollbacks.push(`-- 人工核对约束回滚：${oneLine}`);
        return;
      }
      rows.push([idx + 1, tbl, 'ALTER TABLE', '中', `检测到表结构变更（${dialect.toUpperCase()}），请在影子库实测锁等待时间。`, `-- 请人工核对回滚：${oneLine.slice(0, 80)}`]);
      return;
    }

    rows.push([idx + 1, '-', '其他语句', '低', oneLine.slice(0, 90), '非高危 DDL 或需结合上下文人工确认']);
  });

  if (o.outputMode === 'rollback') {
    return `-- 自动生成的回滚 SQL 草案（目标方言：${dialect.toUpperCase()}，请人工复核后执行）\n` + rollbacks.reverse().join('\n');
  }
  return csv(rows);
}

// ── T03. SQL/JSON 可逆保形脱敏（Structural Repro Anonymizer） ──────────────────

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function reproAnonymize(input: string, o: Opt): string {
  if (!input.trim()) throw Error('请输入待脱敏或待还原的内容');
  const mode = o.mode || 'anonymize';
  const ns = o.namespace || 'devkit-repro';

  if (mode === 'restore') {
    const dictText = (o.target || '').trim();
    if (!dictText) throw Error('还原模式请在右侧提供脱敏时生成的映射字典 JSON');
    let parsed: Record<string, string>;
    try {
      const obj = JSON.parse(dictText);
      parsed = (obj.reverse || obj.map || obj) as Record<string, string>;
    } catch {
      throw Error('映射字典不是有效的 JSON');
    }
    const entries = Object.entries(parsed).sort((a, b) => b[0].length - a[0].length);
    const restore = (value: string) => {
      let out = value;
      for (const [alias, real] of entries) {
        if (!alias) continue;
        out = out.split(alias).join(real);
      }
      return out;
    };
    if (/^\s*[\[{]/.test(input)) {
      try {
        const decoded = JSON.parse(input, (_key, val) => typeof val === 'string'
          ? restore(val) : val);
        return JSON.stringify(decoded, null, 2);
      } catch { /* reports may contain non-JSON output */ }
    }
    return restore(input);

  }

  const forward = new Map<string, string>();
  const reverse: Record<string, string> = {};
  const counters: Record<string, number> = {};

  const mapToken = (kind: string, original: string, makeAlias: (index: number, seed: number) => string): string => {
    const key = `${kind}\0${original}`;
    const existing = forward.get(key);
    if (existing) return existing;
    const idx = (counters[kind] = (counters[kind] || 0) + 1);
    const seed = hashSeed(`${ns}:${kind}:${original}`);
    let alias = makeAlias(idx, seed);
    while (Object.hasOwn(reverse, alias)) alias += `_${idx}`;
    forward.set(key, alias);
    reverse[alias] = original;
    return alias;
  };

  let out = input;

  // Mask sensitive JSON fields before scanning the remaining text.
  if (/^\s*[\[{]/.test(out)) {
    try {
      const parsed = JSON.parse(out);
      const sensitiveKey = /(?:name|user|phone|mobile|tel|email|addr|address|company|org|corp|secret|token|password|key|account|card|order|merchant|customer|姓名|手机|地址|公司|商户|客户)/i;
      const walk = (node: unknown, parentKey = ''): unknown => {
        if (Array.isArray(node)) return node.map((item) => walk(item, parentKey));
        if (node && typeof node === 'object') {
          const next: Record<string, unknown> = Object.create(null);
          for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
            next[k] = walk(v, k);
          }
          return next;
        }
        if (typeof node === 'string' && node.trim() && sensitiveKey.test(parentKey)) {
          return mapToken('field', node, (i) => `${parentKey.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'val'}_${i}`);
        }
        return node;
      };
      out = JSON.stringify(walk(parsed), null, 2);
    } catch { /* not strict JSON, keep text replacements */ }
  }

  // 1. Emails (preserve domain structure)
  out = out.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, (m) =>
    mapToken('email', m, (i) => `user_${i}@corp-${((i - 1) % 5) + 1}.example`),
  );

  // 2. IPv4 (preserve private vs public range shape)
  out = out.replace(/\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g, (ip) => {
    if (ip === '127.0.0.1' || ip === '0.0.0.0') return ip;
    return mapToken('ip', ip, (i, s) => `198.51.${(s % 200) + 1}.${(i % 250) + 1}`);
  });

  // 3. Mainland China mobile numbers (preserve 11-digit format)
  out = out.replace(/(?<!\d)(1[3-9]\d{9})(?!\d)/g, (tel) =>
    mapToken('phone', tel, (i) => `1380000${String(1000 + i).slice(-4)}`),
  );

  // 4. ID cards (18 digits)
  out = out.replace(/(?<!\d)([1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx])(?!\d)/g, (id) =>
    mapToken('idcard', id, (i) => `11010119900101${String(1000 + i).slice(-4)}`),
  );

  // 5. SQL table identifiers after FROM / JOIN / INTO / UPDATE / TABLE
  const sqlKeywords = new Set(['select', 'where', 'set', 'values', 'inner', 'left', 'right', 'outer', 'on', 'as', 'and', 'or', 'null', 'dual', 'if', 'not', 'exists']);
  if (/\b(?:SELECT|INSERT|UPDATE|DELETE|CREATE\s+TABLE|ALTER\s+TABLE)\b/i.test(out)) {
    const tables = new Map<string, string>();
    const identifier = /'([^']|'')*'|--[^\r\n]*|\/\*[\s\S]*?\*\/|(\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\s+)([`"]?)([A-Za-z_][\w$]*)\3/gi;
    out = out.replace(identifier, (full, _literal, prefix, quote, name) => {
      if (!name || sqlKeywords.has(name.toLowerCase())) return full;
      const alias = mapToken('table', name, i => 'tbl_entity_' + i);
      tables.set(name, alias);
      return prefix + quote + alias + quote;
    });
    out = out.replace(/'(?:[^']|'')*'|--[^\r\n]*|\/\*[\s\S]*?\*\/|(?<![\w$])([`"]?)([A-Za-z_][\w$]*)\1(?=\s*\.)/g,
      (full, quote, name) => tables.has(name) ? quote + tables.get(name) + quote : full);

  }

  // 7. Custom extra terms (comma-separated in options.terms)
  const extraTerms = (o.terms || '').split(/[,，\n]/).map((s) => s.trim()).filter(Boolean);
  for (const term of extraTerms) {
    if (!out.includes(term)) continue;
    const alias = mapToken('custom', term, (i) => `ENTITY_${i}`);
    out = out.split(term).join(alias);
  }

  const dictJson = JSON.stringify({
    note: '仅保留在本机内存，勿随脱敏文本外发；还原时将本字典粘贴至右侧输入框并切换到还原模式。',
    count: Object.keys(reverse).length,
    reverse,
  }, null, 2);

  if (o.outputPart === 'dict') return dictJson;
  if (o.outputPart === 'text') return out;
  return `${out}\n\n/* === DEVKIT_REPRO_DICT (仅留本机，请勿外发) ===\n${dictJson}\n=== END_DICT === */`;
}

// ── T04. 状态机与权限策略验证（FSM & RBAC Verifier） ────────────────────────

type Transition = { from: string; to: string; event: string };

function parseFsm(input: string): { initial: string; finals: Set<string>; transitions: Transition[] } {
  const trimmed = input.trim();
  if (trimmed.startsWith('{')) {
    const obj = JSON.parse(trimmed);
    const initial = String(obj.initial || '');
    const finals = new Set<string>(Array.isArray(obj.finals) ? obj.finals.map(String) : []);
    const transitions: Transition[] = [];
    if (Array.isArray(obj.transitions)) {
      for (const t of obj.transitions) transitions.push({ from: String(t.from), to: String(t.to), event: String(t.event || '') });
    }
    return { initial, finals, transitions };
  }
  let initial = '';
  const finals = new Set<string>();
  const transitions: Transition[] = [];
  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const initM = /^(?:initial|start)\s*[:=]\s*(\S+)/i.exec(line);
    if (initM) { initial = initM[1]; continue; }
    const finM = /^(?:final|finals|end)\s*[:=]\s*(.+)$/i.exec(line);
    if (finM) { finM[1].split(/[,\s]+/).filter(Boolean).forEach((s) => finals.add(s)); continue; }
    const arrow = /^([^\s->]+)\s*->\s*([^\s:]+)(?:\s*:\s*(.+))?$/.exec(line);
    if (arrow) {
      transitions.push({ from: arrow[1], to: arrow[2], event: (arrow[3] || 'auto').trim() });
      if (!initial) initial = arrow[1];
    }
  }
  return { initial, finals, transitions };
}

function runFsmVerify(input: string, o: Opt): string {
  const { initial, finals, transitions } = parseFsm(input);
  if (!transitions.length) throw Error('未解析到状态转移规则（示例：draft -> pending: submit）');
  const states = new Set<string>();
  const adj = new Map<string, Transition[]>();
  const revAdj = new Map<string, string[]>();
  for (const t of transitions) {
    states.add(t.from); states.add(t.to);
    (adj.get(t.from) ?? adj.set(t.from, []).get(t.from)!).push(t);
    (revAdj.get(t.to) ?? revAdj.set(t.to, []).get(t.to)!).push(t.from);
  }
  if (initial) states.add(initial);
  for (const f of finals) states.add(f);

  // Forward BFS from initial
  const reachable = new Set<string>();
  if (initial) {
    const q = [initial];
    reachable.add(initial);
    while (q.length) {
      const u = q.shift()!;
      for (const e of adj.get(u) || []) {
        if (!reachable.has(e.to)) { reachable.add(e.to); q.push(e.to); }
      }
    }
  }

  // Backward BFS from finals
  const canFinish = new Set<string>(finals);
  const rq = [...finals];
  while (rq.length) {
    const u = rq.shift()!;
    for (const prev of revAdj.get(u) || []) {
      if (!canFinish.has(prev)) { canFinish.add(prev); rq.push(prev); }
    }
  }

  const findings: unknown[][] = [['检查类型', '涉及状态 / 事件', '级别', '详细说明']];
  // 1. Unreachable states
  for (const s of states) {
    if (initial && !reachable.has(s)) {
      findings.push(['不可达状态', s, '警告', `从初始态 ${initial} 无法到达 ${s}`]);
    }
  }
  // 2. Dead-end non-terminal states & inescapable loops
  for (const s of states) {
    if (finals.has(s)) continue;
    const outs = adj.get(s) || [];
    if (!outs.length) {
      findings.push(['死胡同状态', s, '高危', `非终态 ${s} 没有任何出边，流程进入后将永久卡死`]);
    } else if (finals.size > 0 && !canFinish.has(s)) {
      findings.push(['无终态死循环', s, '高危', `进入 ${s} 后存在环路，无法再到达任何终态 (${[...finals].join(', ')})`]);
    }
  }
  // 3. Non-deterministic (same state + same event -> different targets)
  const seen = new Map<string, Set<string>>();
  for (const t of transitions) {
    const k = `${t.from}::${t.event}`;
    const set = seen.get(k) ?? seen.set(k, new Set()).get(k)!;
    set.add(t.to);
  }
  for (const [k, targets] of seen) {
    if (targets.size > 1) {
      const [from, ev] = k.split('::');
      findings.push(['不确定性冲突', `${from} + ${ev}`, '高危', `同一状态下收到事件 ${ev} 对应多个目标态：${[...targets].join(' / ')}`]);
    }
  }
  // 4. Outgoing transitions from final states
  for (const f of finals) {
    if ((adj.get(f) || []).length > 0) {
      findings.push(['终态流出', f, '提示', `终态 ${f} 仍定义了出边转移，请确认是否允许从终态重新激活`]);
    }
  }

  if (findings.length === 1) {
    findings.push(['完整性通过', `${states.size} 个状态 / ${transitions.length} 条转移`, '正常', '所有状态可达、无死胡同、无不确定性冲突且均能流向终态']);
  }

  if (o.outputPart === 'mermaid') {
    const lines = ['stateDiagram-v2'];
    if (initial) lines.push(`  [*] --> ${initial}`);
    for (const t of transitions) lines.push(`  ${t.from} --> ${t.to}: ${t.event}`);
    for (const f of finals) lines.push(`  ${f} --> [*]`);
    return lines.join('\n');
  }
  return csv(findings);
}

type RbacRule = { effect: 'allow' | 'deny'; role: string; resource: string; action: string; id?: string };

function wildcardMatch(pattern: string, value: string): boolean {
  if (pattern === '*') return true;
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i').test(value);
}

function runRbacVerify(input: string, o: Opt): string {
  const parsed = JSON.parse(input);
  const roles: Record<string, string[]> = parsed.roles || {};
  const rules: RbacRule[] = Array.isArray(parsed.rules) ? parsed.rules : [];
  if (!rules.length) throw Error('请在 JSON 中提供 rules 数组（包含 effect / role / resource / action）');

  const rows: unknown[][] = [['检查项', '目标 / 规则', '级别', '判定与依据']];

  // Expand role inheritance + detect inheritance cycles
  const expandRole = (start: string): Set<string> => {
    const visited = new Set<string>([start]);
    const stack = [start];
    while (stack.length) {
      const r = stack.pop()!;
      for (const parent of roles[r] || []) {
        if (parent === start) rows.push(['角色继承环路', `${r} -> ${start}`, '高危', '检测到角色循环继承']);
        if (!visited.has(parent)) { visited.add(parent); stack.push(parent); }
      }
    }
    return visited;
  };
  for (const role of Object.keys(roles)) expandRole(role);

  // Detect wildcard privilege risks and allow/deny conflicts
  rules.forEach((rule, idx) => {
    if (rule.effect === 'allow' && rule.resource === '*' && rule.action === '*') {
      rows.push(['通配符全权风险', `规则 #${idx + 1} (${rule.role})`, '警告', `角色 ${rule.role} 拥有对所有资源全部动作的放行权限，请核对最小权限原则`]);
    }
    for (let j = idx + 1; j < rules.length; j++) {
      const other = rules[j];
      if (other.role === rule.role && other.resource === rule.resource && other.action === rule.action) {
        if (other.effect !== rule.effect) {
          rows.push(['Allow/Deny 冲突', `${rule.role} · ${rule.resource}:${rule.action}`, '高危', `规则 #${idx + 1} (${rule.effect}) 与 #${j + 1} (${other.effect}) 直接冲突，按显式拒绝优先将生效为 deny`]);
        } else {
          rows.push(['重复冗余规则', `${rule.role} · ${rule.resource}:${rule.action}`, '提示', `规则 #${j + 1} 与 #${idx + 1} 完全重复`]);
        }
      }
    }
  });

  // Simulate queries from options.target (format: "role | resource | action" per line)
  const queries = (o.target || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const q of queries) {
    const [role = '', resource = '', action = ''] = q.split(/[|,\t]/).map((s) => s.trim());
    if (!role || !resource || !action) continue;
    const effectiveRoles = expandRole(role);
    const matched = rules
      .map((r, i) => ({ ...r, idx: i + 1 }))
      .filter((r) => (r.role === '*' || effectiveRoles.has(r.role)) && wildcardMatch(r.resource, resource) && wildcardMatch(r.action, action));
    const hasDeny = matched.some((m) => m.effect === 'deny');
    const hasAllow = matched.some((m) => m.effect === 'allow');
    const decision = hasDeny ? '拒绝 (显式 Deny 优先)' : hasAllow ? '放行 (Allow)' : '拒绝 (默认关闭)';
    rows.push([
      '权限模拟',
      `${role} → ${resource} [${action}]`,
      hasDeny || !hasAllow ? '拦截' : '正常',
      `${decision} · 命中规则：${matched.length ? matched.map((m) => `#${m.idx}(${m.effect}:${m.role})`).join(', ') : '无'}`,
    ]);
  }

  return csv(rows);
}

export function stateRbacVerify(input: string, o: Opt): string {
  if (!input.trim()) throw Error('请输入状态机定义或 RBAC 策略 JSON');
  return (o.mode || 'fsm') === 'rbac' ? runRbacVerify(input, o) : runFsmVerify(input, o);
}

// ── T05. 多源日志调用链分析（Offline Trace Stitcher） ─────────────────────

type SpanEvent = {
  service: string;
  tsMs: number;
  tsRaw: string;
  traceId: string;
  spanId: string;
  parentId: string;
  op: string;
  durationMs: number;
  status: string;
  line: number;
};

function parseSpanLine(line: string, currentService: string, lineNo: number): SpanEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed);
      const tsRaw = String(obj.ts || obj.timestamp || obj.time || obj['@timestamp'] || '');
      const tsMs = Date.parse(tsRaw);
      if (!Number.isFinite(tsMs)) return null;
      const traceId = String(obj.traceId || obj.trace_id || obj.requestId || obj.req_id || obj.orderId || '');
      if (!traceId) return null;
      return {
        service: String(obj.service || obj.app || obj.host || currentService),
        tsMs,
        tsRaw,
        traceId,
        spanId: String(obj.spanId || obj.span_id || `s${lineNo}`),
        parentId: String(obj.parentId || obj.parent_id || ''),
        op: String(obj.op || obj.path || obj.uri || obj.msg || obj.message || '-'),
        durationMs: Number(obj.durationMs ?? obj.duration_ms ?? obj.rt ?? obj.latency ?? 0) || 0,
        status: String(obj.status || obj.level || 'OK'),
        line: lineNo,
      };
    } catch { /* fall through */ }
  }
  const iso = /(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)/.exec(trimmed);
  const trace = /\b(?:traceId|trace_id|trace|requestId|req_id|orderNo)[=:]\s*["']?([\w-]{4,64})["']?/i.exec(trimmed);
  if (!iso || !trace) return null;
  const tsMs = Date.parse(iso[1].replace(' ', 'T'));
  if (!Number.isFinite(tsMs)) return null;
  const svc = /\b(?:service|svc|app)[=:]\s*["']?([\w.-]+)["']?/i.exec(trimmed)?.[1] || currentService;
  const spanId = /\b(?:spanId|span_id|span)[=:]\s*["']?([\w-]+)["']?/i.exec(trimmed)?.[1] || `s${lineNo}`;
  const parentId = /\b(?:parentId|parent_id|parent)[=:]\s*["']?([\w-]+)["']?/i.exec(trimmed)?.[1] || '';
  const durM = /\b(?:durationMs|duration_ms|cost|latency|rt)[=:]\s*(\d+(?:\.\d+)?)(ms|s)?/i.exec(trimmed);
  const durationMs = durM ? (durM[2] === 's' ? Number(durM[1]) * 1000 : Number(durM[1])) : 0;
  const status = /\b(?:status|code|level)[=:]\s*["']?([\w-]+)["']?/i.exec(trimmed)?.[1] || (/\b(?:ERROR|FAIL|50\d|40\d)\b/i.test(trimmed) ? 'ERROR' : 'OK');
  const op = /\b(?:op|path|uri|action|msg)[=:]\s*(?:"([^"]+)"|(\S+))/i.exec(trimmed);
  return {
    service: svc,
    tsMs,
    tsRaw: iso[1],
    traceId: trace[1],
    spanId,
    parentId,
    op: op?.[1] || op?.[2] || trimmed.slice(0, 60),
    durationMs,
    status,
    line: lineNo,
  };
}

export function traceStitch(input: string, o: Opt): string {
  if (!input.trim()) throw Error('请粘贴两段或多段包含时间戳与 traceId/requestId 的日志');
  const lines = input.split(/\r?\n/);
  let currentService = 'service-default';
  const allSpans: SpanEvent[] = [];
  lines.forEach((line, idx) => {
    const header = /^---\s+(\S.*)\s+---$/.exec(line.trim());
    if (header) { currentService = header[1].trim(); return; }
    const span = parseSpanLine(line, currentService, idx + 1);
    if (span) allSpans.push(span);
  });
  if (!allSpans.length) throw Error('未提取到带时间戳和 traceId/requestId 的日志记录');

  // Group by traceId and choose target traceId (explicit or richest trace)
  const byTrace = new Map<string, SpanEvent[]>();
  for (const s of allSpans) (byTrace.get(s.traceId) ?? byTrace.set(s.traceId, []).get(s.traceId)!).push(s);
  const chosenId = (o.traceId || '').trim() || [...byTrace.entries()].sort((a, b) => b[1].length - a[1].length)[0][0];
  const spans = (byTrace.get(chosenId) || []).sort((a, b) => a.tsMs - b.tsMs);
  if (!spans.length) throw Error(`未找到 traceId=${chosenId} 的链路（可选：${[...byTrace.keys()].slice(0, 6).join(', ')}）`);

  const bySpanId = new Map(spans.map((s) => [s.spanId, s]));
  const startMs = Math.min(...spans.map((s) => s.tsMs));
  const endMs = Math.max(...spans.map((s) => s.tsMs + Math.max(1, s.durationMs)));
  const totalWindow = Math.max(1, endMs - startMs);
  const skewThreshold = Math.max(0, Number(o.skewMs?.trim() || '5'));

  // Detect retries (same service + same op appearing >= 2 times)
  const opCount = new Map<string, number>();
  for (const s of spans) {
    const k = `${s.service}::${s.op}`;
    opCount.set(k, (opCount.get(k) || 0) + 1);
  }

  const rows: unknown[][] = [['序号', '服务', '操作 / 接口', '相对偏移 ms', '耗时 ms', '占比', '时间轴甘特', '状态', '因果与时钟诊断']];
  spans.forEach((s, idx) => {
    const offset = s.tsMs - startMs;
    const pct = s.durationMs > 0 ? `${((s.durationMs / totalWindow) * 100).toFixed(1)}%` : '-';
    const barSlots = 20;
    const barStart = Math.min(barSlots - 1, Math.floor((offset / totalWindow) * barSlots));
    const barLen = Math.max(1, Math.min(barSlots - barStart, Math.ceil((Math.max(1, s.durationMs) / totalWindow) * barSlots)));
    const gantt = '.'.repeat(barStart) + '#'.repeat(barLen) + '.'.repeat(Math.max(0, barSlots - barStart - barLen));

    const flags: string[] = [];
    if (s.parentId) {
      const parent = bySpanId.get(s.parentId);
      if (!parent) flags.push(`缺少上游 Span (${s.parentId})`);
      else if (s.tsMs + skewThreshold < parent.tsMs) {
        flags.push(`跨机时钟倒挂：早于上游 ${parent.service} ${parent.tsMs - s.tsMs} ms`);
      }
    }
    const reps = opCount.get(`${s.service}::${s.op}`) || 0;
    if (reps >= 2) flags.push(`重复调用/重试 (${reps} 次)`);
    if (/^(?:5\d\d|4\d\d|ERROR|FATAL|FAIL)/i.test(s.status)) flags.push('异常节点');
    rows.push([
      idx + 1,
      s.service,
      s.op,
      `+${offset}`,
      s.durationMs || '-',
      pct,
      `[${gantt}]`,
      s.status,
      flags.join('；') || `trace=${chosenId}`,
    ]);
  });

  return csv(rows);
}
