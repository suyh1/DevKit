import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { decodeShellOutput } from './shell-output.mjs';

const run = promisify(execFile);
const options = { timeout: 6000, maxBuffer: 4 * 1024 * 1024, windowsHide: true };
const lines = value => String(value || '').trim().split(/\r?\n/).filter(Boolean);

function endpoint(protocol, endpoint, pid, process) {
  const index = endpoint.lastIndexOf(':');
  const port = Number(endpoint.slice(index + 1));
  if (index <= 0 || !Number.isInteger(port) || port <= 0 || port > 65535) return;
  return { protocol, address: endpoint.slice(0, index), port, pid: Number(pid) || 0, process: process || '' };
}

async function collect(command, args, execute) {
  try {
    const result = await execute(command, args, { ...options, encoding: 'buffer' });
    return { rows: lines(decodeShellOutput(result.stdout)), warning: !!String(result.stderr || '').trim() };
  } catch (error) {
    // lsof uses status 1 without diagnostics when a selection has no matches.
    if (command === 'lsof' && error.code === 1 && !error.killed && !String(error.stderr || '').trim() && !error.stdout?.length)
      return { rows: [], warning: false };
    return { rows: lines(decodeShellOutput(error.stdout)), warning: true, failed: true,
      reason: error.killed || error.code === 'ETIMEDOUT' ? '采集超时' : error.code === 'ENOENT' ? '缺少采集工具' : '采集失败或权限不足' };
  }
}

export async function listListeningPorts(platform = process.platform, execute = run) {
  const unique = new Map(), coverage = [], warnings = [];
  function add(item) {
    if (!item) return false;
    unique.set(JSON.stringify([item.protocol, item.address, item.port, item.pid]), item);
    return true;
  }
  function account(label, result, readable, incomplete = false) {
    if (!result.failed || readable) coverage.push(label);
    if (result.warning || incomplete) warnings.push(label + ' · ' + (result.reason || '部分信息不可读'));
  }
  async function lsof() {
    const results = await Promise.all([['-iTCP', '-sTCP:LISTEN'], ['-iUDP']].map(args =>
      collect('lsof', ['+c', '0', '-n', '-P', ...args], execute)));
    results.forEach((result, index) => {
      const protocol = index ? 'UDP' : 'TCP';
      let read = false, incomplete = false;
      for (const line of result.rows) {
        if (/^COMMAND\s+PID/.test(line)) continue;
        const fields = line.trim().split(/\s+/);
        const pos = fields.lastIndexOf(protocol);
        // An unbound UDP socket has no local port to list.
        if (protocol === 'UDP' && pos >= 0 && fields[pos + 1] === '*:*') continue;
        if (pos < 0 || !fields[pos + 1] || !add(endpoint(protocol, fields[pos + 1].split('->')[0], fields[1], fields[0]))) incomplete = true;
        else read = true;
      }
      account(protocol, result, read, incomplete);
    });
  }
  if (platform === 'win32') {
    const [net, tasks] = await Promise.all([collect('netstat', ['-ano'], execute), collect('tasklist', ['/FO', 'CSV', '/NH'], execute)]);
    const names = new Map();
    for (const line of tasks.rows) {
      const match = /^"([^"]+)","(\d+)"/.exec(line.trim());
      if (match) names.set(Number(match[2]), match[1]);
    }
    let incomplete = false;
    for (const line of net.rows) {
      const fields = line.trim().split(/\s+/);
      const protocol = fields[0];
      if (!['TCP', 'UDP'].includes(protocol) || (protocol === 'TCP' && fields[3] !== 'LISTENING')) continue;
      const pid = Number(fields[protocol === 'TCP' ? 4 : 3]);
      if (!fields[1] || !add(endpoint(protocol, fields[1], pid, names.get(pid)))) incomplete = true;
    }
    account('TCP / UDP', net, unique.size > 0, incomplete);
    if (tasks.warning) warnings.push('进程名称 · ' + (tasks.reason || '部分信息不可读'));
  } else if (platform === 'darwin') await lsof();
  else {
    const result = await collect('ss', ['-tulpn'], execute);
    if (result.failed) await lsof();
    else {
      let incomplete = false;
      for (const line of result.rows) {
        const fields = line.trim().split(/\s+/);
        if (/^Netid$/i.test(fields[0])) continue;
        if (!/^(tcp|udp)6?$/i.test(fields[0]) || !fields[4]) { incomplete = true; continue; }
        const processes = [...line.matchAll(/"([^"]+)",pid=(\d+)/g)];
        if (!processes.length) {
          add(endpoint(fields[0].toUpperCase(), fields[4]));
          incomplete = true;
        }
        for (const [, name, pid] of processes) {
          if (!add(endpoint(fields[0].toUpperCase(), fields[4], pid, name))) incomplete = true;
        }
      }
      account('TCP / UDP', result, unique.size > 0, incomplete);
    }
  }
  const ports = [...unique.values()].sort((a, b) => a.port - b.port);
  if (ports.some(row => !row.pid || !row.process)) warnings.push('部分进程名称或 PID 不可见');
  return {
    ports,
    sampleState: !coverage.length ? 'failed' : warnings.length ? 'partial' : 'complete',
    coverage: coverage.join(' / '),
    warning: warnings.join('。'),
  };
}
