import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { transform } from '../tools';
import { contrastReport, contrastText, mixColors, parseColor, stopInWidestGap } from '../colors';
import { annotationFits, createPngCache } from '../capture-drawing';
import { tokens } from './content';
import { GridPreview } from './Charts';
import { transformVisionPixels } from './vision-sim';

it('accepts Unicode token references and reports unresolved targets and cycles', () => {
  expect(tokens('{"主色":"#ffffff","背景":"{主色}"}',{})).toContain('var(--主色)');
  expect(() => tokens('{"a":"{b}","b":"{a}"}',{})).toThrow('循环引用');
  expect(() => tokens('{"a":"{b}"}',{})).toThrow('引用不存在');
});

it('renders at most 500 grid cells and uses the actual gap center for handles', () => {
  const html = renderToStaticMarkup(<GridPreview input={'item item\n'.repeat(280)} options={{tracks:'1 2', gap:'20'}} change={() => {}} />);
  expect(html.match(/grid-area-cell/g)).toHaveLength(1);
  expect(html).toContain('span 250');
  const separate = renderToStaticMarkup(<GridPreview input={Array.from({ length: 280 }, (_, i) => 'a'+i+' b'+i).join('\n')} options={{tracks:'1 2', gap:'20'}} change={() => {}} />);
  expect(separate.match(/grid-area-cell/g)).toHaveLength(500);
  expect(html).toContain('仅预览前 500');
  expect(html).toContain('100% + 10px');
});

it('matches a direct clamped blur at corners and narrow image edges', () => {
  for (const [w,h] of [[1,1],[2,9],[7,4],[19,11]]) {
    const data = Uint8ClampedArray.from({length:w*h*4}, (_,i) => i * 41 % 256);
    let reference = data;
    for (const horizontal of [true,false]) reference = reference.map((_,i) => {
      let sum = 0;
      const x = Math.floor(i / 4) % w, y = Math.floor(i / 4 / w);
      for (let k=-3; k<=3; k++) {
        const px = horizontal ? Math.max(0, Math.min(w-1,x+k)) : x;
        const py = horizontal ? y : Math.max(0, Math.min(h-1,y+k));
        sum += reference[(py * w + px) * 4 + (i % 4)];
      }
      return sum / 7;
    });
    expect(transformVisionPixels(data,w,h,'low-vision').data).toEqual(reference);
  }
  const pixels = new Uint8ClampedArray([255,0,0,255,0,0,0,0]);
  expect(transformVisionPixels(pixels,2,1,'heatmap').stats).toMatch(/100.00%.*可见 1，透明 1/);
});

it('encodes the same canvas revision once, releases stale data, and allows retries', async () => {
  const encode = vi.fn((cb: BlobCallback) => cb(new Blob(['png'])));
  const canvas = {toBlob: encode} as unknown as HTMLCanvasElement;
  const cache = createPngCache();
  expect(cache.read(canvas)).toBe(cache.read(canvas));
  expect(encode).toHaveBeenCalledTimes(1);
  cache.reset();
  encode.mockImplementationOnce(cb => cb(null));
  await expect(cache.read(canvas)).rejects.toThrow('PNG');
  await expect(cache.read(canvas)).resolves.toBeInstanceOf(Blob);
  expect(encode).toHaveBeenCalledTimes(3);
  const context = {canvas:{width:100,height:100}, save(){},restore(){},measureText:() => ({width:50,actualBoundingBoxRight:55,actualBoundingBoxDescent:20})} as unknown as CanvasRenderingContext2D;
  expect(annotationFits(context,{x:47,y:75},'demo',4)).toBe(false);
});

it('handles ambiguous color names, inserts at the widest gap and retains contrast precision', () => {
  expect(() => parseColor('constructor')).toThrow('颜色');
  expect(stopInWidestGap([35,90])).toEqual({index:1, position:62.5});
  expect(contrastText(4.499)).toBe('4.4990');
  const black = parseColor('black'), clear = parseColor('#FFFFFF00');
  expect(contrastReport(black,clear,black).ratio).toBe(1);
  expect(contrastReport(black,clear).ratio).toBe(21);
  const white = parseColor('white');
  expect(mixColors(black,white,0.25)).toEqual(mixColors(white,black,0.75));
});
it('validates only the CSS conversion scales in use', async () => {
  expect(await transform('css-unit','10vw',{from:'vw',to:'px',viewport:'1000',base:'0'})).toBe('100px');
  expect(await transform('css-unit','16px',{from:'px',to:'rem',viewport:'0'})).toBe('1rem');
});
