import { expect, it } from 'vitest';
import { transform } from '../tools';
import type { AnalysisDetails } from '../analysis/run';
import { endingParts } from './stats';

it('counts a family as a single cluster and preserves the public JSON metrics', async () => {
  const details: AnalysisDetails = {};
  const text = 'Hello, DevKit!\r\n你好，开发者 👨‍👩‍👧‍👦\r\n\r\n离线处理，不上传文本。';
  const output = await transform('text-stats', text, {}, undefined, details);
  expect(output).toEqual(await transform('text-stats', text));
  const stats = JSON.parse(output);
  expect(stats).toMatchObject({
    utf8Bytes: 97,
    graphemeClusters: 36,
    lines: 4,
    nonEmptyLines: 3,
    utf16Units: 49,
    unicodeCodePoints: 45,
  });
  expect(details.cluster).toEqual({ value: '👨‍👩‍👧‍👦', points: 7, units: 11 });
  expect(endingParts(stats).map((p) => p.width)).toEqual([100, 0, 0]);
});
it('keeps zero and mixed endings in a shared scale', async () => {
  const widths = async (text: string) =>
    endingParts(JSON.parse(await transform('text-stats', text))).map((p) => p.width);
  expect(await widths('你好')).toEqual([0, 0, 0]);
  expect(await widths('a\r\nb\r\nc\nd\re')).toEqual([50, 25, 25]);
});
