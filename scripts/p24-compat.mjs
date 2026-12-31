#!/usr/bin/env node
// From the integration repo: node scripts/p24-compat.mjs [--require-pages-home]
// Reproduce the reference (stdout only): node scripts/p24-compat.mjs --reference <full-AIS-git-root>
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { posix, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { compileFunction } from 'node:vm'
import { build } from 'esbuild'
import ts from 'typescript'

const commit = '6e247f2070c3b5b46376bf8cac09e438daa78f4b'
const fingerprint = 'ee12f7b716e2d6e7075a98bb0f534377af28394e212b5bfaf1fcf685cc0afba2'
const root = resolve(import.meta.dirname, '..')
const manifest = resolve(root, 'scripts/fixtures/ais-6e247f2.json')
const args = process.argv.slice(2)
const emitting = args[0] === '--reference' && args.length === 2
const strict = args.length === 1 && args[0] === '--require-pages-home'
if (args.length && !emitting && !strict)
  throw Error('Expected --require-pages-home or --reference <full-AIS-git-root>')
const git = (...argv) => execFileSync('git', ['-C', args[1], ...argv])
const original = (path) => git('show', commit + ':' + path)

// Use the actual route table, seeded assignment policies and canEnter used in AppShell.
// The bundle stays in memory. No Vite server, .env files, browser or IndexedDB is involved.
async function inspect(mode) {
  const referencePlugin = {
    name: 'read-original-git-blobs',
    setup(builder) {
      // Resolve the original tree independently of any renamed candidate files.
      builder.onResolve({ filter: /^\./ }, ({ importer, path }) => {
        if (path.endsWith('.vue')) return { external: true, path }
        const file = posix.join(posix.dirname(importer), path)
        return { namespace: 'original', path: posix.extname(file) ? file : file + '.ts' }
      })
      builder.onLoad({ filter: /.*/, namespace: 'original' }, ({ path }) => ({
        contents: original(path),
        loader: path.endsWith('.json') ? 'json' : 'ts',
      }))
    },
  }
  const { outputFiles } = await build({
    stdin: {
      resolveDir: root,
      contents: [
        "export * from './src/app/navigation'",
        "export {routes} from './src/app/routes'",
        "export {seed} from './src/domain/model'",
        "export {prepareDirectory} from './src/domain/directory'",
        "export {assigned} from './src/domain/permissions'",
      ].join('\n'),
    },
    bundle: true,
    format: 'cjs',
    platform: 'node',
    external: ['*.vue', 'lucide-vue-next'],
    define: {
      'import.meta.env.MODE': JSON.stringify(mode),
      'import.meta.env.BASE_URL': JSON.stringify(mode === 'pages' ? '/research-kb-demo/' : '/'),
    },
    plugins: emitting ? [referencePlugin] : [],
    write: false,
  })
  const mod = { exports: {} }
  compileFunction(outputFiles[0].text, ['module', 'require'])(mod, createRequire(import.meta.url))
  const { main, admin, libraryNav, profile, canEnter, seed, prepareDirectory, assigned, routes } =
    mod.exports
  const d = prepareDirectory(seed())
  const entries = [...main, ...admin]
  for (const rows of [routes, entries]) {
    const paths = rows.map((x) => x.path)
    if (new Set(paths).size !== paths.length) throw Error('Duplicate platform path')
  }
  const roles = {}
  for (const role of Object.keys(profile)) {
    const rights = assigned(d, role).flatMap((p) => p.rights)
    const visibility = (rows) =>
      rows.filter((item) => canEnter(role, item.path, rights)).map((x) => x.path)
    roles[role] = [visibility(main), visibility(admin)]
    if (entries.some((e) => canEnter(role, e.path, [])))
      throw Error('Navigation is visible without grants for ' + role)
  }
  const targets = {}
  for (const { path, meta, component, redirect } of routes) {
    const page = component?.toString().match(/import\(["'](.*?\.vue)["']\)/)?.[1]
    const destination =
      typeof redirect === 'function'
        ? redirect({ path, query: { id: 'finance' }, params: { library: 'finance', run: 'demo' } })
        : redirect
    targets[path] = [meta?.menu || '', meta?.layout || '', page || destination || '']
  }
  return {
    main: main.map(({ path, group, label, pageId }) => [path, group, label, pageId]),
    admin: admin.map(({ path, group, label }) => [path, group, label]),
    library: libraryNav.map(([label, suffix]) => [suffix, label]),
    roles,
    targets,
  }
}

// A changed test requires review even when its static counts are unchanged.
function testStats(file, bytes) {
  const ast = ts.createSourceFile(file, bytes.toString(), ts.ScriptTarget.Latest)
  let cases = 0,
    assertions = 0,
    exclusions = 0
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText(ast)
      if (name === 'test' || name === 'it') cases++
      if (name === 'expect') assertions++
      if (/^(test|it|describe)(\.describe)?\.(skip|only|fixme|todo)$/.test(name)) exclusions++
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  return [cases, assertions, exclusions]
}

function reference() {
  const files = {}
  const tree = git('ls-tree', '-r', '-z', commit, '--', 'src', 'tests').toString()
  for (const entry of tree.split('\0').filter(Boolean)) {
    const [info, file] = entry.split('\t')
    const hash = info.split(' ')[2]
    files[file] = file.startsWith('tests/') ? [hash, ...testStats(file, original(file))] : hash
  }
  return files
}
function checkFiles(files, errors) {
  const result = { sourceFiles: 0, changedSources: 0, testFiles: 0, changedTests: [] }
  for (const [path, expected] of Object.entries(files)) {
    const file = resolve(root, path)
    if (path.startsWith('tests/')) result.testFiles++
    else result.sourceFiles++
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) {
      errors.push('Missing: ' + path)
      continue
    }
    const bytes = readFileSync(file)
    if (!bytes.length) errors.push('Empty: ' + path)
    const hash = createHash('sha1')
      .update('blob ' + bytes.length + '\0')
      .update(bytes)
      .digest('hex')
    if (!Array.isArray(expected)) {
      if (hash !== expected) result.changedSources++
      continue
    }
    const [originalHash, cases, assertions, excluded] = expected
    if (hash === originalHash) continue
    const current = testStats(path, bytes)
    result.changedTests.push({ path, original: [cases, assertions, excluded], current })
    if (current[0] < cases || current[1] < assertions || current[2] > excluded)
      errors.push('Reduced tests/assertions or new test exclusions: ' + path)
  }
  return result
}
function checkRoutes(base, current, mode, errors, warnings) {
  const prefix = mode + ': '
  for (const name of ['main', 'admin', 'library']) {
    const paths = new Set(base[name].map((row) => row[0]))
    const retained = current[name].filter((row) => paths.has(row[0]))
    if (!isDeepStrictEqual(retained, base[name]))
      errors.push(prefix + name + ' entries removed, reordered or changed')
  }
  const oldPaths = new Set([...base.main, ...base.admin].map((x) => x[0]))
  for (const [role, allowed] of Object.entries(base.roles)) {
    const actual = current.roles[role]?.map((rows) => rows.filter((path) => oldPaths.has(path)))
    if (!isDeepStrictEqual(allowed, actual)) errors.push(prefix + 'changed access: ' + role)
  }
  for (const [path, contract] of Object.entries(base.targets)) {
    const actual = current.targets[path]
    if (isDeepStrictEqual(actual, contract)) continue
    if (
      !strict &&
      mode === 'pages' &&
      path === '/' &&
      isDeepStrictEqual(actual, ['', '', '/agent/research-papers/chat'])
    ) {
      warnings.push('P25: Pages still opens /agent/research-papers/chat instead of /home')
    } else errors.push(prefix + 'changed route or target: ' + path)
  }
}

if (emitting) {
  const snapshot = { commit, files: reference(), navigation: await inspect('production') }
  const { format } = await import('prettier')
  process.stdout.write(await format(JSON.stringify(snapshot), { parser: 'json', printWidth: 100 }))
} else {
  const snapshot = JSON.parse(readFileSync(manifest, 'utf8'))
  const digest = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')
  if (snapshot.commit !== commit || digest !== fingerprint)
    throw Error('Unexpected baseline contents. Rebuild from the full AIS Git reference.')
  const { files, navigation: base } = snapshot
  const errors = [],
    warnings = []
  const inventory = checkFiles(files, errors)
  const modes = {}
  for (const mode of ['production', 'pages']) {
    const current = await inspect(mode)
    checkRoutes(base, current, mode, errors, warnings)
    modes[mode] = {
      entry: current.targets['/']?.[2],
      routes: Object.keys(current.targets).length,
      main: current.main.length,
      admin: current.admin.length,
      roles: Object.fromEntries(
        Object.entries(current.roles).map(([role, [main, admin]]) => [
          role,
          { main: main.length, admin: admin.length },
        ]),
      ),
    }
  }
  console.log(
    JSON.stringify(
      {
        commit,
        ...inventory,
        referenceRoutes: Object.keys(base.targets).length,
        referenceRoles: Object.fromEntries(
          Object.entries(base.roles).map(([k, [main, admin]]) => [
            k,
            { main: main.length, admin: admin.length },
          ]),
        ),
        modes,
        warnings,
        errors,
      },
      null,
      2,
    ),
  )
  if (errors.length) process.exitCode = 1
}
