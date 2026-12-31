import { personal } from '../domain/personal'
import { extractResults, rowStatus } from '../domain/paperClaims'
import { paperSignals } from '../domain/paperLinks'
import { locateParts } from '../domain/paperPosition'
import { indexPaper, originalFor } from '../domain/paperManifest'
import { reviewFinding, type ConflictIntent } from './paperConflicts'
import { paperShelf, decidePaperLink, type LinkIntent } from './paperLinks'
import { paperError, type PaperRecord, type PaperFields } from '../domain/paper'
import { system, catalog, quota, used, strategyValue, coverage } from '../domain/system'
import { bindingName } from '../domain/admissionRules'
import { policies } from '../domain/documents'
import { ancestors } from '../domain/knowledge'
import { advanceMap, splitText } from '../domain/advanced'
import {
  advance,
  attempt,
  beijing,
  historyOf,
  MB,
  preflight,
  qaError,
  seededParts,
  sizeOf,
  sizeText,
  until,
  startAttempt,
  validPeriod,
  type Part,
  type Period,
  type Upload,
  type Version,
} from '../domain/documents'
import {
  available,
  effective,
  itemLevel,
  kbView,
  libraryLevel,
  newItem,
  members,
  type Item,
  type Library,
} from '../domain/knowledge'
import type { Meta, Role } from '../domain/model'
import type { WriteTable, ReadTable } from '../infra/database'

export type DocumentIntent =
  | LinkIntent
  | ConflictIntent
  | {
      op: 'paperRow'
      item: string
      n: number
      extraction: string
      index: number
      action: 'exclude' | 'correct' | 'restore'
      target?: number
    }
  | { op: 'paperFields'; item: string; n: number; fields: PaperFields; analysis?: PaperRecord }
  | {
      op: 'upload'
      parent: string
      files: Upload[]
      target?: string
      workflow?: { id: string; n: number }
    }
  | {
      op: 'transferFailure'
      item?: string
      parent: string
      workflow: boolean
      files: { name: string; size: number }[]
    }
  | { op: 'retry' | 'cancel'; item: string; run: string }
  | { op: 'reprocess'; item: string }
  | { op: 'restorePaper'; item: string; n: number; file: File; hash: string }
  | { op: 'revise'; item: string; n: number; parts: Part[] }
  | { op: 'properties'; item: string; labels: string[]; metadata: string; period: Period }
  | { op: 'mark'; item: string; key: 'favorite' | 'watching' | 'liked'; value?: boolean }
  | { op: 'purge'; item: string }
