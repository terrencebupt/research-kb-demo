// Run after build:pages only for the noncommercial public demonstration.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import preset from '../src/domain/researchPreset.json' with { type: 'json' }
import { originals } from '../src/domain/paperSources.ts'
const out = 'dist-pages'
const src = process.env.AIS_PAPER_DIR || 'artifacts/integration'
const cc = 'https://creativecommons.org/licenses/by-nc-nd/4.0/'
const fortune =
  'https://fortunescholar.org/articles/efficacy-and-safety-of-andrographis-paniculata-extract-in-patients-with-mild-covid19-a-randomized-controlled-trial.html'
const root = join(out, 'paper-originals')
const labels = {
  'A.journal': 'A 正式版',
  'A.pre.v1': 'A 预印本 v1',
  'B.journal': 'B 正式版',
  'B.pre.v1': 'B 预印本 v1（已撤回）',
  'B.notice.v2': 'B 撤回声明 v2',
  'B.pre.v3': 'B 预印本 v3',
}
await mkdir(root, { recursive: true })
const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const rows = []
if (new Set(preset.editions.map((e) => e.id)).size !== 6)
  throw Error('Expected six distinct public sources')
for (const e of preset.editions) {
  if (!Object.hasOwn(labels, e.id) || !originals[e.id]) throw Error('Unapproved edition')
  const bytes = await readFile(join(src, e.name))
  const sha = createHash('sha256').update(bytes).digest('hex')
  if (sha !== e.fingerprint) throw Error('Version mismatch: ' + e.id)
  await writeFile(join(root, sha + '.pdf'), bytes)
  const terms =
    e.id === 'B.journal'
      ? '<a href="' + fortune + '">Creative Commons Attribution · 出版方声明</a>'
      : '<a href="' + cc + '">CC BY-NC-ND 4.0</a>'
  rows.push(`<section><h2>${labels[e.id]}</h2><p>${escape(e.fields.authors)} et al. · ${escape(e.fields.title)}</p>
    <a href="${originals[e.id]}">原始链接</a> · <a href="https://doi.org/${e.fields.doi}">${e.fields.doi}</a> · ${terms}
    <p><code>SHA-256 ${sha}</code></p></section>`)
}
await writeFile(
  join(out, 'pdf-credits.html'),
  `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>论文来源与许可</title><style>body{max-width:800px;padding:24px;margin:auto;font:16px/1.6 system-ui;color:#21314a;overflow-wrap:anywhere}h2{font-size:18px}a{color:#2057bb}section{padding:12px 0;border-top:1px solid #dae1eb}code{color:#55667a;font-size:13px}</style><a href="./">返回科研助手</a><h1>论文来源与许可</h1><p>仅用于非商业科研知识库演示。版权归各作者与权利人。原始文件逐字节保留，定位高亮仅在浏览器显示。研究 B 早期版本已撤回，仅供版本核验。研究内容不构成医疗建议。</p>${rows.join('')}</html>`,
)
await copyFile('examples/paper-demo.html', join(out, 'legacy.html'))
await writeFile(join(out, '.nojekyll'), '')
console.log('Verified originals:', rows.length)
