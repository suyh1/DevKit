// Executed in the isolated renderer of the original application.
module.exports = async function snapshot() {
  const absolute = (url, base) => new URL(url,base).href;
  const images = new Map();
  async function dataUrl(src, base) {
    if (!src || /^(data:|#)/i.test(src)) return src;
    const url = absolute(src,base);
    if (!url.startsWith('devkit://app/')) throw Error('Unexpected external resource ' + url);
    if (!images.has(url)) {
      const response = await fetch(url);
      if (!response.ok) throw Error('Missing resource ' + url);
      const data = await response.blob();
      const reader = new FileReader();
      const encoded = await new Promise((resolve,reject) => {
        reader.onload=()=>resolve(reader.result); reader.onerror=reject; reader.readAsDataURL(data);
      });
      images.set(url,encoded);
    }
    return images.get(url);
  }
  async function embed(css,base) {
    for (const match of Array.from(css.matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi))) {
      if (/^(data:|#)/i.test(match[2])) continue;
      css=css.replace(match[0], 'url("'+await dataUrl(match[2],base)+'")');
    }
    if (/@import\s+(url\(|["'])/i.test(css)) throw Error('Unresolved CSS import in '+base);
    return css;
  }
  const clone=document.documentElement.cloneNode(true);
  const copy=[clone,...clone.querySelectorAll('*')], live=[...document.querySelectorAll('*')];
  const mapping=new Map(live.map((e,i)=>[e,copy[i]]));
  const sheets=[];
  for(const [index,sheet] of Array.from(document.styleSheets).entries()) {
    if (sheet.disabled) continue;
    const owner=mapping.get(sheet.ownerNode);
    if(!owner) throw Error('Unbound sheet');
    const css=sheet.href? await (await fetch(sheet.href)).text() : Array.from(sheet.cssRules,r=>r.cssText).join('\n');
    const replacement=document.createElement('style');
    if(sheet.media.mediaText)replacement.media=sheet.media.mediaText;
    replacement.setAttribute('data-reference-sheet',String(index));
    replacement.textContent=await embed(css,sheet.href||document.baseURI);
    owner.replaceWith(replacement);
    sheets.push({index,href:sheet.href,media:sheet.media.mediaText,rules:sheet.cssRules.length});
  }
  const rows=[];
  const properties=['display','position','boxSizing','overflow','overflowX','overflowY','padding','margin','gap','gridTemplateColumns','gridTemplateRows','width','height','minWidth','maxWidth','color','backgroundColor','backgroundImage','border','borderRadius','boxShadow','font','fontFamily','fontSize','fontWeight','lineHeight','letterSpacing','whiteSpace','transform','opacity','visibility'];
  const marks = {
    app:'.app', sidebar:'.sidebar', brand:'.brand', main:'.app > main', topbar:'.topbar', tabs:'.task-strip', status:'.app-statusbar',
    overview:'.home-overview', deck:'.overview-deck', launch:'.home-launch', layout:'.home-launch-layout', content:'.home-launch-content',
    header:'.home-heading', title:'#overview-title', subtitle:'.home-heading p', smart:'.smart-open', input:'.smart-open textarea', actions:'.smart-open-actions',
    paste:'.smart-open-paste', run:'.smart-open .run-button', bento:'.home-bento', card:'.home-bento-card', cardTitle:'.home-bento-head span', shortcut:'.quick-start button, .home-shared-shortcuts button',
    library:'.overview-library-entry'
  };
  const taken=new Set();
  for(const [name,selector] of Object.entries(marks)) {
    for(const [i,e] of [...document.querySelectorAll(selector)].entries()) {
      if(taken.has(e) || e.closest('[inert],[hidden]') || !e.getClientRects().length)continue;
      taken.add(e);
      const id=name+'-'+i;
      mapping.get(e).setAttribute('data-reference-id',id);
      const style=getComputedStyle(e), rect=e.getBoundingClientRect();
      rows.push({id,selector,index:i,tag:e.localName,text:(e.textContent||'').trim().slice(0,100),
        rect:rect.toJSON(),style:Object.fromEntries(properties.map(k=>[k,style[k]]))});
    }
  }
  for (const node of clone.querySelectorAll('script,link,base,iframe,[inert],[hidden],dialog:not([open]),noscript,meta[http-equiv]')) node.remove();
  for(const e of live){
    const target=mapping.get(e);
    if(!clone.contains(target)) continue;
    if(e instanceof HTMLTextAreaElement) target.textContent=e.value;
    if(e instanceof HTMLInputElement) target.setAttribute('value',e.value);
    for(const {name,value} of [...target.attributes]){
      if(/^on/i.test(name))target.removeAttribute(name);
      if((name==='href'||name==='xlink:href') && value && !value.startsWith('#')){
        if(e instanceof SVGImageElement) target.setAttribute(name,await dataUrl(value,document.baseURI));
        else target.removeAttribute(name);
      }
      if(name==='src')target.setAttribute(name,await dataUrl(value,document.baseURI));
      if(name==='srcset')target.removeAttribute(name);
      if(name==='style'&&value.includes('url('))target.setAttribute('style',await embed(value,document.baseURI));
    }
  }
  const viewport={width:innerWidth,height:innerHeight,devicePixelRatio};
  return {html:'<!doctype html>\n'+clone.outerHTML, report:{viewport,theme:document.documentElement.dataset.theme,
    desktop:!!window.devkitDesktop,origin:location.origin,screen:document.querySelector('.home-overview')?.dataset.screen,
    drawer:document.querySelector('.app').className,sheets,assets:[...images.keys()],elements:rows}};
};