export type DocumentCommand = { library: string; revision: number; intent: DocumentIntent }
const key = (m: Meta, l: Library, i: Item, n: number) => [m.epoch, 'kb', l.id, i.id, n]
const range = (prefix: (string | number)[]) => IDBKeyRange.bound(prefix, [...prefix, []])
const conflict = '内容已更新，请重新打开后核对'
function writable(l: Library, i: Item, who: Role) {
  return available(l, i) && itemLevel(l, i, who) >= 4
}
export function checkName(l: Library, parent: string, name: string, ignore?: Item) {
  if (
    l.items.some(
      (j) =>
        j !== ignore &&
        j.parent === parent &&
        j.state !== '已删除' &&
        [j.name, j.versions?.find((v) => v.n === j.published)?.title].includes(name),
    )
  )
    throw Error('目录已有同名项，请改名或更新文件')
}
function directory(
  l: Library,
  who: Role,
  parent: string,
  path: string[],
  date: string,
  editor: string,
) {
  if (
    parent !== '0' &&
    !l.items.some((i) => i.id === parent && i.kind === 'folder' && writable(l, i, who))
  )
    throw Error('当前目录不可写')
  for (const name of path) {
    if (!name.trim() || ['.', '..'].includes(name) || name.includes('/'))
      throw Error('目录名称无效')
    const dir = l.items.find((i) => i.parent === parent && i.name === name && i.state !== '已删除')
    if (dir) {
      if (dir.kind !== 'folder' || !writable(l, dir, who)) throw Error('目标目录不可写或有同名文件')
      parent = dir.id
    } else {
      const folder = newItem(crypto.randomUUID(), name, parent, date, editor)
      l.items.unshift(folder)
      parent = folder.id
    }
  }
  return parent
}
function begin(
  m: Meta,
  l: Library,
  i: Item,
  v: Version,
  who: Role,
  now: number,
  content = v.summary,
) {
  const previous = i.versions?.at(-1)
  if (previous?.stage === '等待准入' && previous.end && until(previous.end) <= now) {
    previous.admission = '已驳回'
    previous.stage = '已解析'
    previous.reason = attempt(previous)!.result = '提交已过期，已由新版本替代'
    previous.reviewed = beijing(now)
  }
  if (previous?.stage === '等待准入' || previous?.held || previous?.due)
    throw Error('请先结束当前处理任务')
  const choices = catalog(system(m))
  if (
    l.config &&
    (!choices.embedding.includes(l.config.embedding) || !choices.llm.includes(l.config.model))
  )
    throw Error('模型已下架，请先更新解析配置')
  const settings = system(m)
  const strategy = settings.strategies.find((x) => strategyValue(x) === l.config?.strategy)
  const format = (
    { pdf: 'PDF', docx: 'Word', xlsx: 'Excel', txt: 'TXT' } as Record<string, string>
  )[v.format]
  if (strategy && format && !coverage(strategy, settings.engines).includes(format))
    throw Error('当前解析策略不处理 ' + format + '，请先更换策略')
  v.strategyVersion = strategy ? strategy.name + ' · v' + strategy.version : l.config?.strategy
  const policy = m.governance?.[l.id]?.policy
  if (v.review) {
    delete v.review
    v.admission = '免准入'
    v.policy = '默认策略 · 免审'
  }
  if (policy?.enabled) {
    const plan = system(m).plans.find(
      (p) => p.enabled && !p.draft && bindingName(p) === policy.policy,
    )
    if (!policies.includes(policy.policy) && !plan) throw Error('绑定策略已停用，请更换准入策略')
    if (plan?.rules.some((x) => x.action === '人工复核') && !policy.reviewers.length)
      throw Error('请配置审批节点')
    v.review = {
      ...policy,
      rules: plan ? structuredClone(plan.rules) : undefined,
      reviewers: [...policy.reviewers],
      node: 0,
      records: [],
      results: [],
    }
    v.policy = policy.policy
    v.admission = '未提交'
  }
  v.submission = {
    title: v.title,
    start: v.start,
    end: v.end,
    // 展示名称随提交冻结，规则匹配仍使用下方 facts 中的稳定标签标识。
    labels: (i.labels ?? []).map((id) => choices.labels.find((t) => t.id === id)?.name ?? id),
    attributes: { ...(i.metadata ? { 来源说明: i.metadata } : {}), ...i.attributes },
    metadata: i.metadata ?? '',
    facts: {
      文件大小: String(v.bytes),
      正文字数: v.review?.rules?.some((b) => b.rule.field === '正文字数')
        ? String(Array.from(content).length)
        : '',
      文件名: v.filename,
      文件路径: [...(ancestors(l, i.parent) ?? []).map((x) => x.name), v.filename].join('/'),
      创建时间: i.created.slice(0, 10),
      更新时间: v.at.slice(0, 10),
      创建人: i.createdBy ?? who,
      业务标签: [...l.tags, ...(i.labels ?? [])],
      文件类型: v.format.toUpperCase(),
      文档语言: /[\u4e00-\u9fff]/.test(content) ? '中文' : '英文',
      来源类型: i.kind === 'qa' ? 'QA' : i.online ? '在线编辑' : '文件上传',
    },
  }
  startAttempt(v, who, now)
  i.versions!.push(v)
  i.process = v.stage
  i.updated = v.at.slice(0, 10)
  i.editor = v.editor
}
type Content = { text: string; pending?: Part[]; paper?: PaperRecord }
export async function applyDocument(m: Meta, t: WriteTable, who: Role, command: DocumentCommand) {
  const l = m.knowledge.libraries.find((l) => l.id === command.library)
  if (
    !l ||
    l.state !== '使用中' ||
    (l.type !== '通用知识库' &&
      !(l.type === '结构化知识库' && ['mark', 'purge'].includes(command.intent.op))) ||
    libraryLevel(l, who) < 2
  )
    throw Error('知识库不可用')
  const now = Date.now(),
    at = beijing(now),
    day = at.slice(0, 10),
    editor = members[who as keyof typeof members][0]
  const x = command.intent
  const item = l.items.find((i) => i.id === (x.op === 'upload' ? x.target : x.item))
  if (x.op === 'mark') {
    if (
      !item ||
      !kbView(m.knowledge, who)
        .libraries.find((lib) => lib.id === l.id)
        ?.items.some((i) => i.id === item.id && available(l, i))
    )
      throw Error('资料不可访问')
    const marks = (item.marks ??= {})
    const own = (marks[who] ??= {})
    const next = x.value ?? !own[x.key]
    if (x.key === 'liked') {
      own.liked = next
      return next ? '已点赞文档' : '已取消文档点赞'
    }
    const time = x.key === 'watching' ? 'watchingAt' : 'favoriteAt'
    if (next && !own[x.key])
      own[time] = new Date(now + 28800000).toISOString().slice(0, 23).replace('T', ' ')
    if (!next) delete own[time]
    own[x.key] = next
    return (own[x.key] ? '已' : '已取消') + (x.key === 'favorite' ? '收藏' : '关注')
  }
  if (l.revision !== command.revision) throw Error(conflict)
  if (libraryLevel(l, who) < 4) throw Error('编辑权限不足')
  if (x.op === 'transferFailure') {
    const parent = l.items.find((i) => i.id === x.parent)
    if (
      x.item
        ? !item || !writable(l, item, who)
        : x.parent !== '0' && (!parent || !writable(l, parent, who))
    )
      throw Error('目标不可写')
    for (const f of x.files)
      (m.transfers ??= []).unshift({
        library: l.id,
        parent: x.parent,
        target: x.item,
        record: {
          at,
          id: crypto.randomUUID(),
          user: editor,
          source: x.workflow ? '知识加工' : '知识库',
          file: f.name,
          type: f.name.split('.').at(-1)!,
          size: sizeText(f.size),
          status: '失败',
          reason: '传输中断',
          external: false,
        },
      })
    return '已记录传输中断'
  }
  if (x.op === 'paperReview') {
    const shelf = await paperShelf(m, t, who, l.id)
    const review = reviewFinding(m, l, who, x, shelf.findings, at)
    const target =
      x.action === '提交复核'
        ? (shelf.findings
            .find((f) => f.stamp === review.stamp)
            ?.log.find((e) => e.action === '分派')?.actor ?? l.owner)
        : review.assignee
    if (target && target !== who && review.issueId) {
      personal(m, target).mail.unshift({
        id: crypto.randomUUID(),
        sent: Date.now(),
        category: '业务通知',
        sender: '知识健康',
        name: '论文复核 · ' + review.action,
        detail: '处理状态已更新。请打开原问题核对最新结论和处理记录。',
        review: { library: l.id, issueId: review.issueId },
      })
    }
  } else if (x.op === 'paperLink') {
    await decidePaperLink(m, t, who, l.id, x, editor, at)
  } else if (x.op === 'purge') {
    if (!item || item.kind === 'folder' || item.state !== '已删除' || itemLevel(l, item, who) < 5)
      throw Error('无法彻底移除')
    const prefix = key(m, l, item, 0).slice(0, -1)
    for (const store of ['files', 'versions', 'chunks', 'receipts'] as const)
      await t(store).delete(range(prefix))
    l.items.splice(l.items.indexOf(item), 1)
    if (m.paperCases)
      m.paperCases = m.paperCases.filter((b) => b.library !== l.id || !b.items.includes(item.id))
    if (m.paperBatches)
      m.paperBatches = m.paperBatches.filter(
        (b) => b.library !== l.id || !b.sources.some((x) => x.item === item.id),
      )
    if (m.paperReviews)
      m.paperReviews = m.paperReviews.filter(
        (r) => r.library !== l.id || !r.items.includes(item.id),
      )
    if (m.paperDecisions)
      m.paperDecisions = m.paperDecisions.filter(
        (h) => h.library !== l.id || !h.ids.includes(item.id),
      )
  } else if (x.op === 'upload') {
    if (!x.files.length || (x.target && (!item || x.files.length !== 1 || !writable(l, item, who))))
      throw Error('更新目标不可用')
    const batch = crypto.randomUUID()
    const total = x.files.reduce((n, u) => n + u.file.size, 0)
    const remaining = quota(l) * 1024 * MB - used(l) + (item ? sizeOf(item) : 0)
    const fingerprints = new Set<string>()
    let previous: PaperRecord | undefined
    if (l.research && x.files.some((u) => u.paper)) {
      const visible = kbView(m.knowledge, who).libraries.find((lib) => lib.id === l.id)!
      for (const other of visible.items) {
        if (!available(visible, other)) continue
        for (const version of other.versions ?? []) {
          if (version.format !== 'pdf') continue
          const record: Content | undefined = await t('versions').get(key(m, l, other, version.n))
          if (record?.paper) {
            fingerprints.add(record.paper.fingerprint)
            if (item?.id === other.id) previous = record.paper
          }
        }
      }
    }
    for (const u of x.files) {
      const qa = !!u.similar
      const title = u.name.trim()
      const err = qa
        ? qaError(title, u.text, u.similar!)
        : preflight(title, u.file.size, total, remaining)
      if (err || total > remaining || !validPeriod(u) || !u.parts.length)
        throw Error(err || '请核对有效期、容量与解析结果')
      const format = u.file.name.split('.').at(-1)!.toLowerCase()
      if (!['txt', 'docx', 'xlsx', 'pdf'].includes(format)) throw Error('不支持此格式')
      if (item?.versions?.some((v) => v.paperIndex) && !u.paper)
        throw Error('请使用同稿论文 PDF 更新文件')
      if (u.paper) {
        if (!l.research || format !== 'pdf' || !u.paper.fingerprint)
          throw Error('请核对科研模板和源文件')
        const error = paperError(u.paper.fields)
        if (error) throw Error(error)
        if (fingerprints.has(u.paper.fingerprint))
          throw Error('已存在内容相同的论文 PDF，请移除重复文件')
        if (previous) {
          const a = previous.detected,
            b = u.paper.detected
          const from = originalFor(previous),
            to = originalFor(u.paper)
          const before = paperSignals(
            (await t('versions').get(key(m, l, item!, item!.versions!.at(-1)!.n)))?.text ?? '',
          )
          const after = paperSignals(u.text)
          if (
            (from && to && from.id !== to.id) ||
            (a.doi && b.doi && a.doi.toLowerCase() !== b.doi.toLowerCase()) ||
            (a.kind !== '待核验' && b.kind !== '待核验' && a.kind !== b.kind) ||
            (a.kind === '预印本' && before.date && after.date && before.date !== after.date) ||
            (before.registration &&
              after.registration &&
              before.registration !== after.registration)
          )
            throw Error('检测到不同发表稿，请作为独立文档导入，保留原稿')
        }
        fingerprints.add(u.paper.fingerprint)
      }
      const parent = item?.parent ?? directory(l, who, x.parent, u.path, day, editor)
      checkName(l, parent, title, item)
      const i = item ?? newItem(crypto.randomUUID(), title, parent, day, editor, qa ? 'qa' : 'file')
      if (i.kind !== (qa ? 'qa' : 'file')) throw Error('更新类型不符')
      if (!item) {
        i.createdBy = who
        i.versions = []
        l.items.unshift(i)
      }
      i.versions ??= historyOf(i)
      if (item) i.published ??= i.versions.find((v) => v.publishedAt)?.n
      i.name = title
      const n = i.versions.length + 1
      const v: Version = {
        config: l.config,
        title,
        filename: u.file.name,
        format,
        bytes: u.file.size,
        n,
        source: n,
        at,
        editor,
        summary: u.text.slice(0, 180),
        similar: u.similar?.map((s) => s.trim()) ?? [],
        note: u.note,
        start: u.start,
        end: u.end,
        stage: '待处理',
        count: 0,
        policy: u.review ? '模拟复核 · 单节点' : '默认策略 · 免审',
        admission: u.review ? '未提交' : '免准入',
        batch,
        fault: u.fault,
        attempts: [],
      }
      if (u.paper) v.paperIndex = indexPaper(u.paper, u.text)
      v.upload = true
      begin(m, l, i, v, who, now, u.text)
      const id = key(m, l, i, n)
      await t('files').add(u.file, id)
      await t('versions').add(
        { text: u.text, pending: u.parts, ...(u.paper ? { paper: u.paper } : {}) },
        id,
      )
      l.events.unshift((item ? '更新' : '新增') + '文档 · ' + at.replace('T', ' '))
    }
  } else {
    if (!item || !writable(l, item, who) || item.kind === 'folder') throw Error('资料不可编辑')
    const v = historyOf(item).at(-1)
    if (!v) throw Error('草稿尚未提交')
    if (x.op === 'paperRow') {
      if (!l.research || v.n !== x.n || !v.publishedAt || v.stage !== '处理完成')
        throw Error(conflict)
      const id = key(m, l, item, v.n)
      const data: Content = await t('versions').get(id)
      const p = data?.paper,
        a = p?.anchors[x.index]
      if (
        !p ||
        p.extractionId !== x.extraction ||
        !a?.statistic ||
        !['exclude', 'correct', 'restore'].includes(x.action)
      )
        throw Error(conflict)
      const check = {
        page: a.page,
        start: a.start,
        excerpt: a.excerpt,
        action: x.action,
        target: x.target,
        editor,
        at,
      }
      if (x.action === 'correct') {
        const target = p.anchors[x.target ?? -1]
        if (
          !target ||
          target === a ||
          target.statistic !== a.statistic ||
          target.page !== a.page ||
          target.locator !== a.locator ||
          !extractResults(p, data.text).outcomes.some((o) =>
            o.estimates.some((e) => e.anchor === target),
          )
        )
          throw Error('须选择同页、同表、同口径的有效原文行')
      } else if (x.action === 'restore' && !rowStatus(p, a)) throw Error('没有可撤销的复核')
      ;(p.rowChecks ??= []).unshift(check)
      p.extractionId = crypto.randomUUID()
      v.extractionKey = p.extractionId
      await t('versions').put(data, id)
      l.events.unshift('复核原文行 · 第 ' + a.page + ' 页 · ' + editor + ' · ' + at)
    } else if (x.op === 'restorePaper') {
      const target = item.versions?.find((row) => row.n === x.n)
      if (!l.research || !target?.source || target.format !== 'pdf' || target.bytes !== x.file.size)
        throw Error(conflict)
      const data: Content = await t('versions').get(key(m, l, item, target.n))
      if (!data?.paper || data.paper.fingerprint !== x.hash) throw Error('仅可补回相同指纹的原件')
      const original = key(m, l, item, target.source)
      if (await t('files').get(original)) throw Error('已有原件，不可覆盖')
      await t('files').add(x.file, original)
      l.events.unshift('补回缺失原件 · ' + at)
    } else if (x.op === 'paperFields') {
      if (!l.research || v.format !== 'pdf' || v.n !== x.n || !v.source || v.stage !== '处理完成')
        throw Error(conflict)
      const id = key(m, l, item, v.n)
      const data: Content = await t('versions').get(id)
      if (data?.paper && x.analysis && data.paper.fingerprint !== x.analysis.fingerprint)
        throw Error('原件已变化，请刷新')
      const record = x.analysis ?? data?.paper
      if (!record || !record.fingerprint) throw Error('请重新读取原文件')
      const error = paperError(x.fields)
      if (error) throw Error(error)
      if (data.paper?.rowChecks?.length) {
        if (
          !data.paper.rowChecks.every((r) =>
            record.anchors.some(
              (a) => a.page === r.page && a.start === r.start && a.excerpt === r.excerpt,
            ),
          )
        )
          throw Error('原文行已变化，请保留旧复核并作为新修订上传')
        record.rowChecks = data.paper.rowChecks
      }
      const changed = (Object.keys(record.fields) as (keyof PaperFields)[]).some(
        (k) => record.fields[k] !== x.fields[k],
      )
      data.paper = {
        ...record,
        fields: { ...x.fields },
        edited: at,
        extractionId:
          changed || (x.analysis && x.analysis.extractionId === data.paper?.extractionId)
            ? crypto.randomUUID()
            : record.extractionId,
      }
      v.paperIndex = indexPaper(data.paper, data.text)
      v.extractionKey = data.paper.extractionId
      await t('versions').put(data, id)
      l.events.unshift('核对论文信息 · ' + at)
    } else if (x.op === 'properties') {
      if (!validPeriod(x.period) || !v.publishedAt) throw Error('请核对有效期，或等待当前任务结束')
      if (
        x.labels.some((id) =>
          catalog(system(m)).labels.some(
            (t) => t.id === id && (!t.enabled || !t.scopes.includes('文档')),
          ),
        )
      )
        throw Error('标签已失效，请重选')
      item.labels = [...new Set(x.labels.map((s) => s.trim()).filter(Boolean))]
      item.metadata = x.metadata.trim()
      if (item.metadata.length > 200) throw Error('元数据最多 200 字')
      Object.assign(item, x.period)
      const live = item.versions?.find((ver) => ver.n === item.published)
      if (live) Object.assign(live, x.period)
    } else if (x.op === 'reprocess') {
      if (!v.publishedAt || v.due || item.kind !== 'file') throw Error('仅可重处理已发布文件')
      const source = historyOf(item).find((s) => s.n === (v.source || 1))!
      const { text, parts } = await contentFor(m, t, l, item, source, false)
      const prior: Content | undefined = await t('versions').get(key(m, l, item, v.n))
      if (!text.trim()) throw Error('缺少可处理的原文')
      if (
        item.republishRequired &&
        (!prior?.paper || !v.source || !(await t('files').get(key(m, l, item, v.source)))?.size)
      )
        throw Error('原件缺失，不能重新发布')
      item.versions ??= [v]
      item.published ??= v.n
      const next: Version = {
        ...v,
        n: v.n + 1,
        config: l.config,
        at,
        editor,
        summary: text.slice(0, 180),
        note: '重新处理原件',
        attempts: [],
        batch: crypto.randomUUID(),
        publishedAt: undefined,
        reviewed: undefined,
        count: 0,
        admission: v.admission === '免准入' ? '免准入' : '未提交',
      }
      delete next.flowJob
      next.upload = false
      begin(m, l, item, next, who, now, text)
      await t('versions').add(
        {
          text,
          paper: prior?.paper,
          pending: source.format === 'pdf' ? parts : splitText(text, l.config),
        },
        key(m, l, item, next.n),
      )
      l.events.unshift('重新处理文档 · ' + at)
    } else if (x.op === 'revise') {
      if (!v.publishedAt || v.n !== x.n || v.due || item.kind !== 'file') throw Error(conflict)
      if (!x.parts.length || x.parts.some((p) => !p.text.trim())) throw Error('切片不能为空')
      item.versions ??= [v]
      item.published ??= v.n
      const next = {
        ...v,
        config: l.config,
        n: v.n + 1,
        at,
        editor,
        summary: x.parts[0].text.slice(0, 180),
        note: '人工修订切片',
        attempts: [],
        batch: crypto.randomUUID(),
        publishedAt: undefined,
        reviewed: undefined,
        count: 0,
        admission: v.admission === '免准入' ? '免准入' : '未提交',
      }
      delete next.flowJob
      next.upload = false
      begin(m, l, item, next, who, now, x.parts.map((p) => p.text).join('\n\n'))
      await t('versions').add(
        {
          text: x.parts.map((p) => p.text).join('\n\n'),
          pending: x.parts,
          paper: (await t('versions').get(key(m, l, item, v.n)))?.paper,
        },
        key(m, l, item, next.n),
      )
      l.events.unshift('修订知识切片 · ' + at.replace('T', ' '))
    } else {
      if (v.held) throw Error('请在知识加工运行详情中操作')
      const run = attempt(v)
      if (!run || run.id !== x.run) throw Error(conflict)
      if (x.op === 'cancel') {
        if (!['待处理', '解析中'].includes(v.stage)) throw Error('当前阶段无法取消')
        delete v.due
        run.result = v.stage = '已取消'
      } else {
        if (!['已取消', '处理失败'].includes(v.stage)) throw Error('该任务不可重试')
        startAttempt(v, who, now)
      }
      item.process = v.stage
    }
  }
  l.revision++
  m.knowledge.accessRevision++
  return x.op === 'upload'
    ? '已提交 ' + x.files.length + ' 项，可在任务队列查看进度'
    : x.op === 'retry'
      ? '已重新提交'
      : x.op === 'cancel'
        ? '已取消处理'
        : x.op === 'purge'
          ? '已彻底移除'
          : '已保存'
}
export function nextJob(m: Meta) {
  let due = Infinity
  for (const l of m.knowledge.libraries) {
    for (const i of l.items) due = Math.min(due, i.versions?.at(-1)?.due ?? Infinity)
    for (const n of l.nodes ?? []) due = Math.min(due, n.due ?? Infinity)
  }
  return due
}
// 每次仅推进事务内重新读取、已经到期的一步。重试和取消都会使上一尝试失效。
export async function processDue(m: Meta, t: WriteTable, now: number) {
  let changed = false
  for (const l of m.knowledge.libraries)
    if (advanceMap(l, now, (who) => l.state === '使用中' && libraryLevel(l, who) >= 5))
      changed = true
  for (const l of m.knowledge.libraries)
    for (const i of l.items) {
      const v = i.versions?.at(-1)
      if (!v?.due || v.due > now) continue
      const run = attempt(v)!
      // 已受理的后台任务依发起人的最新授权处理，退出浏览器不等于撤权。
      if (!writable(l, i, run.actor)) {
        v.retryStage = v.stage === '发布中' ? '发布中' : '待处理'
        v.stage = '处理失败'
        run.result = v.reason = '发起人权限已变化'
        delete v.due
      } else if (!advance(v, run.id, now)) continue
      const id = key(m, l, i, v.n)
      if (v.stage === '已解析') {
        const content: Content = await t('versions').get(id)
        if (content.pending) {
          if (content.paper) {
            const source =
              !v.source || v.source === v.n
                ? content.text
                : (await t('versions').get(key(m, l, i, v.source)))?.text
            content.pending = locateParts(content.pending, i.id, v, content.paper, source ?? '')
          }
          v.count = content.pending.length
          await Promise.all(
            content.pending.map((p, index) => t('chunks').add(p, [...id, index + 1])),
          )
          delete content.pending
          await t('versions').put(content, id)
          await t('receipts').add({ count: v.count, attempt: run.id, at: beijing(now) }, id)
        }
      }
      if (v.stage === '处理完成') {
        const job = m.paperInstall
        if (
          !i.published &&
          job?.library === l.id &&
          Object.values(job.slots).some((slot) => slot.item === i.id)
        )
          job.additions = (job.additions ?? 0) + 1
        delete i.republishRequired
        i.published = v.n
        i.body = v.summary
        i.start = v.start
        i.end = v.end
        l.revision++
        m.knowledge.accessRevision++
      }
      i.process = v.stage
      changed = true
      await t('audit').put({ action: v.stage, at: beijing(now), actor: run.actor, run: run.id }, [
        m.epoch,
        String(++m.seq),
      ])
    }
  return changed
}
export async function contentFor(
  m: Meta,
  t: ReadTable | WriteTable,
  l: Library,
  i: Item,
  v: Version,
  withFile = true,
) {
  const id = key(m, l, i, v.n)
  const content: Content | undefined =
    i.versions && v.attempts.length ? await t('versions').get(id) : undefined
  const parts: Part[] = v.attempts.length ? await t('chunks').getAll(range(id)) : seededParts(v)
  const text = content?.text ?? (v.attempts.length ? '' : parts.map((p) => p.text).join('\n\n'))
  const blob: Blob | undefined =
    withFile && v.source ? await t('files').get(key(m, l, i, v.source)) : undefined
  const snapshot =
    withFile && v.source && v.n !== v.source && ['docx', 'xlsx'].includes(v.format)
      ? (await t('versions').get(key(m, l, i, v.source)))?.text
      : undefined
  const positioned =
    l.research && content?.paper && withFile
      ? locateParts(
          parts,
          i.id,
          v,
          content.paper,
          !v.source || v.n === v.source
            ? text
            : ((await t('versions').get(key(m, l, i, v.source)))?.text ?? ''),
        )
      : parts
  return { text, parts: positioned, blob, snapshot, paper: l.research ? content?.paper : undefined }
}
export function readable(
  m: Meta,
  who: Role,
  library: string,
  id: string,
  n: number,
  download: boolean,
) {
  const l = kbView(m.knowledge, who).libraries.find((l) => l.id === library)
  const i = l?.items.find((i) => i.id === id)
  const v = i && historyOf(i).find((v) => v.n === n)
  if (
    !l ||
    !i ||
    !available(l, i) ||
    !v ||
    i.access < (download ? 3 : 2) ||
    (i.access < 4 && (!effective(v) || !v.publishedAt))
  )
    throw Error('来源版本暂不可访问')
  return { l, i, v }
}
