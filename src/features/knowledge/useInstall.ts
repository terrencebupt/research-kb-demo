import { computed, ref } from 'vue'
import { useSession } from '../../application/session'
import { papers } from '../../domain/paperManifest'
import { assetPath } from '../../infra/paths'
import { checkOriginal } from '../../domain/paperEvidence'

export async function publicPDF(id: string) {
  const p = papers.find((p) => p.id === id)
  if (!p) throw Error('原件不在当前清单')
  const response = await fetch(assetPath('/paper-originals/' + p.fingerprint + '.pdf'), {
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) throw Error('未找到原件，请补齐本地 PDF 后重试')
  const blob = await checkOriginal(await response.blob(), p.fingerprint)
  return new File([blob], p.name, { type: 'application/pdf' })
}

const running = ref(''),
  failure = ref('')
export function useInstall() {
  const s = useSession()
  const job = computed(() => s.data?.installation)
  const library = computed(() =>
    s.data?.knowledge.libraries.find((l) => l.id === job.value?.library),
  )
  const folder = computed(() =>
    library.value ? '/knowledge/' + library.value.id + '/0/folder' : '/knowledge',
  )
  const ask = computed(() => '/knowledge/assistant?library=' + library.value?.id)
  const label = computed(() => {
    const j = job.value
    if (!j) return ''
    const failed = j.files.filter((f) => f.error || f.status === '处理失败').length
    return (
      '已发布 ' +
      j.ready +
      ' / ' +
      j.files.length +
      ' 份' +
      (failed
        ? ' · ' + failed + ' 份待核验'
        : running.value
          ? ' · 导入中'
          : j.files.some((f) => !f.item)
            ? ' · 待导入'
            : '')
    )
  })
  async function install(retry?: string) {
    const ctx = s.data?.context
    if (!ctx || !job.value || running.value) return
    const active = () =>
      s.role === ctx.role &&
      s.data?.context.epoch === ctx.epoch &&
      s.data.context.session === ctx.session &&
      !!job.value
    running.value = '准备导入'
    failure.value = ''
    try {
      if (!job.value.library) await s.submitPaper(ctx, { op: 'start' })
      if (!active() || !library.value) return
      const libraryId = library.value.id
      for (const p of job.value.files) {
        if (!active() || library.value?.id !== libraryId) return
        if (p.item || (retry ? p.id !== retry : !!p.error)) continue
        running.value = p.name
        const config = library.value.config
        const command = {
          library: libraryId,
          id: p.id,
          attempt: p.attempt,
          config: JSON.stringify(config),
        }
        try {
          const file = await publicPDF(p.id)
          const { prepare } = await import('./prepare')
          const { paper, text, parts } = await prepare(file, config, true)
          if (!active()) return
          await s.submitPaper(ctx, {
            ...command,
            op: 'store',
            file: {
              file,
              name: p.name,
              path: [],
              start: '',
              end: '',
              note: '',
              paper,
              text,
              parts,
            },
          })
        } catch (e) {
          if (!active()) return
          await s.submitPaper(ctx, {
            ...command,
            op: 'fail',
            error: e instanceof Error ? e.message : '原件导入失败',
          })
        }
      }
    } catch (e) {
      if (active()) failure.value = e instanceof Error ? e.message : '入库中断，请重试'
    } finally {
      running.value = ''
    }
  }
  return { job, library, folder, ask, label, running, failure, install }
}
