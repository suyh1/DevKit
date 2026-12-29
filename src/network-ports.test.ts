import { expect, it } from 'vitest';
import { filteredPorts, nextSnapshot, type PortSnapshot } from './NetworkPorts';

const ok: PortSnapshot = { sampleState: 'complete', sampledAt: '2026-12-29T10:00:00Z', sampleId: 'first',
  ports: Array.from({ length: 61 }, (_, index) => ({
    pid: 100 + index, port: 8000 + index, protocol: 'TCP', address: '127.0.0.1', process: 'test-' + index,
  })),
};

it('旧采样可供参考，不能冒充刚完成的采集或提供终止凭据', () => {
  const failed = nextSnapshot(ok, { ports: [], sampledAt: '2026-12-29T10:05:00Z', sampleState: 'failed', warning: '超时' });
  expect(failed.ports).toEqual(ok.ports);
  expect(failed.sampledAt).toBe(ok.sampledAt);
  expect(failed.sampleId).toBeUndefined();
  expect(failed.sampleState).toBe('failed');
  expect(filteredPorts(failed.ports, { term: '8060', exact: 8060 })).toEqual([ok.ports.at(-1)]);
  const empty = nextSnapshot(failed, { ...ok, sampleId: 'latest', ports: [] });
  expect(empty.ports).toEqual([]);
  expect(empty.sampleState).toBe('complete');
  expect(nextSnapshot(ok, { ports: [], sampledAt: '' }).sampleState).toBe('partial');
});
