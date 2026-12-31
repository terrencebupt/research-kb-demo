// node scripts/p24-data.mjs [path-to-original-AIS-git-checkout]
// Compare production data handlers on synthetic, in-memory inputs only.
// The browser's transaction/version-change semantics are tested separately in M2V05.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileFunction } from 'node:vm'
import { build } from 'esbuild'
import * as fflate from 'fflate'

const root = fileURLToPath(new URL('../', import.meta.url))
const baseline = resolve(process.argv[2] || resolve(root, '../../..'))
const original = '6e247f2070c3b5b46376bf8cac09e438daa78f4b'
const p23Commit = '50d61a1963bd8d3e560a5e80fd9ddbf25afcda6b'
function loadOriginal(repository, ref) {
  try {
    const archive = execFileSync(
      'git',
      [
        '-C',
        repository,
        'archive',
        '--format=zip',
        ref,
        'src',
        'docs/reference/02f-samples.json',
        ...(ref === original ? [] : ['docs/research/*.json', 'research/*.mjs']),
      ],
      { maxBuffer: 24 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    return fflate.unzipSync(archive)
  } catch {
    if (ref === p23Commit) throw Error('需要包含 P23 提交 50d61a1 的本地科研仓库')
    throw Error(
      '缺少完整版 AIS 对照仓库或 6e247f2。请运行 node scripts/p24-data.mjs <含该提交的 AIS 仓库路径>',
    )
  }
}
const old = loadOriginal(baseline, original)
const p23 = loadOriginal(root, p23Commit)
const entry = [
  'export { transact, dbName } from "./infra/database"',
  'export { roles } from "./domain/model"',
  'export { kbView } from "./domain/knowledge"',
  'export { applyDocument, processDue, readable, contentFor } from "./application/documents"',
  'export { applyAgent } from "./application/agents"',
  'export { agentView, finishAnswers } from "./application/agentAnswers"',
  'export { operationView } from "./application/operations"',
].join('\n')

// Resolve only application modules. Never use a newer file to fill a missing baseline source.
async function compile(archive, mode = 'production') {
  const out = await build({
    stdin: {
      contents:
        archive === old
          ? entry
          : entry +
            `
export {workspace, publishSet, startTask, stepTask, readReport} from './application/evaluations'
export {sampleCases, datasetKey} from './domain/evaluations'`,
      sourcefile: 'src/p24.ts',
      loader: 'ts',
    },
    write: false,
    format: 'cjs',
    platform: 'node',
    bundle: true,
    target: 'node24',
    define: {
      'import.meta.env.MODE': JSON.stringify(mode),
      'import.meta.env.BASE_URL': JSON.stringify(mode === 'pages' ? '/research-kb-demo/' : '/'),
    },
    plugins: [
      {
        name: 'ais-source',
        setup(builder) {
          builder.onResolve({ filter: /^\./ }, ({ importer, path }) => {
            const from = importer ? posix.dirname(importer) : 'src'
            const file = posix.join(from, /\.(json|ts|mjs)$/.test(path) ? path : path + '.ts')
            assert(
              file.startsWith('src/') ||
                file === 'docs/reference/02f-samples.json' ||
                (archive !== old &&
                  (file.startsWith('docs/research/') || file.startsWith('research/'))),
              file,
            )
            return { path: file, namespace: 'ais' }
          })
          builder.onLoad({ filter: /.*/, namespace: 'ais' }, async ({ path }) => ({
            contents:
              archive === old
                ? fflate.strFromU8(assertSource(archive, path))
                : await readFile(resolve(root, path), 'utf8'),
            loader: path.endsWith('.json') ? 'json' : 'ts',
          }))
        },
      },
    ],
    external: ['idb', 'fflate'],
  })
  const load = compileFunction(out.outputFiles[0].text, [
    'module',
    'require',
    'IDBKeyRange',
    'fetch',
  ])
  return (store) => {
    const mod = { exports: {} }
    load(
      mod,
      (name) => {
        if (name === 'fflate') return fflate
        assert.equal(name, 'idb')
        return store
      },
      {
        bound: (prefix, through) => {
          assert.deepEqual(through, [...prefix, []])
          return prefix
        },
      },
      () => {
        throw Error('禁止联网')
      },
    )
    return mod.exports
  }
}
function assertSource(files, path) {
  assert.ok(files[path], '完整版源文件缺失 ' + path)
  return files[path]
}

// Minimal adapter for the exact read/write and chunk-prefix operations used here.
function memory() {
  const databases = new Map()
  async function openDB(name, version, { upgrade }) {
    const saved = databases.get(name)
    const prior = saved?.version ?? 0
    assert(prior <= version)
    const tables = structuredClone(saved?.tables ?? new Map())
    function transaction(keys, mode) {
      let aborted = false
      return {
        done: Promise.resolve(),
        abort() {
          aborted = true
        },
        get aborted() {
          return aborted
        },
        objectStore(n) {
          const table = tables.get(n)
          assert(table && keys.includes(n), n)
          const id = JSON.stringify
          const put = async (value, key) => {
            assert.equal(mode, 'readwrite')
            table.set(id(key), structuredClone(value))
          }
          return {
            put,
            add(value, key) {
              assert(!table.has(id(key)))
              return put(value, key)
            },
            async get(key) {
              return structuredClone(table.get(id(key)))
            },
            async getAll(prefix) {
              const matches = [...table].filter(([key]) =>
                prefix.every((v, i) => JSON.parse(key)[i] === v),
              )
              return structuredClone(matches.map(([, value]) => value))
            },
          }
        },
      }
    }
    const db = {
      objectStoreNames: { contains: (n) => tables.has(n) },
      createObjectStore(n) {
        tables.set(n, new Map())
      },
      transaction,
    }
    if (prior < version) {
      const tx = transaction(['meta'], 'readwrite')
      upgrade(db, prior, version, tx)
      await tx.done
      assert(!tx.aborted, '升级中止')
    }
    databases.set(name, { version, tables })
    return db
  }
  return { databases, openDB }
}

const text = 'P24 隔离样本，归档申请须保留回执。'
async function exerciseOldApp(api) {
  return api.transact('readwrite', async (m, t) => {
    m.title = 'P24 测试工作区'
    m.revision = 24
    const app = 'G',
      turn = 'p24-fixture'
    const now = Date.now()
    api.applyAgent(
      m,
      'b',
      { op: 'send', id: app, channel: '站内', thread: 'p24', turn, question: '本次归档要交什么？' },
      now,
    )
    await api.finishAnswers(m, t, now + 1100)
    api.applyAgent(
      m,
      'b',
      { op: 'rate', id: app, turn, positive: true, categories: [], note: '', revision: 0 },
      now + 2000,
    )
    const library = m.knowledge.libraries.find((l) => l.id === 'A')
    const file = new File([text], 'P24.txt', { type: 'text/plain' })
    await api.applyDocument(m, t, 'a', {
      library: 'A',
      revision: library.revision,
      intent: {
        op: 'upload',
        parent: '0',
        files: [
          {
            name: 'P24 测试材料',
            path: [],
            file,
            text,
            parts: [{ text, page: 1 }],
            start: '',
            end: '',
            note: '',
          },
        ],
      },
    })
    const item = library.items.find((i) => i.versions?.at(-1)?.filename === file.name)
    for (let step = 1; step <= 8 && !item.published; step++)
      await api.processDue(m, t, Date.now() + step * 1500)
    assert.equal(item.published, 1)
    return item.id
  })
}

const [originalApp, currentApp, pagesApp, p23App] = await Promise.all([
  compile(old),
  compile(),
  compile(null, 'pages'),
  compile(p23),
])
const db = memory()
const originalApi = originalApp(db)
const docId = await exerciseOldApp(originalApi)
const name = originalApi.dbName
const history = structuredClone(db.databases.get(name))
assert.equal(history.version, 2)
const previous = history.tables.get('meta').get(JSON.stringify('active'))
const oldTurn = previous.agents.find((a) => a.id === 'G').turns.find((t) => t.id === 'p24-fixture')
assert.ok(oldTurn.answerId && oldTurn.sources.length && oldTurn.feedback.id)
const byRole = (api, m) =>
  Object.keys(api.roles).map((who) => [
    who,
    api
      .kbView(m.knowledge, who)
      .libraries.map((l) => [l.id, l.level, l.items.map((i) => [i.id, i.access])]),
  ])
// Directory rights are linked during transact, not copied by structuredClone.
const readRoles = (api) => api.transact('readonly', async (m) => byRole(api, m))
const expected = await readRoles(originalApi)
assert.equal(expected.length, 7)
const disabledDb = memory()
const disabledCopy = structuredClone(history)
disabledCopy.tables
  .get('meta')
  .get(JSON.stringify('active'))
  .directory.people.find((x) => x.id === 'b').enabled = false
disabledDb.databases.set(name, disabledCopy)
const disabledRoles = await readRoles(originalApp(disabledDb))
assert.ok(expected.find(([r]) => r === 'b')[1].length > 0)
assert.equal(disabledRoles.find(([r]) => r === 'b')[1].length, 0)
assert.deepEqual(await readRoles(currentApp(disabledDb)), disabledRoles)

async function verify(api) {
  assert.equal(api.dbName, name)
  await api.transact('readwrite', async (m, t) => {
    for (const k of [
      'title',
      'epoch',
      'revision',
      'sessions',
      'workspace',
      'directory',
      'knowledge',
    ])
      assert.deepEqual(m[k], previous[k], k)
    assert.deepEqual(byRole(api, m), expected)
    const { l, i, v } = api.readable(m, 'a', 'A', docId, 1, true)
    const content = await api.contentFor(m, t, l, i, v)
    assert.equal(await content.blob.text(), text)
    assert.equal(content.text, text)
    assert.deepEqual(content.parts, [{ text, page: 1 }])
    api.readable(m, 'b', 'A', docId, 1, false)
    assert.throws(() => api.readable(m, 'b', 'A', docId, 1, true), /来源版本暂不可访问/)
    for (const r of ['qa', 'outside'])
      assert.throws(() => api.readable(m, r, 'A', docId, 1, false), /来源版本暂不可访问/)
    const read = () =>
      api
        .agentView(m, 'b')
        .find((a) => a.id === 'G')
        .turns.find((t) => t.id === oldTurn.id)
    assert.equal(read().answer, oldTurn.answer)
    assert.deepEqual(read().sources, oldTurn.sources)
    const row = api.operationView(m, 'a').rows.find((r) => r.answerId === oldTurn.answerId)
    assert.deepEqual(row.feedback, oldTurn.feedback)
    assert.throws(() => api.operationView(m, 'b'))
    const grants = m.knowledge.libraries.find((l) => l.id === 'A').grants
    grants.b = 0
    assert.throws(() => api.readable(m, 'b', 'A', docId, 1, false), /来源版本暂不可访问/)
    assert.equal(read().sources.length, 0)
    assert.notEqual(read().answer, oldTurn.answer)
    delete grants.b
    assert.deepEqual(read().sources, oldTurn.sources)
  })
}
await verify(currentApp(db))
await verify(currentApp(db))

// Generate a genuine old-format report with P23, then hand only its saved tables to the candidate.
const reportsDb = memory()
reportsDb.databases.set(name, structuredClone(history))
const ctx = {
  role: 'a',
  epoch: previous.epoch,
  session: previous.sessions.a.revision,
  generation: previous.directory.changes.a,
}
const local = p23App(reportsDb)
const dataset = await local.publishSet(ctx, {
  name: '出行制度',
  library: 'A',
  rows: local.sampleCases,
})
const target = (await local.workspace(ctx)).targets.find(
  (t) => t.app && t.library === dataset.library,
)
const settings = {
  target,
  dataset: local.datasetKey(dataset),
  rules: ['检索', '回答', '引用'],
  remote: false,
  mode: '重新执行',
}
let run = await local.startTask(ctx, settings, 'p23-report-fixture')
for (let i = 0; i < run.rows.length && run.state === '运行中'; i++)
  run = await local.stepTask(ctx, run.id, run.revision)
assert.ok(run.rows.length && ['已完成', '待评审'].includes(run.state))
const report = await local.readReport(ctx, run.id)
assert.equal(report.current.task.id, 'p23-report-fixture')
assert.deepEqual(report.current.task.rows, run.rows)
assert.deepEqual(
  run.rows.map((r) => r.status),
  ['通过', '通过', '通过'],
)
const reportsBackup = structuredClone(reportsDb.databases.get(name))
const reportUpgrade = memory()
reportUpgrade.databases.set(name, structuredClone(reportsBackup))
const migrated = currentApp(reportUpgrade)
assert.deepEqual((await migrated.readReport(ctx, run.id)).current, report.current)
await migrated.transact('readwrite', async (m) => {
  assert.equal(m.title, previous.title)
})

const fresh = currentApp(memory())
await fresh.transact('readwrite', async (m) => {
  assert.notEqual(m.epoch, previous.epoch)
  assert.deepEqual(
    byRole(fresh, m).map(([k]) => k),
    Object.keys(originalApi.roles),
  )
  assert(m.knowledge.libraries.some((l) => l.id === 'A' && !l.research))
})
const pages = pagesApp(db)
assert.notEqual(pages.dbName, name)
await pages.transact('readwrite', async (m) => {
  assert.notEqual(m.epoch, previous.epoch)
  assert.notEqual(m.title, previous.title)
  m.title = '隔离静态工作区'
})
await verify(currentApp(db))
assert.deepEqual((await currentApp(reportUpgrade).readReport(ctx, run.id)).current, report.current)

const prior = memory()
prior.databases.set(name, {
  version: 1,
  tables: new Map([
    [
      'meta',
      new Map([
        [JSON.stringify('active'), { title: 'v1 隔离样本', revision: 3, epoch: 'v1-fixture' }],
      ]),
    ],
  ]),
})
await currentApp(prior).transact('readwrite', async (m) => {
  assert.equal(m.title, 'v1 隔离样本')
  assert.equal(m.epoch, 'v1-fixture')
  assert.equal(m.revision, 3)
  assert.ok(m.sessions.a.active && m.knowledge.libraries.length > 0)
})
assert.equal(prior.databases.get(name).version, 2)
const broken = memory()
broken.databases.set(name, { version: 1, tables: new Map([['meta', new Map()]]) })
await assert.rejects(
  currentApp(broken).transact('readonly', async () => {}),
  /升级中止/,
)
assert.equal(broken.databases.get(name).version, 1)
console.log(
  JSON.stringify(
    {
      status: 'PASS',
      adapter: 'memory only',
      original,
      p23Commit,
      grants: {
        roles: expected.length,
        readerLibraries: expected.find(([r]) => r === 'b')[1].length,
        disabledReaderLibraries: 0,
      },
      sample: {
        library: 'A',
        docId,
        file: 'P24.txt',
        app: 'G',
        thread: 'p24',
        turn: oldTurn.id,
        answer: oldTurn.answerId,
        feedback: oldTurn.feedback.id,
      },
      p23: {
        dataset: dataset.id,
        version: dataset.version,
        run: run.id,
        rows: run.rows.map((r) => [r.id, r.status]),
      },
      scenarios: [
        'fresh',
        'legacy documents and citations',
        'feedback',
        'revocation',
        'disabled account',
        'P23 report reopen',
        'Pages split',
        'v1 to v2',
        'invalid v1 abort',
      ],
    },
    null,
    2,
  ),
)
