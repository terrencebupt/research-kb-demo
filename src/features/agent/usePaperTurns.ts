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
import type { Sample } from '../../domain/paperAudit'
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
    void router.push({ path: '/knowledge/assistant', query: library ? { library } : {} })
  }
  const preset = !p.debug && p.app.preset === 'papers' ? openPreset() : undefined
  const requested = !p.debug && typeof route.query.library === 'string' ? route.query.library : ''
  const libraryKey = storageKey + '.library'
  const saved =
    !p.debug && !preset && p.app.researchLibraries.length
      ? sessionStorage.getItem(libraryKey)
      : null
  const chosen = ref(
    requested ||
      (saved === '' || (saved && p.app.researchLibraries.includes(saved))
        ? saved
        : p.app.researchLibraries[0] || ''),
  )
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
  const canEvaluate = computed(() =>
    preset ? p.app.level >= 2 : (research.value?.level ?? 0) >= 5,
  )
  const evaluating = ref(paperMode.value && canEvaluate.value && route.query.view === 'evaluation')
  const evaluationDenied = computed(
    () => paperMode.value && !canEvaluate.value && route.query.view === 'evaluation',
  )
  function closeEvaluation() {
    evaluating.value = false
    sample.value = undefined
    if (route.query.view === 'evaluation')
      void router.replace({
        path: route.path,
        query: { ...route.query, view: undefined, answer: undefined },
      })
  }
  const sample = shallowRef<Sample>()
  function prior(i: number) {
    const a = turns.value[i - 1]?.paper
    if (
      a?.facts.length &&
      a.library === selectedLibrary.value &&
      a.revision === shelf.value?.revision
    )
      return a.scope
  }
  const target = typeof route.query.answer === 'string' ? route.query.answer : undefined
  if (target && route.query.view === 'evaluation') {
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
  function evaluate(i?: number, replay = false) {
    if (!canEvaluate.value || !shelf.value || busy.value) return
    sample.value = undefined
    if (i !== undefined) {
      const turn = turns.value[i]
      if (
        !turn?.paper ||
        turn.paper.library !== selectedLibrary.value ||
        turn.paper.revision !== shelf.value.revision
      )
        return
      if (!replay && turn.answerId) {
        void router.replace({
          path: route.path,
          query: {
            ...route.query,
            library: preset ? undefined : turn.paper.library,
            view: 'evaluation',
            answer: turn.answerId,
          },
        })
        return
      }
      sample.value = {
        question: turn.question,
        work: turn.paperWork,
        previous: prior(i),
        answer: turn.paper,
        remote: !!turn.paper.selected.length,
      }
    }
    evaluating.value = true
  }
  watch(
    shelf,
    (active) => {
      if (!target || route.query.view !== 'evaluation' || !active) return
      const index = turns.value.findIndex((t) => t.answerId === target)
      if (index >= 0) evaluate(index, true)
    },
    { immediate: true, flush: 'sync' },
  )
  const replayMissing = computed(
    () => !!target && route.query.view === 'evaluation' && !!shelf.value && !sample.value,
  )
  watch(
    () => [sample.value?.answer?.execution?.id, turns.value, canEvaluate.value] as const,
    ([id, rows, allowed]) => {
      if (id && (!allowed || !rows.some((t) => t.paper?.execution?.id === id))) {
        sample.value = undefined
        evaluating.value = false
      }
    },
    { flush: 'sync' },
  )
  const remote = ref(false),
    work = ref(''),
    failure = ref('')
  const pending = shallowRef<AbortController>()
  const pendingQuestion = ref('')
  function resume() {
    const last = turns.value.at(-1)
    if (last && !preset && p.app.researchLibraries.length) {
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
      sample.value = undefined
      evaluating.value = false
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
    if (research.value && shelf.value) return paperPrompts(shelf.value, work.value).slice(0, 4)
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
      !shelf.value ||
      !works.value.length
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
          remote: remote.value,
          agent: {
            id,
            version: p.app.version,
            channel: p.channel,
            thread: thread.value,
            parent: turns.value.at(-1)?.id ?? '',
          },
        },
        ctrl.signal,
        () => waitForReply(started, ctrl.signal),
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
    evaluating,
    evaluationDenied,
    replayMissing,
    closeEvaluation,
    sample,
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
