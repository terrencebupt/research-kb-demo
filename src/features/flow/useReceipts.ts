import { computed, ref, shallowRef, watch, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSession } from '../../application/session'
import { readProcessing } from '../../application/service'
import {
  canInspect,
  receiptStatus,
  receiptScope,
  receiptVersions,
  runPath,
} from '../../domain/processing'
import { papers } from '../../domain/paperManifest'
import { checkOriginal } from '../../domain/paperEvidence'
import { week } from '../../domain/pipeline'
import { tableHistory } from '../../app/pageHistory'
type RecordData = Awaited<ReturnType<typeof readProcessing>>[number]
export function useReceipts() {
  const s = useSession(),
    route = useRoute(),
    router = useRouter()
  const cache = tableHistory('receipts'),
    saved = cache.saved
  const files = ref(route.query.source === 'files' || !!saved?.sort)
  const scope = receiptScope(route.query)
  const direct = !!(scope?.item || scope?.batch)
  const libraries = computed(() => s.data?.knowledge.libraries.filter(canInspect) ?? [])
  const selected = ref(String((!direct && saved?.group) || route.query.library || ''))
  const lib = computed(() =>
    libraries.value.find(
      (l) =>
        l.id ===
        (selected.value ||
          s.data?.installation?.library ||
          libraries.value.find((l) => l.research)?.id ||
          libraries.value[0]?.id),
    ),
  )
  const id = ref(scope?.item || saved?.focus || '')
  const ver = ref(scope?.revision ?? saved?.order)
  const first = () => {
    const w = week([])
    return {
      from: direct || route.query.library ? '' : w.start,
      to: direct || route.query.library ? '' : w.last,
      term: '',
      state: '',
    }
  }
  const query = ref(
    saved ? { from: saved.from, to: saved.to, term: saved.term, state: saved.task ?? '' } : first(),
  )
  const draft = ref({ ...query.value }),
    page = ref(saved?.page ?? 1)
  const data = shallowRef<RecordData[]>(),
    error = ref(''),
    inputError = ref('')
  let generation = 0
  async function load() {
    const ticket = ++generation
    data.value = undefined
    error.value = ''
    if (!files.value) return
    const l = lib.value
    if (!scope || !l || !s.data) {
      error.value = '记录参数不完整或知识库不可访问'
      return
    }
    try {
      const entries = await readProcessing(s.data.context, l.id, scope)
      for (const e of entries) {
        if (ticket !== generation) return
        if (e.blob && e.hash)
          try {
            await checkOriginal(e.blob, e.hash)
          } catch {
            e.missing = true
          }
      }
      if (ticket === generation) data.value = entries
    } catch {
      if (ticket === generation) error.value = '文档回执不可访问，请检查当前权限并重试'
    }
  }
  watch(
    () =>
      [
        files.value,
        lib.value?.id,
        lib.value?.revision,
        s.role,
        s.data?.context.session,
        s.data?.authRevision,
        s.data?.knowledge.accessRevision,
        files.value &&
          lib.value?.items
            .map((i) => [i.id, i.process, i.access, i.versions?.at(-1)?.attempts.length].join(':'))
            .join('|'),
      ].join('/'),
    load,
    { flush: 'sync', immediate: true },
  )
  const rows = computed(() => {
    const l = lib.value
    if (!l || !data.value || !scope) return []
    const index = new Map(data.value.map((r) => [r.id + '/' + r.n, r]))
    return receiptVersions(l, scope.item, scope.revision, scope.batch)
      .flatMap(({ i, v }) => {
        const row = index.get(i.id + '/' + v.n)
        if (!row) return []
        const base = '/knowledge/' + l.id + '/' + i.id
        const status = receiptStatus(v, row.missing, !!i.republishRequired)
        return [
          { ...row, base, i, v, status, local: papers.find((p) => p.fingerprint === row.hash)?.id },
        ]
      })
      .sort((a, b) => b.v.at.localeCompare(a.v.at) || b.n - a.n)
  })
  const detail = computed(() => rows.value.find((r) => r.id === id.value && r.n === ver.value))
  const results = computed(() =>
    rows.value.filter(({ v, status }) => {
      const q = query.value,
        at = v.at.slice(0, 10)
      return (
        (!q.from || at >= q.from) &&
        (!q.to || at <= q.to) &&
        (!q.state || q.state === status) &&
        [v.title, v.filename, v.batch, v.paperIndex?.topic, status]
          .join(' ')
          .toLowerCase()
          .includes(q.term.toLowerCase().trim())
      )
    }),
  )
  function submit() {
    const q = draft.value
    if (q.from && q.to && q.from > q.to) {
      inputError.value = '结束日期不能早于开始日期'
      return
    }
    inputError.value = ''
    query.value = { ...q }
    page.value = 1
  }
  function reset() {
    draft.value = first()
    submit()
  }
  function select(l: string) {
    id.value = ''
    ver.value = undefined
    selected.value = l
    reset()
  }
  function view(item: string, n: number) {
    id.value = item
    ver.value = n
  }
  function all() {
    void router.replace({ path: runPath, query: { source: 'files', library: lib.value?.id } })
  }
  function close() {
    id.value = ''
    ver.value = undefined
    if (!scope?.item) return
    if (history.state?.back?.startsWith('/knowledge/' + lib.value?.id + '/')) router.back()
    else all()
  }
  onUnmounted(() => {
    generation++
    cache.save({
      ...query.value,
      task: query.value.state,
      page: page.value,
      size: 20,
      sort: Number(files.value),
      group: lib.value?.id,
      focus: id.value,
      order: ver.value,
    })
  })
  return {
    files,
    libraries,
    lib,
    select,
    load,
    data,
    error,
    inputError,
    results,
    scope,
    direct,
    draft,
    page,
    submit,
    reset,
    view,
    close,
    detail,
    all,
  }
}
export type ProcessingRow = ReturnType<typeof useReceipts>['results']['value'][number]
