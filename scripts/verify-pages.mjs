// Generate a reproducible manifest from public build inputs and the staged site only.
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import assert from 'node:assert/strict'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
async function files(root) {
  const paths = []
  for (const e of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (e.isDirectory()) continue
    assert(e.isFile(), 'Unexpected link in ' + root)
    paths.push(join(e.parentPath, e.name))
  }
  return paths.sort()
}
const inputs = [
  'index.html',
  'package.json',
  'package-lock.json',
  'vite.config.ts',
  'scripts/stage-pages.mjs',
  'scripts/verify-pages.mjs',
  'examples/paper-demo.html',
  ...(await files('public')),
  ...(await files('src')),
]
for (const f of await files('docs/research'))
  if (f.endsWith('.json') && !f.includes('/p17/')) inputs.push(f)
const digest = createHash('sha256')
for (const f of inputs.sort()) digest.update(f + '\0' + hash(await readFile(f)) + '\n')
const root = 'dist-pages'
const assets = {}
for (const f of await files(root)) {
  const path = relative(root, f)
  if (path === 'release.json') continue
  assert(
    !/(^|\/)(\.env|\.git|node_modules|artifacts|tmp)(\.|\/|$)|\.(?:map|pem|key)$/i.test(path),
    path,
  )
  const bytes = await readFile(f)
  assert(
    !/sk-[a-zA-Z0-9_-]{20,}|\/Users\/|\/home\/runner\/|DEEPSEEK_API_KEY|RESEARCH_API_KEY|BEGIN [A-Z ]*PRIVATE KEY|github_pat[_]|ghp_\w{20}|file:\/\/\//.test(
      bytes.toString(),
    ),
    'Unexpected sensitive content in ' + path,
  )
  assets[path] = hash(bytes)
}
for (const f of ['index.html', 'pdf-credits.html', '.nojekyll', 'legacy.html']) assert(assets[f])
const originals = Object.keys(assets).filter((f) => f.startsWith('paper-originals/'))
assert.equal(originals.length, 6)
for (const f of originals) assert.equal(f, 'paper-originals/' + assets[f] + '.pdf')
const html = await readFile(root + '/index.html', 'utf8')
const entry = html.match(/src="\/research-kb-demo\/(assets\/index-[\w-]+\.js)"/)?.[1]
assert(entry && assets[entry])
const release = {
  source: digest.digest('hex'),
  entry,
  content: hash(JSON.stringify(assets)),
  files: Object.keys(assets).length,
}
await writeFile(root + '/release.json', JSON.stringify(release, null, 2) + '\n')
console.log('Pages candidate', JSON.stringify(release))
