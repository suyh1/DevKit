import { csv, type Opt } from './tabular';
import { stateDiagramExtension } from './catalog';
import { jsonTree, rewriteScalars } from '../result-model';

// ── T03. SQL/JSON 可逆保形脱敏（Structural Repro Anonymizer） ──────────────────

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// A match consumes the original alias once. A restored value can never trigger another rule.
function restoreAliases(dict: Record<string, unknown>) {
  type Prefix = { children: Map<string, Prefix>; value?: string };
  const root: Prefix = { children: new Map() };
  for (const [alias, value] of Object.entries(dict)) {
    if (!alias || typeof value !== 'string') throw Error('反向字典需要非空别名与字符串原值。');
    let node = root;
    for (let i = 0; i < alias.length; i++) {
      if (!node.children.has(alias[i])) node.children.set(alias[i], { children: new Map() });
      node = node.children.get(alias[i])!;
    }
    node.value = value;
  }
  let budget = 8_000_000, comparisons = 32_000_000;
  return (text: string) => {
    const chunks: string[] = [];
    let cursor = 0;
    for (let start = 0; start < text.length; start++) {
      let node: Prefix | undefined = root, end = start, value: string | undefined;
      for (let j = start; j < text.length; j++) {
        if (--comparisons < 0) throw Error('反向字典匹配过多，请拆分后重试。');
        node = node.children.get(text[j]);
        if (!node) break;
        if (node.value !== undefined) { value = node.value; end = j + 1; }
      }
      if (value !== undefined) {
        if ((budget -= value.length) < 0) throw Error('还原结果过大，请拆分后重试。');
        chunks.push(text.slice(cursor, start), value);
        cursor = end;
        start = end - 1;
      }
    }
    return cursor ? chunks.join('') + text.slice(cursor) : text;
  };
}

