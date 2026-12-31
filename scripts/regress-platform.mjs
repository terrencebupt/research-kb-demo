// Run each existing browser suite with its own port, retaining the original test settings.
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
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
// Home now installs the public library in every suite, including the original platform suites.
if (
  process.env.GITHUB_ACTIONS === 'true' &&
  process.env.AIS_PAPER_DIR === 'artifacts/integration'
) {
  await import('./fetch-originals.mjs')
}
// Run the loopback HTTP suite alongside the research UI on the same runner.
// Keep the browser results even when a server assertion fails.
if (queue.includes('research')) {
  const name = 'research-server'
  const result = spawnSync(process.execPath, ['--test', 'research/tests/*.test.mjs'], {
    encoding: 'utf8',
  })
  await writeFile(root + '/' + name + '.log', [result.stdout, result.stderr, result.error].join(''))
  console.log(name, result.status === 0 ? 'PASS' : 'FAIL')
  results.push({ name, code: result.status ?? 1 })
}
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
    const report = await readFile(resolve(root, name + '.json'), 'utf8')
      .then(JSON.parse)
      .catch(() => null)
    if (report) {
      const { expected, unexpected, skipped, flaky } = report.stats
      console.log('P32_TOTAL', name, expected, unexpected, skipped, flaky)
      function inspect(s) {
        for (const spec of s.specs || [])
          for (const t of spec.tests) {
            const problem = t.results.at(-1)?.error
            if (!problem) continue
            const location = problem.stack
              ?.split('\n')
              .find((l) => l.includes('/tests/'))
              ?.split('/tests/')
              .at(-1)
            console.log(
              'P32_FAIL',
              name,
              spec.file,
              spec.line,
              location || '',
              problem.message
                ?.replace(/\u001b\[[0-9;]*m/g, '')
                .replace(/\s+/g, ' ')
                .slice(0, 460),
            )
          }
        for (const sub of s.suites || []) inspect(sub)
      }
      inspect(report)
    }
    results.push({ name, code })
  }
}
await Promise.all([run(), run()])
await writeFile(root + '/summary.json', JSON.stringify(results, null, 2))
if (results.some((x) => x.code !== 0)) process.exitCode = 1
