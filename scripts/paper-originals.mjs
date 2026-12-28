import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import preset from '../src/domain/researchPreset.json' with { type: 'json' }

// Only the six exact public versions are eligible. Never map a URL to an arbitrary file path.
export async function paperOriginal(
  path,
  res,
  directory = process.env.AIS_PAPER_DIR || 'artifacts/integration',
) {
  const e = preset.editions.find((p) => path === '/paper-originals/' + p.fingerprint + '.pdf')
  try {
    if (e) {
      const bytes = await readFile(join(directory, e.name))
      if (createHash('sha256').update(bytes).digest('hex') === e.fingerprint) {
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, no-store',
        })
        res.end(bytes)
        return
      }
    }
  } catch {
    /* A clean checkout intentionally has no publisher files. */
  }
  res.writeHead(404, { 'Cache-Control': 'no-store' })
  res.end()
}
