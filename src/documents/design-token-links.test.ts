import { expect, it } from 'vitest';
import { tokens, type DesignToken } from '../analysis/content';
import { dimensionPreview, tokenLinks } from './design-token-links';

it.each(['css','json'])('keeps DTCG paths, references and exact %s targets in sync',format=>{
 const input=JSON.stringify({
  '品牌':{primary:{$value:'#185abd'}},
  name:'a long\r\nliteral',
  space:{md:{$value:{value:16,unit:'px'}}},
  secondary:'{品牌.primary}',
  '$description':'text',
 },null,2).replaceAll('\n','\r\n');
 const items:DesignToken[]=[];
 const output=tokens(input,{format},items);
 expect(output).toEqual(tokens(input,{format}));
 const map=tokenLinks(input,output,items,format==='json');
 expect(items).toHaveLength(4);
 expect(map.resolve(items.at(-1)!.value)).toEqual('#185abd');
 expect(items[2].value).toBe('16px');
 for (const {name,path} of items){
  const left=map.left.get(name)!;
  const right=map.right.get(name)!;
  expect(input.replaceAll('\r\n','\n').slice(left.start,left.end)).toBe(JSON.stringify(path.at(-1)));
  expect(output.replaceAll('\r\n','\n').slice(right.start,right.end)).toContain(name);
  expect(map.to.at(right.start,right.line)?.target).toBe(name);
  expect(map.from.at(left.start,left.line)?.target).toBe(name);
 }
});
it('limits miniature lengths to literal dimensions with units',()=>{
 expect(dimensionPreview('16px')).toBe('16px');
 expect(dimensionPreview('0.05rem')).toBe('0.05rem');
 for(const text of ['auto','url(test)','1','0px;display:block','10px;background:url(test)','-1px']) expect(dimensionPreview(text)).toBeUndefined();
});
