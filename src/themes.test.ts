import {afterEach,expect,it} from 'vitest';
import {syncThemes,themeStyles,themePair,selectTheme,themeStyle} from './themes';
import {savedPreferences,validatePreferences} from './workbench';

function palette(provider:string,id:string) {
  return {id,key:'sample/'+provider+'/themes/forest',...themeStyles[0].preview,tokensVersion:1 as const,
    provider,name:provider,surfaces:['desktop'],description:'Example'};
}
afterEach(()=>syncThemes([]));

it('keeps missing legacy preferences inert and binds the signed full identity on import',()=>{
  const prefs=validatePreferences({themeStyle:'forest',theme:'dark',density:'compact',fontSize:17});
  expect(prefs).toMatchObject({themeStyle:'default',themePair:{light:'forest',dark:'forest'}});
  const a=palette('first','forest');
  syncThemes([a]);
  const resolved=themePair(prefs);
  expect(resolved).toEqual({light:a.key,dark:a.key});
  expect(validatePreferences(savedPreferences({...prefs,themePair:resolved}))).toMatchObject({
    themeStyle:'forest',themePair:resolved,theme:'dark',density:'compact',fontSize:17});
});

it('does not substitute a namesake for a missing or withdrawn palette',()=>{
  const a=palette('first','sample/first/themes/forest');
  const b=palette('second','sample/second/themes/forest');
  syncThemes([a,b]);
  const pair={light:a.key,dark:b.key};
  expect(themeStyle('forest')).toBeUndefined();
  expect(selectTheme(pair,{target:'light',key:b.key})).toEqual({light:b.key,dark:b.key});
  expect(selectTheme(pair,{target:'dark',key:'default'})).toEqual({light:a.key,dark:'default'});
  syncThemes([{...a,id:'forest'}]);
  expect(themeStyle(b.key)).toBeUndefined();
  expect(themeStyle(a.key)?.name).toBe('first');
  expect(selectTheme(pair,{target:'light',key:b.key})).toEqual(pair);
  expect(validatePreferences({themePair:pair})).toMatchObject({themePair:pair,themeStyle:'forest'});
});

it('isolates invalid settings to one mode and discards selector injection',()=>{
  const a=palette('first','forest');
  syncThemes([a,palette('evil','sample/evil/themes/a"] body{')]);
  expect(themeStyles.map(e=>e.id)).toEqual(['default','forest']);
  expect(themePair({themePair:{light:'forest',dark:'sample/second/ui/forest'}})).toEqual({light:a.key,dark:'default'});
  expect(themePair({themeStyle:'url(https://example.invalid)'})).toEqual({light:'default',dark:'default'});
});
