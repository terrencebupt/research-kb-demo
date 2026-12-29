const pre = 'https://www.medrxiv.org/content/medrxiv/early/2021/'
export const originals: Record<string, string> = {
  'A.pre.v1': pre + '07/10/2021.07.06.21260085.full.pdf',
  'A.journal': 'https://pmc-oa-opendata.s3.amazonaws.com/PMC8686571.1/PMC8686571.1.pdf',
  'B.pre.v1': pre + '07/11/2021.07.08.21259912.full.pdf',
  'B.notice.v2': pre + '08/05/2021.07.08.21259912.full.pdf',
  'B.pre.v3': pre + '08/19/2021.07.08.21259912.full.pdf',
  'B.journal':
    'https://cdn.fortunescholar.org/articles/efficacy-and-safety-of-andrographis-paniculata-extract-in-patients-with-mild.pdf',
}
export const presetAgentId = 'research-papers'
export const presetName = '公开论文示范库'
export const presetId = 'public-paper-sample'

export function sourcePath(
  library: string,
  item: string,
  n: number,
  page: number,
  start: number,
  extraction: string,
) {
  if (library === presetId)
    return Object.hasOwn(originals, item) ? originals[item] + '#page=' + page : ''
  return libraryPath(library, item, n, page, start, extraction)
}
export function libraryPath(
  library: string,
  item: string,
  n: number,
  page: number,
  start: number,
  extraction: string,
) {
  return (
    '/knowledge/' +
    library +
    '/' +
    item +
    '/preview?v=' +
    n +
    '&page=' +
    page +
    '&anchor=' +
    start +
    '&extraction=' +
    extraction
  )
}
