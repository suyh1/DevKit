import { describe, expect, it } from 'vitest';
import { runAnalysis } from './run';
import { inspectBinaryStruct, parseHexInput, crc16Modbus, crc32 } from './binary-struct';
import { transformVisionPixels } from './vision-sim';

describe('6 new creative high-craft offline tools (T01-T06)', () => {
  it('T01 binary-struct parses Modbus RTU with CRC16, ELF64 header, and custom bitfield spec', () => {
    // Valid Modbus RTU frame: slave=1, fn=3, addr=0, qty=2, crc=0x0BC4 (LE: C4 0B)
    const modbus = parseHexInput('01 03 00 00 00 02 C4 0B');
    expect(crc16Modbus(modbus.subarray(0, 6))).toBe(0x0bc4);
    const modbusReport = inspectBinaryStruct(modbus.buffer as ArrayBuffer, { template: 'auto' });
    expect(modbusReport.summary).toContain('Modbus RTU');
    expect(modbusReport.summary).toContain('CRC 通过');
    expect(modbusReport.rows).toContain('CRC16 校验通过');

    // Minimal ELF64 x86-64 executable header (64 bytes)
    const elf = new Uint8Array(64);
    elf.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 3], 0);
    const elfView = new DataView(elf.buffer);
    elfView.setUint16(16, 2, true); // ET_EXEC
    elfView.setUint16(18, 0x3e, true); // x86-64
    const elfReport = inspectBinaryStruct(elf.buffer, { template: 'auto' });
    expect(elfReport.summary).toContain('ELF64');
    expect(elfReport.rows).toContain('x86-64 (amd64)');

    // Custom JSON bitfield template
    const customBytes = new Uint8Array([0xaa, 0x55, 0b00000101, 0x04, 0x00, 0x44, 0x4b, 0x49, 0x54]);
    const spec = JSON.stringify([
      { name: 'magic', type: 'u16be' },
      { name: 'flags', type: 'bits', bits: ['ACK', 'ENC', 'FIN'] },
      { name: 'len', type: 'u16le' },
      { name: 'tag', type: 'ascii', length: 4 },
    ]);
    const customReport = inspectBinaryStruct(customBytes.buffer, { template: 'custom', spec });
    expect(customReport.rows).toContain('ACK=1, ENC=0, FIN=1');
    expect(customReport.rows).toContain('DKIT');

    // IEEE CRC32 sanity check ("123456789" -> 0xCBF43926)
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('T02 ddl-impact assesses locking/truncation risk and generates rollback SQL draft', async () => {
    const migration = 'ALTER TABLE orders MODIFY COLUMN title VARCHAR(20) NOT NULL;\nALTER TABLE orders ADD COLUMN tag VARCHAR(16) NOT NULL;\nCREATE INDEX idx_u ON orders (user_id);';
    const oldDdl = 'CREATE TABLE orders (\n  id BIGINT PRIMARY KEY,\n  title VARCHAR(120),\n  user_id BIGINT\n);';
    const pgReport = await runAnalysis('ddl-impact', migration, { dialect: 'postgresql', outputMode: 'report', target: oldDdl });
    expect(pgReport).toContain('数据截断');
    expect(pgReport).toContain('CONCURRENTLY');
    expect(pgReport).toContain('无 DEFAULT');
    const rollback = await runAnalysis('ddl-impact', migration, { dialect: 'postgresql', outputMode: 'rollback', target: oldDdl });
    expect(rollback).toContain('DROP INDEX idx_u');
    expect(rollback).toContain('ALTER TABLE orders DROP COLUMN tag');
    expect(rollback).toContain('VARCHAR(120)');
  });

  it('T03 repro-anonymize preserves structure/consistency and round-trips restore cleanly', async () => {
    const raw = 'SELECT u.id FROM prod_users u WHERE u.phone = \'13812345678\' AND u.ip = \'10.20.30.40\' AND u.email = \'alice@corp.cn\';';
    const dict = await runAnalysis('repro-anonymize', raw, { mode: 'anonymize', namespace: 't1', outputPart: 'dict', terms: 'corp_secret' });
    const anonymized = await runAnalysis('repro-anonymize', raw, { mode: 'anonymize', namespace: 't1', outputPart: 'both', terms: 'corp_secret' });
    const bodyOnly = anonymized.split('\n\n/* === DEVKIT_REPRO_DICT')[0];
    expect(bodyOnly).not.toContain('prod_users');
    expect(bodyOnly).not.toContain('13812345678');
    expect(bodyOnly).not.toContain('10.20.30.40');
    expect(bodyOnly).not.toContain('alice@corp.cn');
    const restored = await runAnalysis('repro-anonymize', bodyOnly, { mode: 'restore', target: dict });
    expect(restored).toBe(raw);
  });

  it('T04 state-rbac-verify detects FSM dead-ends/loops/unreachable and RBAC conflicts/simulation', async () => {
    const fsm = 'initial: draft\nfinals: done\ndraft -> review: submit\nreview -> done: approve\nreview -> stuck: hold\nloopA -> loopB: next\nloopB -> loopA: back\ndraft -> loopA: trap\norphan -> done: skip';
    const fsmOut = await runAnalysis('state-rbac-verify', fsm, { mode: 'fsm', outputPart: 'report' });
    expect(fsmOut).toContain('死胡同状态');
    expect(fsmOut).toContain('无终态死循环');
    expect(fsmOut).toContain('不可达状态');
    const mermaid = await runAnalysis('state-rbac-verify', fsm, { mode: 'fsm', outputPart: 'mermaid' });
    expect(mermaid).toContain('stateDiagram-v2');
    expect(mermaid).toContain('[*] --> draft');

    const rbacPolicy = JSON.stringify({
      roles: { admin: ['editor'], editor: ['viewer'], viewer: [] },
      rules: [
        { effect: 'allow', role: 'viewer', resource: 'orders:*', action: 'read' },
        { effect: 'allow', role: 'editor', resource: 'orders:prod', action: 'delete' },
        { effect: 'deny', role: 'editor', resource: 'orders:prod', action: 'delete' },
      ],
    });
    const rbacOut = await runAnalysis('state-rbac-verify', rbacPolicy, {
      mode: 'rbac',
      target: 'admin | orders:prod | read\neditor | orders:prod | delete',
    });
    expect(rbacOut).toContain('Allow/Deny 冲突');
    expect(rbacOut).toContain('放行 (Allow)');
    expect(rbacOut).toContain('显式 Deny 优先');
  });

  it('T05 trace-stitch stitches multi-service logs and flags clock inversion and retries', async () => {
    const logs = [
      '--- gateway ---',
      '2026-12-07T10:00:00.100Z traceId=tr-9 spanId=s1 op="POST /pay" durationMs=300 status=502',
      '--- pay-svc ---',
      '2026-12-07T10:00:00.060Z traceId=tr-9 spanId=s2 parentId=s1 op="debit" durationMs=120 status=500',
      '2026-12-07T10:00:00.220Z traceId=tr-9 spanId=s3 parentId=s1 op="debit" durationMs=110 status=500',
    ].join('\n');
    const stitched = await runAnalysis('trace-stitch', logs, { traceId: '', skewMs: '5' });
    expect(stitched).toContain('跨机时钟倒挂');
    expect(stitched).toContain('重复调用/重试 (2 次)');
    expect(stitched).toContain('异常节点');
  });

  it('T06 vision-sim simulates dichromacy and highlights red-green collapse heatmap', () => {
    // 2x1 image: pure red (#FF0000) and pure green (#00FF00)
    const src = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]);
    const deut = transformVisionPixels(src, 2, 1, 'deuteranopia');
    expect(deut.stats).toContain('绿色盲');
    // Under deuteranopia, pure red and pure green collapse into similar yellow-olive tones (r ≈ g)
    expect(Math.abs(deut.data[0] - deut.data[1])).toBeLessThan(12);
    const heat = transformVisionPixels(src, 2, 1, 'heatmap');
    expect(heat.stats).toContain('风险热图');
    expect(heat.stats).toContain('100.00%');
  });
});
