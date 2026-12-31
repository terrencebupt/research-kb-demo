import { execFileSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { verify, root } from './acceptance.mjs'
import target from './target.json' with { type: 'json' }
await mkdir('artifacts/online', { recursive: true })
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit' })
run('npm', 'run', 'build:pages')
run('node', 'scripts/stage-pages.mjs')
run('node', 'scripts/verify-pages.mjs')
const release = JSON.parse(await readFile('dist-pages/release.json', 'utf8'))
process.env.AIS_PAGES_TEST_URL = root
process.env.PW_CHANNEL = 'headless-shell'
if (!target.expected) process.env.AIS_PAGES_PREVIEW = '1'
await verify(release, target)
run(
  'node',
  'node_modules/@playwright/test/cli.js',
  'test',
  '-c',
  'playwright.research.config.ts',
  'p32.spec.ts',
  '--reporter=list',
  '--output=artifacts/online/tests',
)
