import { computed, ref, shallowRef, watch, onBeforeUnmount, type Ref, type ComputedRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { waitForReply } from '../../domain/chatDelay'
import { unavailableAnswer } from '../../domain/citations'
import type { Turn, Config } from '../../domain/agents'
import type { AgentView } from '../../application/agentAnswers'
import { useSession } from '../../application/session'
import { askPaper } from '../../application/service'
import { openPreset, presetId } from '../../application/researchPreset'
import { usePapers } from '../knowledge/usePapers'
import { paperWorks, paperPrompts } from '../../domain/paperQA'
import { center } from '../../app/evaluationRoutes'
import { readLegacyQuestions } from '../../application/researchThreads'

// The platform owns thread selection, input, feedback and history. This adapter only
// supplies the active library, verification controls and publication-specific actions.
export function usePaperTurns(
  p: { app: AgentView; channel: Turn['channel']; debug?: Config },
  thread: Ref<string>,
  turns: ComputedRef<Turn[]>,
  input: Ref<string>,
  busy: Ref<boolean>,
  remember: () => void,
  change: () => void,
  storageKey: string,
) {
  const s = useSession(),
    id = p.app.id
  const route = useRoute(),
    router = useRouter()
  const switchable = computed(
    () =>
      s.data?.knowledge.libraries.filter(
        (l) => l.research && l.level >= 2 && l.state === '使用中',
      ) ?? [],
  )
  function switchLibrary(e: Event) {
    const library = (e.target as HTMLSelectElement).value
    if (pending.value) cancel()
    void router.push(
      library
        ? { path: '/knowledge/assistant', query: { library } }
        : '/agent/research-papers/chat',
    )
  }
  const preset = !p.debug && p.app.preset === 'papers' ? openPreset() : undefined
  const requested = !p.debug && typeof route.query.library === 'string' ? route.query.library : ''
  const libraryKey = storageKey + '.library'
  const saved = !p.debug && !preset ? sessionStorage.getItem(libraryKey) : null
  const chosen = ref(requested || (saved ?? p.app.researchLibraries[0] ?? ''))
  const research = computed(() =>
    p.debug
      ? undefined
      : s.data?.knowledge.libraries.find(
          (l) => l.id === chosen.value && p.app.researchLibraries.includes(l.id),
        ),
  )
  const {
    shelf: privateShelf,
    error: shelfError,
    load: reloadShelf,
  } = usePapers({
    get library() {
      return research.value
    },
    appId: id,
  })
  const paperMode = computed(() => !!preset || !!research.value)
  const shelf = computed(() => preset ?? privateShelf.value)
  const works = computed(() => (shelf.value ? paperWorks(shelf.value) : []))
  const legacy = preset
    ? readLegacyQuestions(
        sessionStorage,
        [
          'ais.paper.dialog.v1',
          s.data!.context.epoch,
          s.role,
          s.data!.context.session,
          preset.revision,
        ].join(':'),
      )
    : []
  const selectedLibrary = computed(() => (preset ? presetId : research.value?.id))
  const canEvaluate = computed(
    () =>
      !p.debug &&
      !!selectedLibrary.value &&
      !!s.data?.evaluation?.sources.some(
        (v) =>
          v.app === p.app.id &&
          v.library === selectedLibrary.value &&
          (preset || (research.value?.level ?? 0) >= 5),
      ),
  )
  function prior(i: number) {
    const a = turns.value[i - 1]?.paper
    if (
      a?.facts.length &&
      a.library === selectedLibrary.value &&
      (a.record || a.revision === shelf.value?.revision)
    )
      return a.scope
  }
  const target = route.query.answer
  if (typeof target === 'string') {
    const found = p.app.turns.find(
      (t) =>
        t.user === s.role &&
        t.channel === p.channel &&
        t.answerId === target &&
        t.paper?.library === selectedLibrary.value,
    )
    if (found) {
      thread.value = found.thread
      remember()
    }
  }
  function evaluate(i?: number) {
    if (!canEvaluate.value || !shelf.value || busy.value) return
    const turn = i === undefined ? undefined : turns.value[i]
    if (i !== undefined && (!turn?.answerId || turn.paper?.library !== selectedLibrary.value))
      return
    void router.push({
      path: center,
      query: {
        panel: preset ? 'research' : undefined,
        tab: preset ? undefined : 'answers',
        library: selectedLibrary.value,
        app: id,
        from: 'chat',
        answer: turn?.answerId,
        sdk: p.channel === 'SDK' ? '1' : undefined,
        preview: p.channel === '预览' ? '1' : undefined,
      },
    })
  }
  const remote = ref<boolean | 'generate'>(false),
    work = ref(''),
    failure = ref('')
  const pending = shallowRef<AbortController>()
  const pendingQuestion = ref('')
  function resume() {
    const last = turns.value.at(-1)
    if (last && !preset && p.app.researchLibraries.length && (!chosen.value || research.value)) {
      // A revoked paper turn is redacted. Do not silently resume it in ordinary chat.
      if (last.paper) chosen.value = last.paper.library
      else if (last.answer !== unavailableAnswer) chosen.value = ''
    }
    // A link may pin a library. Once the user switches away, refresh must not
    // force the old library back onto the newly selected thread.
    if (!preset && !p.debug && p.app.researchLibraries.length) {
      sessionStorage.setItem(libraryKey, chosen.value)
      if (requested && requested !== chosen.value) {
        void router.replace({
          path: route.path,
          query: { ...route.query, library: chosen.value || undefined },
        })
      }
    }
    work.value = last?.paper?.library === selectedLibrary.value ? (last?.paperWork ?? '') : ''
  }
  if (requested && turns.value.length && turns.value.at(-1)?.paper?.library !== requested) {
    thread.value =
      p.app.turns.findLast(
        (t) => t.user === s.role && t.channel === p.channel && t.paper?.library === requested,
      )?.thread ?? crypto.randomUUID()
    remember()
  }
  resume()
  function cancel() {
    if (pending.value) input.value = pendingQuestion.value
    pendingQuestion.value = ''
    pending.value?.abort()
    pending.value = undefined
    busy.value = false
    failure.value = ''
  }
  onBeforeUnmount(cancel)
  watch(
    [shelf, () => p.app.version],
    ([next, version], [previous, oldVersion]) => {
      if (next && !previous && version === oldVersion) return
      cancel()
    },
    { flush: 'sync' },
  )
  function chooseWork(e: Event) {
    const value = (e.target as HTMLSelectElement).value
    if (turns.value.length) change()
    work.value = value
  }
  function chooseLibrary() {
    work.value = ''
    remote.value = false
    change()
  }
  const suggested = computed(() => {
    if (research.value) return shelf.value ? paperPrompts(shelf.value, work.value).slice(0, 4) : []
    const list = [
      '穿心莲提取物能显著降低肺炎发生率吗？',
      '四药联合治疗能显著降低 28 天死亡率吗？',
      'P 值 0.039 出自哪个版本？',
      '预印本和正式版的死亡人数变了吗？',
    ]
    return list.filter((_, i) => !work.value || work.value.startsWith(i % 2 ? 'A.' : 'B.'))
  })

  const followups = computed(() => {
    const last = turns.value.at(-1)
    if (!last?.paper || last.paper.library !== selectedLibrary.value) return []
    const endpoint = last.paper.scope?.endpoint
    if (!last.paper.facts.length) return suggested.value.slice(0, 2)
    if (research.value && endpoint?.toLowerCase() === 'pneumonia') {
      const group = works.value.find((w) => w.id === last.paper?.scope?.work)
      const drafts = group?.editions.filter((e) => e.fields.kind === '预印本') ?? []
      const options: string[] = []
      if (last.paper.record?.review.pair?.category === '显著性变化') options.push('为什么不一样？')
      if (group?.editions.some((e) => e.results?.outcomes.some((o) => /crp/i.test(o.endpoint))))
        options.push('那 CRP 呢？')
      if (drafts.length) options.push('只看最早版本')
      if (drafts.some((e) => /[-_.]v3\.pdf$/i.test(e.name))) options.push('那 v3 呢？')
      if (options.length) return options.filter((q) => q !== last.question).slice(0, 3)
    }
    if (endpoint?.includes('mortality') && last.paper.facts.some((f) => f.metric === 'HR')) {
      return (
        last.paper.facts.length === 1
          ? ['出处在哪？', '那绝对风险差呢？']
          : ['只看正式版的 HR', '那死亡人数呢？']
      ).filter((q) => q !== last.question)
    }
    if (research.value && !shelf.value) return []
    if (research.value && shelf.value)
      return paperPrompts(shelf.value, last.paper.scope?.work)
        .filter((q) => q !== last.question)
        .slice(0, 2)
    if (endpoint === 'Pneumonia')
      return ['为什么两个版本的 P 值不一样？', '只看最早的预印本', '那 CRP 呢？'].filter(
        (t) => last.question !== t,
      )
    if (endpoint?.includes('mortality'))
      return ['只看正式版', '那预印本呢？', '那死亡人数呢？'].filter((t) => last.question !== t)
    return ['穿心莲的肺炎发生率有何变化？', '那正式版呢？']
  })

  async function submitPaper(q: string) {
    if (
      !s.data ||
      s.blocked ||
      busy.value ||
      turns.value.some((t) => t.state === '等待中') ||
      !q ||
      !selectedLibrary.value ||
      !shelf.value
    )
      return
    if (turns.value.length >= 50) {
      failure.value = '本次对话已达 50 轮，请新建会话。'
      return
    }
    const started = performance.now()
    const ctrl = new AbortController()
    pendingQuestion.value = q
    pending.value = ctrl
    busy.value = true
    failure.value = ''
    input.value = ''
    remember()
    try {
      await askPaper(
        s.data.context,
        {
          question: q,
          library: selectedLibrary.value,
          work: work.value,
          previous: prior(turns.value.length),
          remote: !!remote.value,
          generate: remote.value === 'generate',
          agent: {
            id,
            version: p.app.version,
            channel: p.channel,
            thread: thread.value,
            parent: turns.value.at(-1)?.id ?? '',
          },
        },
        ctrl.signal,
        remote.value ? undefined : () => waitForReply(started, ctrl.signal),
      )
      if (ctrl.signal.aborted) return
      pendingQuestion.value = ''
      await s.syncAgent()
    } catch (e) {
      if (!ctrl.signal.aborted) {
        failure.value = (e as Error).message
        if (pendingQuestion.value) input.value = q
      }
    } finally {
      if (pending.value === ctrl) {
        pendingQuestion.value = ''
        pending.value = undefined
        busy.value = false
      }
    }
  }
  return {
    switchable,
    switchLibrary,
    preset,
    chosen,
    research,
    shelfError,
    reloadShelf,
    paperMode,
    shelf,
    works,
    legacy,
    selectedLibrary,
    canEvaluate,
    evaluate,
    remote,
    work,
    failure,
    pending,
    pendingQuestion,
    resume,
    cancel,
    chooseLibrary,
    chooseWork,
    suggested,
    followups,
    submitPaper,
  }
}
