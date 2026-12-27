import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { ThemeSamples } from './ThemeSamples';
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

it('uses a matching dark draft palette for each provider and bounds material declarations', () => {
  let sheet: { textContent: string } | undefined;
  vi.stubGlobal('document', {
    head: { append(node: typeof sheet) { sheet = node; } },
    createElement: () => ({ remove() { sheet = undefined; } }),
    getElementById: () => sheet,
  });
  try {
    const a = palette('first', 'forest');
    const b = palette('second', 'plum');
    syncThemes([
      { ...a,
        light: { ...a.light, finish: 'outline', heading: 'serif', 'control-radius': '8px' },
        dark: { ...a.dark, finish: 'translucent', heading: 'system', surface: '#121110', 'syntax-number': '#eeaa88' },
      },
      { ...b,
        light: { ...b.light, finish: 'blend', 'panel-radius': '8px;background:url(x)' },
        dark: { ...b.dark, surface: '#101218', 'syntax-key': '#aa22ff;border:0', heading: 'url(x)' },
      },
    ]);
    const rules = sheet!.textContent.split('\n');
    expect(rules).toHaveLength(4);
    expect(rules[0]).toContain('--hero-shadow:3px 3px');
    expect(rules[0]).toContain('--control-radius:8px');
    expect(rules[0]).toContain('--heading-font:Georgia');
    expect(rules[1]).toContain('--panel-filter:blur(');
    expect(rules[1]).toContain('--intake-flow:stacked');
    expect(rules[1]).not.toContain('--heading-font');
    expect(rules[0]).not.toContain('--intake-flow:stacked');
    for (const rule of rules.slice(0, 2)) {
      expect(rule).toContain('--draft-surface:#121110');
      expect(rule).toContain('--draft-syntax-number:#eeaa88');
    }
    expect(rules[2]).toContain('--app-background:linear-gradient');
    expect(rules[2]).not.toContain('--hero-image');
    for (const rule of rules.slice(2)) {
      expect(rule).toContain('--draft-surface:#101218');
      expect(rule).not.toMatch(/#eeaa88|border:0|url\(/);
    }
    syncThemes([]);
    expect(sheet).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('renders both samples from their own palettes with reduced catalog metadata', () => {
  const base = themeStyles[0].preview;
  const preview = {
    light: { ...base.light, muted: '#334455', 'syntax-key': '#005511' },
    dark: { ...base.dark, 'line-strong': '#a0afb3', 'syntax-number': '#ffcc88', finish: 'double' },
  };
  const html = renderToStaticMarkup(createElement(ThemeSamples, { preview }));
  for (const title of ['浅色', '深色']) {
    expect(html).toContain('aria-label="' + title + '表单样例"');
    expect(html).toContain('aria-label="' + title + '表格样例"');
  }
  expect(html).toContain('--sample-edge:#334455');
  expect(html).toContain('--sample-edge:#a0afb3');
  expect(html).toContain('--sample-code:#005511');
  expect(html).toContain('--sample-number:#ffcc88');
  expect(html).toContain('data-finish="double"');
  expect(html.match(/示例错误 · 端口已占用/g)).toHaveLength(2);
  const inputs = html.match(/<input [^>]*>/g);
  expect(inputs).toHaveLength(2);
  for (const input of inputs ?? []) {
    expect(input).toMatch(/readonly=""/i);
    expect(input).toMatch(/tabindex="-1"/i);
  }
});
