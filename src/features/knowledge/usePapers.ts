import { ref, shallowRef, watch } from 'vue'
import { useSession } from '../../application/session'
import { readPaperShelf } from '../../application/service'
import { published } from '../../domain/documents'
import { effective, type LibraryView } from '../../domain/knowledge'
export function usePapers(props: { library?: LibraryView; appId?: string }) {
  const s = useSession()
  const shelf = shallowRef<Awaited<ReturnType<typeof readPaperShelf>>>()
  const error = ref(''),
    busy = ref(false)
  async function load() {
    const ticket = ++generation
    shelf.value = undefined
    error.value = ''
    if (!s.data || !props.library?.research) return
    try {
      const data = await readPaperShelf(s.data.context, props.library.id, props.appId)
      if (ticket === generation) shelf.value = data
    } catch (e) {
      if (ticket === generation) error.value = (e as Error).message
    }
  }
  let generation = 0
  watch(
    () =>
      [
        props.appId,
        props.library?.id,
        props.library?.research,
        props.library?.revision,
        s.role,
        s.data?.authRevision,
        s.data?.knowledge.accessRevision,
        s.data?.context.session,
        props.library?.items
          .map((i) => {
            const v = published(i)
            return [i.id, i.access, i.published, v && effective(v)].join('-')
          })
          .join(','),
      ].join('/'),
    load,
    { immediate: true, flush: 'sync' },
  )

  return { shelf, error, load, busy }
}
