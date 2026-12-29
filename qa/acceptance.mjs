import { execFileSync } from 'node:child_process'
import { readFile, mkdir, readdir } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { chromium, expect as check } from '@playwright/test'

const expect = check.configure({ timeout: 15000 })
const oldEntry = '/research-kb-demo/assets/index-F7rKb8Fc.js'
const root = 'https://terrencebupt.github.io/research-kb-demo/'
const question = '穿心莲提取物能显著降低肺炎发生率吗？'
const dir = resolve('dist-pages')
const mode = JSON.parse(await readFile('qa/target.json', 'utf8'))
export async function verify() {
  await mkdir('artifacts/online', { recursive: true })
  for (const [bin, args] of [
    ['npm', ['run', 'build:pages']],
    ['node', ['scripts/stage-pages.mjs']],
    ['node', ['scripts/verify-pages.mjs']],
  ])
    execFileSync(bin, args, { stdio: 'inherit' })
  const release = JSON.parse(await readFile('dist-pages/release.json', 'utf8'))
  if (mode.expected) expect(release.content).toEqual(mode.expected)
  const browser = await chromium.launch()
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    serviceWorkers: 'block',
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  page.on('request', (r) => {
    if (r.url().includes('/api/') || (/^https?:/.test(r.url()) && !r.url().startsWith(root)))
      errors.push(r.url())
  })
  const box = page.getByRole('textbox', { name: '科研问题' })
  const entry = page.locator('script[type=module]').first()
  const turn = page.locator('.ag-turn')
  const button = (name) => page.getByRole('button', { name, exact: true })
  async function open(path = '') {
    await page.goto('about:blank')
    await page.goto(root + path)
    await expect(box).toBeVisible()
  }
  async function ask() {
    await box.fill(question)
    await box.press('Enter')
  }
  async function candidate(route) {
    const file =
      decodeURIComponent(route.request().url().slice(root.length).split('?')[0]) || 'index.html'
    const path = resolve(dir, file)
    if (!path.startsWith(dir + sep)) return route.abort()
    return route.fulfill({ path })
  }
  async function snapshot() {
    return page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const q = indexedDB.open('research-kb-demo-pages-v1')
        q.onsuccess = () => resolve(q.result)
        q.onerror = () => reject(q.error)
      })
      const object = db.transaction('meta').objectStore('meta')
      const read = (req) =>
        new Promise((resolve, reject) => {
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
      const [m, keys] = await Promise.all([read(object.get('active')), read(object.getAllKeys())])
      const legacy = Object.keys(sessionStorage)
        .filter((k) => k.startsWith('ais.paper.dialog.v1:'))
        .map((k) => sessionStorage.getItem(k))
      db.close()
      return {
        epoch: m.epoch,
        session: m.sessions.a.revision,
        access: m.knowledge.accessRevision,
        libraries: m.knowledge.libraries.map((l) => [
          l.id,
          l.revision,
          l.state,
          l.owner,
          l.grants,
          l.external,
          l.scope,
          l.items.map((i) => [i.id, i.grants]),
        ]),
        legacy,
        ordinary: (m.agents || [])
          .filter((a) => a.id === 'G')
          .flatMap((a) => a.turns.map((t) => [t.id, t.answerId, t.version, t.thread, t.answer])),
        turns: (m.agents || [])
          .filter((a) => a.id === 'research-papers')
          .flatMap((a) =>
            a.turns.map((t) => [t.id, t.answerId, t.version, t.thread, t.answer, t.feedback?.id]),
          ),
        tasks: keys.filter(
          (k) => Array.isArray(k) && k[1] === 'evaluations' && String(k[3]).startsWith('run/'),
        ),
      }
    })
  }
  try {
    if (!mode.expected) {
      await open()
      await expect(entry).toHaveAttribute('src', oldEntry)
      await ask()
      await expect(page.getByRole('article').last()).toContainText('0.112')
      // Materialize the platform's first-write sample libraries in the old version.
      const pristine = await snapshot()
      await page.goto(root + '#/agent/G/chat')
      const ordinary = page.getByLabel('提问', { exact: true })
      await ordinary.fill('本次归档要交什么？')
      await ordinary.press('Enter')
      await expect(page.locator('.ag-cite')).toContainText('第 12 页')
      const before = await snapshot()
      expect(before.ordinary).toHaveLength(1)
      // P15 also initializes the monthly sample table on first write.
      const table = pristine.libraries.find((x) => x[0] === 'S')[7]
      expect(table).toEqual([])
      table.push(['T1', {}])
      expect(before.libraries.slice(0, pristine.libraries.length)).toEqual(pristine.libraries)
      expect(before.libraries.slice(pristine.libraries.length).map((x) => x[0])).toEqual([
        'finance',
        'office',
      ])
      expect(before.legacy).toHaveLength(1)
      expect(before.legacy[0]).toContain(question)
      expect(before.turns).toHaveLength(0)
      await page.route(root + '**', candidate)
      await open('#/knowledge/assistant')
      await expect(page.locator('.legacy')).toContainText('旧版对话 · 仅存问题')
      await expect(page.locator('.legacy')).toContainText(question)
      await expect(turn).toHaveCount(0)
      expect(await snapshot()).toEqual(before)
      console.log('P23 old public entry, question-only migration and access snapshot verified')
    } else {
      const info = await page.request.get(root + 'release.json?check=' + mode.expected)
      expect(info.status()).toBe(200)
      expect(await info.json()).toEqual(release)
      const originals = (await readdir(dir + '/paper-originals')).map((f) => 'paper-originals/' + f)
      expect(originals).toHaveLength(6)
      for (const file of [
        'index.html',
        release.entry,
        'legacy.html',
        'pdf-credits.html',
        ...originals,
      ]) {
        const res = await page.request.get(root + file + '?check=' + mode.expected)
        expect(res.status()).toBe(200)
        expect((await res.body()).equals(await readFile(dir + '/' + file)), file).toBe(true)
      }
      console.log(
        'P23 verified live entry, JavaScript, legacy page, credits and six PDFs byte for byte',
      )
      await open()
    }
    await expect(entry).toHaveAttribute('src', '/research-kb-demo/' + release.entry)
    await expect(box).toBeVisible()
    await expect(page.getByLabel('核验方式')).toHaveCount(0)
    await ask()
    await expect(turn).toHaveCount(1)
    for (const value of ['0.039', '0.112']) await expect(turn).toContainText(value)
    await button('E2').press('Enter')
    const panel = page.getByRole('complementary', { name: '出处核验' })
    await expect(panel).toContainText('已高亮引文所在行 · 第 12 页')
    await expect(panel.locator('canvas')).toBeVisible()
    await button('关闭出处').click()
    await button('点赞').click()
    await expect(turn).toContainText('已赞')
    await page.screenshot({ path: 'artifacts/online/candidate.png' })
    await page.goto(root + '#/agent/evaluations')
    await button('填入差旅示例').click()
    await button('发布题集').click()
    await button('开始评测').click()
    await page.getByRole('link', { name: '查看评测报告' }).click()
    await expect(page.locator('.entry')).toHaveCount(3)
    const after = await snapshot()
    expect(after.tasks).toHaveLength(1)
    expect(after.turns).toHaveLength(1)
    if (!mode.expected) {
      await page.unroute(root + '**', candidate)
      await page.goto('about:blank')
      await page.goto(root + '#/home')
      await expect(page.locator('main')).toBeVisible()
      await expect(entry).toHaveAttribute('src', oldEntry)
      expect(await snapshot()).toEqual(after)
      await page.route(root + '**', candidate)
    }
    await open('#/demo/apps/research-papers/use')
    await expect(turn).toContainText('已赞')
    await page.reload()
    await expect(turn).toHaveCount(1)
    expect(await snapshot()).toEqual(after)
    console.log(
      'P23',
      mode.expected ? 'public release' : 'rollback and re-upgrade',
      'one unchanged answer, feedback, task and permission snapshot',
    )
    await page.goto(root + '#/knowledge/assistant?view=evaluation')
    await expect(page.getByText('69/70', { exact: true })).toBeVisible()
    await button('查看评测报告').click()
    await expect(page.locator('.entry')).toHaveCount(70)
    await page.locator('.entry[data-id="A01"]').click()
    await page.getByRole('link', { name: '跟踪问题' }).click()
    await button('登记问题').click()
    await expect(page.getByLabel('变更类型')).toHaveValue('标注争议')
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByRole('heading', { name: '问题跟踪' })).toBeVisible()
    await page.screenshot({ path: 'artifacts/online/issues.png' })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391)
    expect(errors).toEqual([])
    console.log(
      'P23 Pages verified',
      JSON.stringify(release),
      'no model calls, external requests or page errors',
    )
  } catch (e) {
    console.error(errors)
    await page.screenshot({ path: 'artifacts/online/failed.png' })
    throw e
  } finally {
    await browser.close()
  }
}
