import { expect,it } from 'vitest';
import { boundaryAt, fitScale, simulationMode } from './vision-view';
import { transformVisionPixels } from './vision-sim';

it('fits a small icon up to 3x and preserves chart dimensions on roomy displays',()=>{
  const area = {width:1254,height:680};
  expect(fitScale({width:128,height:128},area)).toBe(3);
  expect(fitScale({width:960,height:640},area)).toBe(1);
  for (const [width,height] of [[960,1200],[1200,3000],[4000,180],[150,3600]]) {
    const scale=fitScale({width,height},area);
    expect(width*scale).toBeLessThanOrEqual(area.width);
    expect(height*scale).toBeLessThanOrEqual(area.height);
  }
});
it('aligns the divider with the pointer across a scrolled picture and clamps both edges',()=>{
  expect(boundaryAt(200,-100,1200)).toBe(25);
  expect(boundaryAt(30,40,200)).toBe(0);
  expect(boundaryAt(250,40,200)).toBe(100);
  expect(boundaryAt(30,40,0)).toBe(50);
});
it('uses the selected vision layer and the same visible pixel denominator as the copied report',()=>{
  expect(simulationMode('unavailable')).toBe('deuteranopia');
  expect(simulationMode('heatmap')).toBe('heatmap');
  const data=Uint8ClampedArray.from([255,0,0,255,0,0,0,0,255,255,255,255]);
  for(const mode of ['heatmap','deuteranopia'] as const) {
    const result=transformVisionPixels(data,3,1,mode);
    expect(result.percentage).toBe('50.00');
    expect(result.stats).toContain('50.00%');
    expect(result.stats).toContain('可见 2，透明 1');
  }
})
