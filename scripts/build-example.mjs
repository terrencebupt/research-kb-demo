import { build } from 'vite'
import vue from '@vitejs/plugin-vue'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
const root = fileURLToPath(new URL('../', import.meta.url))
const result = await build({
  root,
  configFile: false,
  envFile: false,
  publicDir: false,
  plugins: [vue()],
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    cssCodeSplit: false,
    target: 'es2020',
    lib: { entry: root + 'examples/main.mjs', formats: ['iife'], name: 'PaperVersions' },
  },
})
const outputs = [result].flat().flatMap((x) => x.output)
assert.equal(outputs.length, 2, '示例只能包含一个脚本和一份样式')
const js = outputs.find((f) => f.type === 'chunk').code.replaceAll('</script', '<\\/script')
const css = outputs.find((f) => f.fileName.endsWith('.css')).source
assert(!js.includes('/api/paper-model') && !js.includes('DEEPSEEK_API_KEY'))
const licenses = await Promise.all(
  ['vue', 'lucide-vue-next'].map((name) =>
    readFile(root + 'node_modules/' + name + '/LICENSE', 'utf8'),
  ),
)
const html =
  [
    '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; connect-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'\">",
    '<title>科研知识库 · 论文版本核验</title>',
    '<style>' + css + '@media(max-width:600px){:root{--gutter:14px}}</style></head>',
    '<body><main id="app"></main><noscript>请在启用 JavaScript 的浏览器中打开本地示例。</noscript>',
    '<script>' + js + '</script></body></html>',
    '<!-- ' + licenses.join('\n').replaceAll('--', '—') + ' -->',
  ].join('\n') + '\n'
await writeFile(root + 'examples/paper-demo.html', html)
console.log('examples/paper-demo.html · ' + Buffer.byteLength(html) + ' bytes')
