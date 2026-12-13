// Renderer regression fixtures only. Package signature, import and removal
// run separately in dev-plugins.check.cjs against the real plugin store.
const styles = ['default', ...Array.from({length:11}, (_,i)=>'test-palette-'+i)];
const samples = styles.slice(1).map((id,i)=>{
  const tokens = dark => ({
    bg: dark ? '#182230' : '#f5f8fb', surface: dark ? '#202e40' : '#ffffff',
    text:dark?'#ffffff':'#141b25', muted:dark?'#c8d2dd':'#424858',
    accent:(dark?'#a2d0':'#1042')+(65+i*14).toString(16), 'accent-ink':dark?'#121212':'#ffffff',
    tint:dark?'#203957':'#e9f4fd',
    line:dark?'#455666':'#c9d0da','panel-radius':i===4?'22px':(4+i)+'px',
    finish:['flat','outline','raised','plain','raised','translucent','blend','double'][i] || 'plain'
  });
  return {id,name:'Test '+(i+1),provider:'test-design',description:'Palette '+(i+1),
    tokensVersion:1,light:tokens(false),dark:tokens(true),surfaces:['desktop','portal']};
});
module.exports={styles,samples};
