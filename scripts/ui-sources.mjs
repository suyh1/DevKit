import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {basename,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

// Restricted registry files stay in the local build cache. Only compiled UI
// and third-party notices are distributed with the workbench.
const sources = {
 rb: ['https://reactbits.dev/r/SpotlightCard-TS-CSS.json',{
 'SpotlightCard.css':'b646b7da4bb46f0a4d819d0af275804c49a845a5c2dc848700aaf9282db13a92',
 'SpotlightCard.tsx':'581d8859b8b780a61f3710b5d39b9e37a365742626cf30858a5fdbfbfb4d8807'}],
 ac: ['https://ui.aceternity.com/registry/bento-grid.json',{
 'bento-grid.tsx':'a3cdb12c2f3183385859da768cd5a66a4024dd017230fb278b8f2d2acf85c730'}],
 mp: ['https://motion-primitives.com/c/animated-background.json',{
 'animated-background.tsx':'fa592713c408eaf58b21976c20737d84239c42a0b7e47cf9e7843121b1c0852c'}],
 cu: ['https://cult-ui.com/r/expandable.json',{
 'expandable.tsx':'49470c2fe5badf937c3a9ff523aef703cf9da9853f667a54da437ed0609e59a7'}]
}
const root = fileURLToPath(new URL('../build/ui-sources/', import.meta.url))
const digest = source => createHash('sha256').update(source).digest('hex')

function adapt(id, source) {
  let code = source.replace(/import \{ cn \} from ['"]@\/lib\/utils['"]/, "import { clsx as cn } from 'clsx'")
  if (id === 'mp') {
    // Only paint into existing tabs. Never replace the real buttons or their handlers.
    code = code.replace('key: index,', 'key: child.key ?? id ?? index,')
      .replace('<motion.div', '<motion.span')
      .replace("<div className='z-10'>{child.props.children}</div>", '{child.props.children}')
  }
  if (id === 'cu') {
    code = code.replace(/type AnimationConfig = [\s\S]*?\n\}/, '')
      .replace('  animateIn?: AnimationProps,', '  _animateIn?: AnimationProps,')
  }
  return code
}

async function registry(url, fetcher) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetcher(url, {signal: AbortSignal.timeout(25000)})
      if (!r.ok) throw Error('HTTP '+r.status)
      return await r.json()
    } catch (error) {
      if (attempt === 3) throw Error('Cannot prepare '+url+' — check connectivity or restore the verified build/ui-sources/cache directory.', {cause:error})
      await new Promise(done => setTimeout(done, 800 * attempt))
    }
  }
}

function writeChanged(path, text) {
  if (fs.existsSync(path) && fs.readFileSync(path, 'utf8') === text) return
  const temp = path + '.' + process.pid + '.tmp'
  fs.writeFileSync(temp, text)
  fs.renameSync(temp, path)
}

export async function prepareUI(directory = root, fetcher = fetch) {
  const cache = join(directory, 'cache')
  fs.mkdirSync(cache, {recursive:true})
  await Promise.all(Object.entries(sources).map(async ([id, [url, checks]]) => {
    let data
    for (const [name, sha] of Object.entries(checks)) {
      const path = join(cache, sha)
      let source = fs.existsSync(path) ? fs.readFileSync(path, 'utf8') : ''
      if (digest(source) !== sha) {
        data ??= await registry(url, fetcher)
        source = data.files.find(f => basename(f.path) === name)?.content
        if (typeof source !== 'string' || digest(source) !== sha)
          throw Error('UI source changed: '+url+' '+name+'. Review the upstream diff and licence before updating the pin.')
        writeChanged(path, source)
      }
      writeChanged(join(directory, name), adapt(id, source))
    }
  }))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await prepareUI()
  console.log('Verified UI registry sources:', Object.values(sources).flatMap(([, files])=>Object.keys(files)).join(', '))
}
