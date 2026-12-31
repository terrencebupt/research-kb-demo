import { regressionSet } from '../domain/paperTurnRecord'
import { stale } from '../domain/advanced'
import { draft, libraryLevel, available, effective, type LibraryView } from '../domain/knowledge'
import { applyKnowledge } from '../domain/knowledgeCommands'
import { catalog, system } from '../domain/system'
import { beijing, published, type Upload } from '../domain/documents'
import { authorized } from '../domain/permissions'
import { papers } from '../domain/paperManifest'
import { presetName } from '../domain/paperSources'
import type { Meta, Role } from '../domain/model'
import type { WriteTable } from '../infra/database'
import { applyDocument } from './documents'
import { applyAgent } from './agents'

type Slot = { attempt: number; at: string; error?: string; item?: string }
export type Install = { library: string; slots: Record<string, Slot>; additions?: number }
export type InstallCommand =
  | { op: 'start' }
  | {
      op: 'store' | 'fail'
      library: string
      id: string
      attempt: number
      config: string
      file?: Upload
      error?: string
    }

export function installation(m: Meta, role: Role, libraries: LibraryView[]) {
  if (role !== 'a' || !authorized(m.directory!, role, 'knowledge', '读取正文', 'library')) return
  const job = m.paperInstall
  const l = libraries.find((l) => l.id === job?.library)
  if (job && (!l || !l.research || l.state !== '使用中' || l.level < 5)) return
  const files = papers.map((p) => {
    const slot = job?.slots[p.id]
    const item = l?.items.find((i) => i.id === slot?.item)
    const v = item && published(item)
    const live = !!(
      l &&
      item &&
      available(l, item) &&
      !stale(l, item) &&
      v?.publishedAt &&
      effective(v) &&
      v.stage === '处理完成'
    )
    return {
      ...p,
      attempt: slot?.attempt ?? 0,
      error: slot?.error,
      item: slot?.item,
      live,
      status: slot?.error
        ? '待核验'
        : !slot?.item
          ? '待导入'
          : !l || !item || !available(l, item)
            ? '已移出范围'
            : live
              ? '已发布'
              : item.process,
    }
  })
  return {
    library: job?.library,
    additions: job?.additions ?? 0,
    files,
    ready: files.filter((f) => f.live).length,
  }
}

// One command = one IndexedDB transaction. Never fetch/parse while holding the write lock.
export async function installPaper(m: Meta, t: WriteTable, role: Role, x: InstallCommand) {
  if (role !== 'a' || !authorized(m.directory!, role, 'knowledge', '读取正文', 'library'))
    throw Error('无建库权限')
  const at = beijing()
  if (x.op === 'start') {
    if (m.paperInstall) return '已建立导入任务'
    const d = draft(),
      id = crypto.randomUUID(),
      options = catalog(system(m))
    d.name = presetName
    let suffix = 1
    while (m.knowledge.libraries.some((l) => l.name === d.name))
      d.name = presetName + '（导入 ' + suffix++ + '）'
    d.intro = '穿心莲提取物、四药联合 · 公开原件与版本核验'
    d.research = true
    d.grants = { editor: 4, b: 2, qa: 1 }
    // The published six-PDF reference uses page-local 500-character chunks without overlap.
    d.config = { ...d.config!, strategy: options.defaultStrategy, length: 500, overlap: 0 }
    applyKnowledge(
      m.knowledge,
      role,
      { op: 'create', id, draft: d },
      at.replace('T', ' '),
      options,
      system(m).limit,
    )
    m.paperInstall = { library: id, slots: {} }
    // The installed demo includes its published benchmark, never answers or PDFs.
    const index = [m.epoch, 'evaluations', role, 'index']
    const book = (await t('meta').get(index)) ?? { datasets: [], tasks: [] }
    book.datasets.push(regressionSet(id))
    await t('meta').put(book, index)
    if (authorized(m.directory!, role, 'agent', '查看', 'agent')) {
      applyAgent(m, role, { op: 'paperAssistant', id: crypto.randomUUID(), library: id })
    }
  } else {
    const job = m.paperInstall
    const l = m.knowledge.libraries.find((l) => l.id === x.library)
    const p = papers.find((p) => p.id === x.id)
    if (
      !job ||
      job.library !== x.library ||
      !l?.research ||
      !p ||
      l.state !== '使用中' ||
      libraryLevel(l, role) < 5
    )
      throw Error('示范库不可用')
    const prev = job.slots[p.id]
    if (prev?.item || (prev?.attempt ?? 0) !== x.attempt) return '该文件已处理'
    const slot: Slot = { attempt: x.attempt + 1, at }
    if (x.op === 'fail') slot.error = (x.error || '导入失败').slice(0, 160)
    else {
      if (JSON.stringify(l.config) !== x.config) throw Error('加工配置有变更，请重试')
      const file = x.file
      if (!file || file.file.name !== p.name || file.paper?.fingerprint !== p.fingerprint)
        throw Error('原件与清单不一致')
      await applyDocument(m, t, role, {
        library: l.id,
        revision: l.revision,
        intent: {
          op: 'upload',
          parent: '0',
          files: [{ ...file, name: p.name, path: [], note: '公开原件导入' }],
        },
      })
      slot.item = l.items[0].id
      job.additions = (job.additions ?? 0) + 1
    }
    job.slots[p.id] = slot
  }
  await t('audit').put(
    {
      action: '论文入库 · ' + x.op,
      actor: role,
      libraryId: m.paperInstall!.library,
      at,
      ...(x.op !== 'start' ? { source: x.id } : {}),
    },
    [m.epoch, String(++m.seq)],
  )
  return '论文入库任务已更新'
}
