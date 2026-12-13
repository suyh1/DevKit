import { describe, expect, it } from 'vitest';
import { parseHostCsv, parseSshHosts, previewHostImport } from './lan-import';

describe('LAN host import', () => {
  it('previews only registered protocols and maps accepted entries back to the original CSV rows', async () => {
    const drafts = parseHostCsv('mode,address\nftp,files\nssh,server\nvnc,desktop\nsftp,storage');
    const restricted = await previewHostImport(drafts, ['ssh', 'sftp', 'share'], async candidates => {
      expect(candidates.map(item => item.address)).toEqual(['server', 'storage']);
      return [{ index: 0 }, { index: 1, error: '重复连接' }];
    });
    expect(restricted).toEqual([
      { index: 0, error: '当前连接方式不可用。' }, { index: 1 },
      { index: 2, error: '当前连接方式不可用。' }, { index: 3, error: '重复连接' },
    ]);
    const enabled = await previewHostImport(drafts, ['ftp', 'vnc', 'ssh', 'sftp'], async candidates => candidates.map((_, index) => ({ index })));
    expect(enabled.filter(item => !item.error).map(item => item.index)).toEqual([0, 1, 2, 3]);
  });

  it('skips unsupported imports without dropping the original preview limit', async () => {
    const [serial] = parseHostCsv('mode,address\nserial,COM3');
    const unused = async () => { throw Error('Unexpected host request'); };
    expect(await previewHostImport(Array(200).fill(serial), ['ssh'], unused)).toHaveLength(200);
    await expect(previewHostImport(Array(201).fill(serial), ['ssh'], unused)).rejects.toThrow('最多预览 200 条');
  });

  it('maps quoted CSV cells and connection metadata without taking credentials', () => {
    const [host] = parseHostCsv('NAME,address,user,port,group,tags,pinned,nginx,password\n"Web, test",ssh.test,operator,2200,Test,web|nginx,1,true,ignored');
    expect(host).toMatchObject({ name: 'Web, test', address: 'ssh.test', user: 'operator', port: 2200, group: 'Test', tags: ['web', 'nginx'], pinned: true, modules: { jar: false, nginx: true } });
    expect(host).not.toHaveProperty('password');
    expect(() => parseHostCsv('name,Address,address\nTest,first,second')).toThrow('唯一');
  });

  it('uses each session protocol’s default port in CSV imports', () => {
    const rows = parseHostCsv('mode,address,port\nssh,screen,\nshare,desktop,\nsftp,files,2222');
    expect(rows.map(({ mode, port }) => [mode, port])).toEqual([['ssh', 22], ['share', 80], ['sftp', 2222]]);
  });

  it('imports declared numeric and choice fields, without consuming arbitrary columns', () => {
    const sample={name:'Sample',title:'Sample',slot:'sample',kind:'terminal' as const,port:114,detail:'Sample',fields:[
      {key:'speed',label:'Speed',default:500,min:1,max:3000},
      {key:'transport',label:'Transport',default:'local',choices:[{value:'local',label:'Local'},{value:'network',label:'Network'}],portOverride:{value:'network',port:55}},
    ]};
    const [row]=parseHostCsv('mode,address,speed,transport,privateKey\nsample,host,2200,network,ignored',{sample});
    expect(row).toMatchObject({port:55,options:{speed:2200,transport:'network'}});
    expect(row).not.toHaveProperty('privateKey');
  });

  it('reads SSH aliases and first matching options without evaluating Match or command directives', () => {
    const hosts = parseSshHosts(`
      Host test\nHostName="test.internal" # comment\n  User tester\n  ProxyCommand ignored
      Host lab* !lab-a\n  Port 2200
      Host lab-a lab-b\n  HostName %h.internal
      Match exec ignored\n  User ignored
      Host *\n  User fallback\n  Port 22
    `);
    expect(hosts.map(({ name, address, user, port }) => [name, address, user, port])).toEqual([
      ['test', 'test.internal', 'tester', 22], ['lab-a', 'lab-a.internal', 'fallback', 22], ['lab-b', 'lab-b.internal', 'fallback', 2200],
    ]);
    expect(hosts.some(host => host.jumpHostId)).toBe(false);
  });
});
