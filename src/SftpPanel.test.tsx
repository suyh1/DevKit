import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { fileSessionLabel } from './LanHosts';
import { appendTransfers, queueLimit, TransferReview, type PendingFile } from './SftpPanel';

it('文件会话只显示公开身份选项名称，未声明的值和凭据不会出现在标题中', () => {
  const fields = [
    {key:'channel',label:'模式',identity:true,default:'first',choices:[{value:'first',label:'模式一'},{value:'second',label:'模式二'}]},
    {key:'secret',label:'密钥',identity:true,default:''},
    {key:'another',label:'辅助',default:1,choices:[{value:1,label:'辅助选项'}]},
  ];
  expect(fileSessionLabel('示例', fields, {channel:'second',secret:'private'})).toBe('示例 · 模式二');
  expect(fileSessionLabel('示例', fields, {channel:'unknown'})).toBe('示例');
  expect(fileSessionLabel('示例', fields)).toBe('示例 · 模式一');
  expect(fileSessionLabel('独立会话')).toBe('独立会话');
  expect(fileSessionLabel('模式', fields)).toBe('模式一');
});

const download = (name: string): PendingFile => ({action: 'file-download', path: '/reports/' + name, name});
it('预览固定路径、协议与传输方向。来自另一目录的新请求不改变已选目标', () => {
  const queue = appendTransfers([download('report.csv')], [{action:'file-upload',path:'/archive'}]);
  const html = renderToStaticMarkup(<TransferReview label="FTPS" queue={queue} busy={false} portal={false} remove={()=>{}}/>);
  expect(html).toContain('FTPS · 下载 · 1/2');
  expect(html).toContain('FTPS · 上传 · 2/2');
  expect(html).toContain('/reports/report.csv');
  expect(html).toContain('/archive');
  expect(html).toContain('开始时选择保存位置');
  expect(html).toContain('开始时选取一个文件');
});

it('相同下载路径与同名上传目标拒绝重复加入，整批校验失败后保留原队列', () => {
  const queue = [download('report.csv')];
  expect(() => appendTransfers(queue, [download('a'),download('report.csv')])).toThrow('重复');
  expect(queue).toHaveLength(1);
  const upload = (path: string): PendingFile => ({action:'file-upload', path, file:new File(['a'],'test.csv')});
  expect(() => appendTransfers([upload('/archive')], [upload('/archive')])).toThrow('重复');
  expect(appendTransfers([upload('/archive')],[upload('/reports')])).toHaveLength(2);
});

it('上限队列在网页中标明数量和位置，工作期间禁止移除',()=>{
  const queue = Array.from({length:queueLimit},(_,i) => download(String(i)));
  expect(() => appendTransfers(queue,[download('extra')])).toThrow('分批');
  const html = renderToStaticMarkup(<TransferReview label="FTP" queue={queue} busy portal remove={()=>{}}/>);
  expect(html).toContain('100/100');
  expect(html).toContain('浏览器下载位置');
  expect(html.match(/disabled=""/g)).toHaveLength(queueLimit);
});
