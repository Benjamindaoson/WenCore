// Vendor pipeline for the MV3 extension (extension/vendor/*).
// Reuses the desktop's real publication engine (src/publish.ts + src/safe-style.ts,
// READ-ONLY) and DOMPurify — no business logic is duplicated in the extension.
// Run with bundled Node 24:  node extension/build-vendor.mjs
// Output is committed so the unpacked extension directory loads without a build step.
import {createRequire} from 'node:module'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'

const here = fileURLToPath(new URL('.',import.meta.url))
const repo = join(here,'..')
function mainRoot(){
  try{
    const common = execFileSync('git',['rev-parse','--path-format=absolute','--git-common-dir'],
      {cwd:repo,encoding:'utf8',windowsHide:true}).trim()
    return join(common,'..')
  }catch{ return 'D:/Wencore' }
}
const root = mainRoot()
const require = createRequire(join(root,'package.json'))
const esbuild = require('esbuild')

const outDir = join(here,'vendor')
mkdirSync(outDir,{recursive:true})

// Entry: expose renderPublication (DOCX and friends) as a global for the popup.
const entry = `
import {renderPublication} from ${JSON.stringify(join(repo,'src','publish.ts'))}
globalThis.WenPublish = {renderPublication}
`
await esbuild.build({
  stdin:{contents:entry,resolveDir:repo,loader:'ts'},
  bundle:true,format:'iife',platform:'browser',target:'chrome120',
  outfile:join(outDir,'wen-publish.js'),
  legalComments:'none',minify:true,
  logLevel:'warning',
})

// DOMPurify from the main checkout (read-only reference, license header preserved).
const purifyPath = require.resolve('dompurify/dist/purify.min.js')
const purify = readFileSync(purifyPath,'utf8')
writeFileSync(join(outDir,'purify.min.js'),purify)

const sizes = ['wen-publish.js','purify.min.js'].map(f=>{
  const p = join(outDir,f)
  return f+' '+readFileSync(p).length+' bytes'
})
console.log('vendored: '+sizes.join(', '))
console.log('source: src/publish.ts + src/safe-style.ts (read-only), dompurify (main checkout node_modules)')