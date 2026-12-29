// Run each existing browser suite with its own port, retaining the original test settings.
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { resolve } from 'node:path'
const suites = [
  'research',
  'shell',
  'home',
  'knowledge',
  'documents',
  'agent',
  'flow',
  'governance',
  'advanced',
  'execution',
  'workbench',
  'insights',
  'operations',
  'personal',
  'admin',
  'browser',
]
const chosen = process.argv.slice(2)
if (chosen.some((x) => !suites.includes(x))) throw Error('Unknown suite')
const queue = chosen.length ? [...new Set(chosen)] : [...suites]
const root = 'artifacts/platform'
await mkdir(root, { recursive: true })
const results = []
async function run() {
  while (queue.length) {
    const name = queue.shift()
    const port = String(4630 + suites.indexOf(name))
    const config = name === 'browser' ? 'playwright.config.ts' : 'playwright.' + name + '.config.ts'
    const output = createWriteStream(root + '/' + name + '.log')
    const child = spawn(
      process.execPath,
      [
        'node_modules/@playwright/test/cli.js',
        'test',
        '-c',
        config,
        '--output',
        root + '/' + name,
        '--reporter=list,json',
      ],
      {
        env: {
          ...process.env,
          AIS_HOST_NODE: '1',
          AIS_PREVIEW_PORT: port,
          AIS_RESEARCH_TEST_PORT: port,
          PLAYWRIGHT_JSON_OUTPUT_FILE: resolve(root, name + '.json'),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    child.stdout.pipe(output, { end: false })
    child.stderr.pipe(output, { end: false })
    const code = await new Promise((done) => child.on('close', done))
    output.end()
    console.log(name, code === 0 ? 'PASS' : 'FAIL')
    results.push({ name, code })
  }
}
await Promise.all([run(), run()])
await writeFile(root + '/summary.json', JSON.stringify(results, null, 2))
if (results.some((x) => x.code !== 0)) process.exitCode = 1
