// Run against the unpacked distribution in an isolated process. No user settings or credentials.
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { readFile, readdir, access } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const root = resolve(process.argv[2] || '.')
const manifest = JSON.parse(await readFile(root + '/manifest.json', 'utf8'))
const port = Number(process.env.AIS_PREVIEW_PORT || 4397)
const origin = 'http://127.0.0.1:' + port
const options = {
  cwd: root,
  env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', AIS_PREVIEW_PORT: String(port) },
}
const node = root + '/runtime/node'
await access(node)
console.log(
  execFileSync(node, ['scripts/check-bundle.mjs'], { ...options, encoding: 'utf8' }).trim(),
)
for (const f of await readdir(root, { recursive: true, withFileTypes: true })) {
  if (f.isDirectory()) continue
  const name = resolve(f.parentPath, f.name).slice(root.length + 1)
  assert(f.isFile() && (Object.hasOwn(manifest.files, name) || name === 'manifest.json'), name)
  assert(!/(^|\/)(\.env|\.git|node_modules|artifacts|tmp)(\.|\/|$)/.test(name), name)
  if (/\.pdf$/i.test(name)) assert(/^dist\/samples\/(D02|X-v1|X-v2)\.pdf$/.test(name))
}
for (let round = 1; round <= 2; round++) {
  const server = spawn('./启动.command', [], { ...options, stdio: ['ignore', 'pipe', 'inherit'] })
  const exit = once(server, 'exit')
  try {
    const ready = await Promise.race([once(server.stdout, 'data'), exit])
    assert(String(ready[0]).includes(origin + '/knowledge/research'), '本地端口不可用或启动失败')
    const files = Object.keys(manifest.files).filter(
      (f) => f.startsWith('dist/') && !f.includes('/LICENSE'),
    )
    for (const f of files) {
      const r = await fetch(origin + f.slice(4), { redirect: 'error' })
      assert.equal(r.status, 200, f)
      assert.equal(
        createHash('sha256')
          .update(new Uint8Array(await r.arrayBuffer()))
          .digest('hex'),
        manifest.files[f],
        f,
      )
    }
    for (const path of [
      '/home',
      '/knowledge',
      '/knowledge/research',
      '/knowledge/create?template=research',
      '/knowledge/A/home',
      '/agent',
      '/flow',
      '/workbench',
      '/operation/history',
    ]) {
      const r = await fetch(origin + path, { headers: { Accept: 'text/html' } })
      assert.match(r.headers.get('content-security-policy') || '', /connect-src 'self';/)
      assert.equal(await r.text(), await readFile(root + '/dist/index.html', 'utf8'))
    }
    const api = origin + '/api/paper-model'
    assert.equal((await (await fetch(api)).json()).enabled, false)
    const headers = { Origin: origin, 'Content-Type': 'application/json', 'X-Paper-Client': '1' }
    assert.equal((await fetch(api, { method: 'POST', headers, body: '{}' })).status, 503)
    assert.equal(
      (
        await fetch(api, {
          method: 'POST',
          headers: { ...headers, Origin: 'https://example.org' },
          body: '{}',
        })
      ).status,
      403,
    )
    console.log('启动', round, '静态资源', files.length, '单页路由 9，无密钥及跨来源检查通过')
  } finally {
    if (server.exitCode === null) server.kill('SIGTERM')
    await exit
  }
}
