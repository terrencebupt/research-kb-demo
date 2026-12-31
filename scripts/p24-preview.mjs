// Offline comparison of two prebuilt AIS snapshots. Start from the integration repo.
// Only generated static files are served. No model proxy or database reset endpoint.
import { createServer } from 'node:http'
import { readFile, realpath } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const base = resolve(
  process.argv[2] || fileURLToPath(new URL('../tmp/p24-local/', import.meta.url)),
)
const folder = async (path) => {
  const dir = await realpath(resolve(base, path))
  const html = await readFile(resolve(dir, 'index.html'), 'utf8')
  if (!html.includes('id="app"') || !html.includes('/assets/index-'))
    throw Error('非 AIS 构建目录 ' + dir)
  return dir + sep
}
const [original, candidate, pages] = await Promise.all(
  ['original/dist', 'candidate/dist', 'candidate/dist-pages'].map(folder),
)
if (new Set([original, candidate, pages]).size !== 3) throw Error('三个构建须分别存放')
const types = new Map(
  Object.entries({
    '.html': 'text/html;charset=utf-8',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.css': 'text/css',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.ttf': 'font/ttf',
    '.pdf': 'application/pdf',
    '.bcmap': 'application/octet-stream',
    '.pfb': 'application/octet-stream',
    '.json': 'application/json',
    '.txt': 'text/plain',
    '.wasm': 'application/wasm',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }),
)
let upgraded = false
function serve(isControl) {
  const host = '127.0.0.1'
  const server = createServer(async (req, res) => {
    try {
      const authority = host + ':' + server.address().port
      if (!['GET', 'HEAD'].includes(req.method) || req.headers.host !== authority) throw Error()
      const path = decodeURIComponent(new URL(req.url, 'http://' + authority).pathname)
      if (
        path.includes('\\') ||
        path.split('/').some((part) => part.startsWith('.')) ||
        path.startsWith('/api/')
      )
        throw Error()
      const isPages = !isControl && path.startsWith('/research-kb-demo/')
      const url = isPages ? path.slice('/research-kb-demo'.length) : path
      const root = isPages ? pages : isControl && !upgraded ? original : candidate
      const html = !extname(url) && req.headers.accept?.includes('text/html')
      const file = await realpath(resolve(root, html ? 'index.html' : '.' + url))
      const mime = types.get(extname(file))
      if (!file.startsWith(root) || !mime) throw Error()
      const bytes = await readFile(file)
      res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': 'no-store',
        'Content-Security-Policy':
          "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; object-src 'none'; font-src 'self' data:",
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(req.method === 'HEAD' ? null : bytes)
    } catch {
      res.writeHead(404).end('404')
    }
  })
  server.listen(0, host, () => {
    const origin = 'http://' + host + ':' + server.address().port + '/'
    console.log(isControl ? 'original' : 'candidate', origin)
    if (!isControl) console.log('pages', origin + 'research-kb-demo/')
  })
  return server
}
const servers = [serve(true), serve(false)]
const input = createInterface({ input: process.stdin })
console.log(
  '仅使用新建的隔离浏览器窗口。输入 upgrade 切换原版资源，刷新原页检验历史数据。输入 quit 关闭。',
)
input.on('line', (line) => {
  if (line.trim() === 'upgrade') {
    upgraded = true
    console.log('原版测试地址已切换到候选版，请刷新原页。')
  } else if (line.trim() === 'quit') input.close()
})
input.on('close', () => {
  for (const server of servers) server.close()
})
