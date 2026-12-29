// Retrieve only known public files. Keep all user-provided files intact.
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import preset from '../src/domain/researchPreset.json' with { type: 'json' }
const root = 'artifacts/integration'
const base = 'https://terrencebupt.github.io/research-kb-demo/paper-originals/'
await mkdir(root, { recursive: true })
for (const e of preset.editions) {
  if (!/^[a-zA-Z0-9.-]+\.pdf$/.test(e.name) || !/^[a-f0-9]{64}$/.test(e.fingerprint))
    throw Error('Invalid metadata')
  const path = root + '/' + e.name
  const current = await readFile(path).catch((err) => {
    if (err.code !== 'ENOENT') throw err
  })
  let bytes = current
  if (!bytes) {
    const res = await fetch(base + e.fingerprint + '.pdf', { signal: AbortSignal.timeout(60000) })
    if (!res.ok || !res.headers.get('content-type')?.includes('application/pdf'))
      throw Error(e.id + ' HTTP ' + res.status)
    bytes = Buffer.from(await res.arrayBuffer())
  }
  if (createHash('sha256').update(bytes).digest('hex') !== e.fingerprint)
    throw Error('Original mismatch: ' + e.name)
  if (!current) await writeFile(path, bytes, { flag: 'wx' })
  console.log(e.id, 'SHA-256 OK', bytes.length)
}
