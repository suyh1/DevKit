import { describe,expect,it } from 'vitest';
import { comparePath,comparisonCsv,crcList,explainComparison } from './archive-comparison';
import { analyzeFile } from './file-analysis';
import JSZip from 'jszip';
describe('ZIP 对比',()=>{
  const item={name:'doc.md',packed:1,size:5,crc:123};
  it('区分相同、零差额变更和重复路径',()=>{
    const changed=comparePath('doc.md',[item],[{...item,crc:0}]);
    expect(explainComparison(changed)).toContain('文件大小相同');
    expect(crcList(changed.oldCrc)).toBe('0000007B');
    expect(comparisonCsv([changed])).toContain('变更,doc.md,5,5,0');
    const duplicate=comparePath('doc.md',[item,item],[item]);
    expect(duplicate).toMatchObject({state:'重复路径',before:10,after:5,oldCrc:[123,123]});
    expect(comparePath('doc.md',[item],[item]).state).toBe('相同');
  });
  it('对照视图带回两侧的信息，保持既有差异导出格式和顺序',async()=>{
    const zip=async(name:string)=>new File([await new JSZip().file('不变.txt','A').file('x.txt',name).file(name,'').generateAsync({type:'arraybuffer'})],name);
    const result=await analyzeFile('zip-inventory',await zip('甲'),{},await zip('乙'));
    expect(result.archive?.map(x=>x.state)).toEqual(['相同','变更','删除','新增']);
    expect(result.rows).toBe('状态,路径,旧字节,新字节,增长字节\r\n变更,x.txt,3,3,0\r\n删除,甲,0,0,0\r\n新增,乙,0,0,0');
    expect(comparisonCsv(result.archive!)).toContain('相同,不变.txt,1,1,0');
  });
});
