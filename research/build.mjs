import { build } from 'vite'
import vue from '@vitejs/plugin-vue'
import { writeFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
const dir = fileURLToPath(new URL('.', import.meta.url))
const result = await build({
  configFile: false,
  envFile: false,
  publicDir: false,
  plugins: [vue()],
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    cssCodeSplit: false,
    target: 'es2020',
    lib: { entry: dir + 'main.mjs', formats: ['iife'], name: 'ResearchKnowledge' },
    minify: 'esbuild',
  },
})
const files = [result].flat().flatMap((x) => x.output)
const css = files.find((x) => x.fileName.endsWith('.css')).source
const js = files.find((x) => x.type === 'chunk').code
await mkdir(dir + '../research-dist', { recursive: true })
await writeFile(
  dir + '../research-dist/index.html',
  '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>科研知识库 · 论文问答与引用核验</title><style>' +
    css +
    '</style></head><body><div id="app"></div><script>' +
    js.replaceAll('</script', '<\\/script') +
    '</script></body></html>',
)
