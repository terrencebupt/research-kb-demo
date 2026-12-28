import { defineConfig } from 'vite'
import { cp } from 'node:fs/promises'
import vue from '@vitejs/plugin-vue'
export default defineConfig({
  plugins: [
    vue(),
    {
      name: 'paper-model',
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (req.url?.startsWith('/paper-originals/')) {
            const { paperOriginal } = await import('./scripts/paper-originals.mjs')
            return paperOriginal(req.url, res)
          }
          if (req.url !== '/api/paper-model') return next()
          try {
            const { paperModel } = await import('./scripts/paper-model.mjs')
            await paperModel(req, res)
          } catch {
            res.statusCode = 503
            res.end()
          }
        })
      },
    },
    {
      name: 'offline-pdf-resources',
      apply: 'build',
      async writeBundle({ dir }) {
        if (!dir) return
        await Promise.all(
          ['cmaps', 'standard_fonts'].map((folder) =>
            cp('node_modules/pdfjs-dist/' + folder, dir + '/assets/pdf/' + folder, {
              recursive: true,
            }),
          ),
        )
      },
    },
  ],
  build: { target: 'es2022' },
  server: { strictPort: true },
})
