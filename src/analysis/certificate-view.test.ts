import { rootCertificates } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { expect, it } from 'vitest';
import { analyzeFile, certificateBlocks } from './file-analysis';
import { certificateFields, certificateFilename } from './certificate-view';

it('keeps the selected PEM and DER identity aligned with exported CSV, without treating status as trust', async () => {
  const entries = rootCertificates.slice(0, 2);
  const source = entries.join('\n');
  expect(certificateBlocks(source)).toHaveLength(2);
  const report = await analyzeFile('cert-inspect', new File([source], 'chain.pem'), { certificateIndex: '2' });
  const cert = certificateFields(report);
  const reference = new X509Certificate(entries[1]);
  expect(cert).toMatchObject({
    index: 2,
    count: 2,
    pem: true,
    match: false,
    host: '',
    sha: reference.fingerprint256,
  });
  expect(cert.values['域名核对']).toBe('未指定');
  expect(cert.start).toBe(Date.parse(reference.validFrom));
  expect(cert.end).toBe(Date.parse(reference.validTo));
  expect(certificateFilename('chain.pem', cert.index)).toBe('chain-证书检查结果-2.csv');
  const der = await analyzeFile('cert-inspect', new File([Uint8Array.from(reference.raw)], 'cert.der'), {
    host: 'test.example.org',
  });
  expect(certificateFields(der)).toMatchObject({
    index: 1,
    count: 1,
    pem: false,
    host: 'test.example.org',
    sha: cert.sha,
    match: false,
  });
});
it('clamps a validity meter on either side of the actual certificate period', async () => {
  const report = await analyzeFile('cert-inspect', new File([rootCertificates[0]], 'one.crt'), {});
  const fields = certificateFields(report);
  for (const [checkedAt, status, progress] of [
    [fields.start - 1, '尚未生效', 0],
    [fields.start, '在有效期内', 0],
    [fields.end, '已过期', 100],
  ] as const) {
    const receipt = { ...report, certificate: { ...report.certificate!, checkedAt } };
    expect(certificateFields(receipt)).toMatchObject({ status, progress });
  }
});
