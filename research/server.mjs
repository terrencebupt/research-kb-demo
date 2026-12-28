import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { config, infer, ServiceError } from './model.mjs'

const file = new URL('../research-dist/index.html', import.meta.url)
export function createResearchServer({ settings = config, transport, timeout } = {}) {
  let active = 0
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    )
    res.setHeader('Referrer-Policy', 'no-referrer')
    const json = (code, value) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(value))
    }
    try {
      const { port } = server.address(),
        host = req.headers.host
      if (!['127.0.0.1:' + port, 'localhost:' + port].includes(host))
        throw new ServiceError('host', 403)
      if (req.method === 'GET' && ['/', '/index.html'].includes(req.url)) {
        const html = await readFile(file)
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end(html)
        return
      }
      if (req.method === 'GET' && req.url === '/api/status') {
        const { enabled, model, hostname } = settings()
        return json(200, { enabled, model, hostname })
      }
      if (req.method !== 'POST' || req.url !== '/api/ask') return json(404, { error: 'not_found' })
      if (
        req.headers.origin !== 'http://' + host ||
        req.headers['content-type']?.split(';')[0] !== 'application/json' ||
        req.headers['x-research-client'] !== '1'
      )
        throw new ServiceError('origin', 403)
      const bytes = []
      let length = 0
      for await (const part of req) {
        length += part.length
        if (length > 8192) throw new ServiceError('input', 413)
        bytes.push(part)
      }
      let input
      try {
        input = JSON.parse(Buffer.concat(bytes).toString())
      } catch {
        throw new ServiceError('input', 400)
      }
      if (active >= 3) throw new ServiceError('limit', 429)
      active++
      const ctrl = new AbortController()
      res.on('close', () => {
        if (!res.writableEnded) ctrl.abort()
      })
      try {
        const result = await infer(input, settings(), {
          transport,
          timeout,
          signal: ctrl.signal,
          variant: 'guided',
        })
        if (!res.destroyed) json(200, result)
      } finally {
        active--
      }
    } catch (e) {
      if (!res.destroyed)
        json(e instanceof ServiceError ? e.status : 500, {
          error: e instanceof ServiceError ? e.message : 'internal',
          rawAction: e instanceof ServiceError ? e.rawAction : undefined,
        })
    }
  })
  return server
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.RESEARCH_PORT || 5188)
  const srv = createResearchServer()
  srv.on('error', (err) => {
    console.error('科研服务启动失败', err.code)
    process.exitCode = 1
  })
  srv.listen(port, '127.0.0.1', () => {
    const url = 'http://127.0.0.1:' + srv.address().port
    console.log('科研知识库  ' + url)
    if (process.platform === 'darwin' && process.argv.includes('--open')) {
      execFile('/usr/bin/open', [url], (error) => {
        if (error) console.warn('请在浏览器打开上方链接。')
      })
    }
    try {
      console.log(
        config().enabled
          ? '已配置模型，在页面选择模型模式后调用。'
          : '当前为本地模式。配置 .env.research.local 后，在页面刷新模型状态。',
      )
    } catch {
      console.log('模型配置有误。本地演示仍可使用。')
    }
  })
}