function structuredInput(text: string) {
  if (!/^\s*[\[{]/.test(text)) return;
  try { return jsonTree(text, { length: text.length, nodes: text.length, depth: 256 }); }
  catch (e) { if (!(e instanceof SyntaxError)) throw e; }
}

export function reproAnonymize(input: string, o: Opt): string {
  if (!input.trim()) throw Error('请输入待脱敏或待还原的内容');
  const mode = o.mode || 'anonymize';
  const ns = o.namespace || 'devkit-repro';

  if (mode === 'restore') {
    const dictText = (o.target || '').trim();
    if (!dictText) throw Error('还原模式请在右侧提供脱敏时生成的映射字典 JSON');
    let dict;
    try { dict = JSON.parse(dictText); } catch { throw Error('映射字典不是有效的 JSON'); }
    if (!dict || typeof dict !== 'object' || Array.isArray(dict)) throw Error('需要对象形式的反向字典。');
    const parsed = dict.reverse ?? dict.map ?? dict;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('反向字典格式错误。');
    const restore = restoreAliases(parsed);
    const numeric = new Set<string>(Array.isArray(dict.numberAliases) ? dict.numberAliases : []);
    const root = structuredInput(input);
    if (!root) return restore(input);
    return rewriteScalars(input, root, node => {
      if (!node.raw.startsWith('"')) return;
      const value: string = JSON.parse(node.raw);
      const raw = parsed[value];
      if (numeric.has(value) && typeof raw === 'string' && /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(raw)) return raw;
      const decoded = restore(value);
      if (value !== decoded) return JSON.stringify(decoded);
    });
  }

  const reserved = new Set(input.match(/(?:[a-zA-Z0-9]{1,8}|numeric_field)_\d+(?:_\d+)*/g));
  const forward = new Map<string, string>();
  const numberAliases = new Set<string>();
  const reverse: Record<string, string> = Object.create(null);
  const counters: Record<string, number> = {};

  const mapToken = (kind: string, original: string, makeAlias: (index: number, seed: number) => string): string => {
    const key = `${kind}\0${original}`;
    const existing = forward.get(key);
    if (existing) return existing;
    const idx = (counters[kind] = (counters[kind] || 0) + 1);
    const seed = hashSeed(`${ns}:${kind}:${original}`);
    let alias = makeAlias(idx, seed);
    while (Object.hasOwn(reverse, alias) || reserved.has(alias)) alias += `_${idx}`;
    forward.set(key, alias);
    reverse[alias] = original;
    return alias;
  };

  const extraTerms = (o.terms || '').split(/[,，\n]/).map((s) => s.trim()).filter(Boolean);
  const terms = new Set(extraTerms);
  const root = structuredInput(input);
  const sensitiveKey = /(?:name|user|phone|mobile|tel|email|addr|address|company|org|corp|secret|token|password|key|account|card|order|merchant|customer|姓名|手机|地址|公司|商户|客户)/i;
  // Apply broad text rules to decoded string values, never to JSON keys, syntax,
  // or part of a numeric token. Numeric matches carry a type tag for restoration.
  const sqlKeywords = new Set(['select', 'where', 'set', 'values', 'inner', 'left', 'right', 'outer', 'on', 'as', 'and', 'or', 'null', 'dual', 'if', 'not', 'exists']);
  const out = root ? rewriteScalars(input, root, (node, key) => {
    const sensitive = sensitiveKey.test(key);
    if (/^-?\d/.test(node.raw)) {
      if (!sensitive && !terms.has(node.raw) && !/^(?:1[3-9]\d{9}|[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{4})$/.test(node.raw)) return;
      const alias = mapToken('number', node.raw, i => 'numeric_field_' + i);
      numberAliases.add(alias);
      return JSON.stringify(alias);
    }
    if (!node.raw.startsWith('"')) return;
    const value: string = JSON.parse(node.raw);
    if (sensitive && value.trim()) return JSON.stringify(mapToken('field', value, i => (key.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'val') + '_' + i));
    const updated = maskText(value);
    if (updated !== value) return JSON.stringify(updated);
  }) : maskText(input);

  function maskText(out: string) {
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
    for (const term of extraTerms) {
      if (!out.includes(term)) continue;
      const alias = mapToken('custom', term, (i) => `ENTITY_${i}`);
      out = out.split(term).join(alias);
    }

    return out;
  }

  if (o.outputPart !== 'dict' && o.outputPart !== 'both') return out;
  const dictJson = JSON.stringify({
    note: '仅保留在本机内存，勿随脱敏文本外发；还原时将本字典粘贴至右侧输入框并切换到还原模式。',
    count: Object.keys(reverse).length,
    numberAliases: [...numberAliases],
    reverse,
  }, null, 2);

  if (o.outputPart === 'dict') return dictJson;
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

// Iterative Kosaraju traversal avoids overflowing the stack on long chains.
function cycleMembers(graph: Map<string, string[]>) {
  const reverse = new Map<string, string[]>(), visited = new Set<string>(), finish: string[] = [];
  for (const [from, targets] of graph) for (const to of targets) {
    const back = reverse.get(to);
    if (back) back.push(from);
    else reverse.set(to, [from]);
  }
  for (const root of graph.keys()) {
    if (visited.has(root)) continue;
    const stack = [{ id: root, next: 0 }];
    visited.add(root);
    while (stack.length) {
      const current = stack.at(-1)!;
      const next = graph.get(current.id)?.[current.next++];
      if (next === undefined) { finish.push(current.id); stack.pop(); }
      else if (!visited.has(next)) { visited.add(next); stack.push({ id: next, next: 0 }); }
    }
  }
  const cycles = new Set<string>();
  visited.clear();
  for (const id of finish.reverse()) {
    if (visited.has(id)) continue;
    const members = [id];
    visited.add(id);
    for (let i = 0; i < members.length; i++) for (const next of reverse.get(members[i]) ?? []) {
      if (!visited.has(next)) { members.push(next); visited.add(next); }
    }
    if (members.length > 1 || graph.get(id)?.includes(id)) for (const member of members) cycles.add(member);
  }
  return cycles;
}

function runFsmVerify(input: string, o: Opt): string {
  const { initial, finals, transitions } = parseFsm(input);
  if (!transitions.length) throw Error('未解析到状态转移规则（示例：draft -> pending: submit）');
  if (stateDiagramExtension(o)) {
    const lines = ['stateDiagram-v2'];
    if (initial) lines.push(`  [*] --> ${initial}`);
    for (const t of transitions) lines.push(`  ${t.from} --> ${t.to}: ${t.event}`);
    for (const f of finals) lines.push(`  ${f} --> [*]`);
    return lines.join('\n');
  }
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
    for (let cursor = 0; cursor < q.length; cursor++) {
      const u = q[cursor];
      for (const e of adj.get(u) || []) {
        if (!reachable.has(e.to)) { reachable.add(e.to); q.push(e.to); }
      }
    }
  }

  // Backward BFS from finals
  const canFinish = new Set<string>(finals);
  const rq = [...finals];
  for (let cursor = 0; cursor < rq.length; cursor++) {
    const u = rq[cursor];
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
  const cycles = cycleMembers(revAdj);
  // 2. Dead-end non-terminal states & inescapable loops
  for (const s of states) {
    if (finals.has(s)) continue;
    const outs = adj.get(s) || [];
    if (!outs.length) {
      findings.push(['死胡同状态', s, '高危', `非终态 ${s} 没有任何出边，流程进入后将永久卡死`]);
    } else if (finals.size > 0 && !canFinish.has(s)) {
      findings.push(cycles.has(s) ? ['无终态死循环', s, '高危', '状态处于环中且无法到达终态']
        : ['无终态路径', s, '高危', '后续路径均无法到达终态，该状态本身不在环中']);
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
  const graph = new Map(Object.entries(roles));
  for (const [name, parents] of graph) if (!Array.isArray(parents) || parents.some(p => typeof p !== 'string'))
    throw Error('请用字符串数组声明角色 ' + name + ' 的继承关系');
  for (const name of cycleMembers(graph)) rows.push(['角色继承环路', name, '高危', '检测到角色循环继承']);
  const roleCache = new Map<string, Set<string>>();
  const expandRole = (start: string): Set<string> => {
    const cached = roleCache.get(start);
    if (cached) return cached;
    const visited = new Set<string>([start]);
    const stack = [start];
    while (stack.length) {
      const r = stack.pop()!;
      for (const parent of graph.get(r) ?? []) {
        if (!visited.has(parent)) { visited.add(parent); stack.push(parent); }
      }
    }
    if (roleCache.size < 256) roleCache.set(start, visited);
    return visited;
  };

  // Detect wildcard privilege risks and allow/deny conflicts
  const seen = new Map<string, Map<string, number>>();
  const indexed = rules.map((rule, index) => ({ ...rule, idx: index + 1 }));
  rules.forEach((rule, idx) => {
    if (rule.effect === 'allow' && rule.resource === '*' && rule.action === '*') {
      rows.push(['通配符全权风险', `规则 #${idx + 1} (${rule.role})`, '警告', `角色 ${rule.role} 拥有对所有资源全部动作的放行权限，请核对最小权限原则`]);
    }
    const key = JSON.stringify([rule.role, rule.resource, rule.action]);
    const matches = seen.get(key) ?? new Map<string, number>();
    for (const [effect, first] of matches) {
      const target = rule.role + ' · ' + rule.resource + ':' + rule.action;
      if (effect !== rule.effect) rows.push(['Allow/Deny 冲突', target, '高危', '规则 #' + first + ' 与 #' + (idx + 1) + ' 直接冲突，显式拒绝优先']);
      else rows.push(['重复冗余规则', target, '提示', '规则 #' + (idx + 1) + ' 与 #' + first + ' 完全重复']);
    }
    if (!matches.has(rule.effect)) matches.set(rule.effect, idx + 1);
    seen.set(key, matches);
  });

  // Simulate queries from options.target (format: "role | resource | action" per line)
  const queries = (o.target || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const q of queries) {
    const [role = '', resource = '', action = ''] = q.split(/[|,\t]/).map((s) => s.trim());
    if (!role || !resource || !action) continue;
    const effectiveRoles = expandRole(role);
    const matched = indexed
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
        durationMs: Number(obj.durationMs ?? obj.duration_ms ?? obj.rt ?? obj.latency ?? 0),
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
  const byTrace = new Map<string, SpanEvent[]>();
  lines.forEach((line, idx) => {
    const header = /^---\s+(\S.*)\s+---$/.exec(line.trim());
    if (header) { currentService = header[1].trim(); return; }
    const span = parseSpanLine(line, currentService, idx + 1);
    if (!span) return;
    if (!Number.isFinite(span.durationMs) || span.durationMs < 0) throw Error('第 ' + (idx + 1) + ' 行耗时无效');
    const group = byTrace.get(span.traceId);
    if (group) group.push(span);
    else byTrace.set(span.traceId, [span]);
  });
  if (!byTrace.size) throw Error('未提取到带时间戳和 traceId/requestId 的日志记录');
  let chosenId = (o.traceId || '').trim();
  if (!chosenId) {
    let count = 0;
    for (const [id, group] of byTrace) if (group.length > count) { chosenId = id; count = group.length; }
  }
  const spans = (byTrace.get(chosenId) || []).sort((a, b) => a.tsMs - b.tsMs);
  if (!spans.length) throw Error(`未找到 traceId=${chosenId} 的链路（可选：${[...byTrace.keys()].slice(0, 6).join(', ')}）`);

  const bySpanId = new Map<string, SpanEvent>(), duplicateIds = new Set<string>();
  const startMs = spans[0].tsMs;
  let endMs = startMs;
  for (const span of spans) {
    endMs = Math.max(endMs, span.tsMs + Math.max(1, span.durationMs));
    if (bySpanId.has(span.spanId)) duplicateIds.add(span.spanId);
    bySpanId.set(span.spanId, span);
  }
  const totalWindow = Math.max(1, endMs - startMs);
  const skewThreshold = Number(o.skewMs?.trim() || '5');
  if (!Number.isFinite(skewThreshold) || skewThreshold < 0) throw Error('时钟偏差阈值应为非负数');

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
    if (duplicateIds.has(s.spanId)) flags.push('Span ID 重复 (' + s.spanId + ')');
    if (s.parentId) {
      const parent = bySpanId.get(s.parentId);
      if (!parent) flags.push(`缺少上游 Span (${s.parentId})`);
      else if (duplicateIds.has(s.parentId)) flags.push('上游有多个同名 Span，无法判定时钟偏差');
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
