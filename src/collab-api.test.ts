import { expect, it } from 'vitest';
import { restoreTransferText } from './collab-api';

it('restores unchanged text by ID only and never borrows a locked or missing message', () => {
  const old = [{id:'a',text:'abc'}, {id:'b',locked:true}, {id:'deleted',text:'gone'}];
  const rows = [{id:'new', text:'hello'}, {id:'a', reuseText:true}, {id:'b',locked:true}];
  expect(restoreTransferText(old, rows)).toEqual([{id:'new',text:'hello'}, {id:'a',text:'abc'}, {id:'b',locked:true}]);
  for (const row of [{id:'b'}, {id:'missing'}, {id:'a',locked:true}])
    expect(restoreTransferText(old, [{...row,reuseText:true}])).toBeUndefined();
});
