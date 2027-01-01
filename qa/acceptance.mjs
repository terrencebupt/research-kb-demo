import { chromium, expect as check } from '@playwright/test'
import { readFile, readdir } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
const expect = check.configure({ timeout: 20000 })
export const root = 'https://terrencebupt.github.io/research-kb-demo/'
const dir = resolve('dist-pages')
const question = '正式版说穿心莲组肺炎发生率显著更低吗？'
const ready = (page) =>
  expect(page.getByText(/已发布 6\s*\/\s*6 份/).first()).toBeVisible({ timeout: 35000 })
const route = async (r) => {
  const file = resolve(
    dir,
    decodeURIComponent(new URL(r.request().url()).pathname.slice(new URL(root).pathname.length)) ||
      'index.html',
  )
  if (!file.startsWith(dir + sep)) return r.abort()
  return r.fulfill({ path: file })
}
async function state(page) {
  return page.evaluate(async () => {
    const read = (q) =>
      new Promise((ok, no) => {
        q.onsuccess = () => ok(q.result)
        q.onerror = () => no(q.error)
      })
    const db = await read(indexedDB.open('research-kb-demo-pages-v1'))
    const m = await read(db.transaction('meta').objectStore('meta').get('active'))
    db.close()
    return {
      epoch: m.epoch,
      libraries: m.knowledge.libraries.map((l) => [
        l.id,
        l.owner,
        l.state,
        l.grants,
        l.items.map((i) => [i.id, i.grants, i.published]),
      ]),
      turns: m.agents.flatMap((a) =>
        a.turns.map((t) => [a.id, t.id, t.answerId, t.answer, t.feedback?.id]),
      ),
      job: m.paperInstall,
    }
  })
}
async function ordinary(p) {
  await p.goto(root + '#/agent/G/chat')
  const f = p.getByLabel('提问', { exact: true })
  await f.fill('本次归档要交什么？')
  await f.press('Enter')
  await expect(p.locator('.ag-turn').last()).toContainText('本次归档需交行程单和费用凭证')
  await expect(p.locator('.ag-turn').last().locator('.ag-cite')).toContainText('第 12 页')
}
async function checkUpgrade(browser) {
  const p = await browser.newPage({ serviceWorkers: 'block' })
  await ordinary(p)
  const old = await state(p)
  expect(old.turns.length).toBeGreaterThan(0)
  await p.goto('about:blank')
  await p.route(root + '**', route)
  await p.goto(root)
  await ready(p)
  await p.getByRole('link', { name: '前往问答', exact: true }).click()
  const box = p.getByLabel('科研问题', { exact: true })
  await box.fill(question)
  await box.press('Enter')
  await expect(p.locator('.ag-turn')).toContainText('0.112')
  const after = await state(p)
  expect(after.epoch).toBe(old.epoch)
  expect(after.libraries).toEqual(expect.arrayContaining(old.libraries))
  expect(after.turns).toEqual(expect.arrayContaining(old.turns))
  expect(after.turns.length).toBe(old.turns.length + 1)
  await p.goto('about:blank')
  await p.unroute(root + '**', route)
  await ordinary(p)
  const restored = await state(p)
  expect(restored.libraries).toEqual(after.libraries)
  expect(restored.turns).toEqual(expect.arrayContaining(after.turns))
  expect(restored.job).toEqual(after.job)
  await p.goto('about:blank')
  await p.route(root + '**', route)
  await p.goto(root)
  await ready(p)
  expect(await state(p)).toEqual(restored)
  console.log('PASS upgrade, previous release rollback with ordinary write, and second upgrade')
  await p.close()
}
async function tour(browser, release, live, width) {
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    locale: 'zh-CN',
    serviceWorkers: 'block',
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
  })
  await page.route('**/*', (r) => {
    const url = r.request().url()
    if (!/^https?:/.test(url)) return r.continue()
    if (!url.startsWith(root) || url.includes('/api/')) {
      errors.push(url)
      return r.abort()
    }
    return live ? r.continue() : route(r)
  })
  await page.goto(root)
  await expect(page).toHaveURL(/#\/home$/)
  await expect(page.locator('script[type=module]').first()).toHaveAttribute(
    'src',
    '/research-kb-demo/' + release.entry,
  )
  await ready(page)
  const link = (name) => page.getByRole('link', { name, exact: true }).click()
  const button = (name) => page.getByRole('button', { name, exact: true })
  const fit = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width + 1,
    )
  await fit()
  await link('前往问答')
  const input = page.getByLabel('科研问题', { exact: true })
  await input.fill(question)
  await input.press('Enter')
  await button('停止核验').click()
  await expect(input).toHaveValue(question)
  await expect(page.locator('.ag-turn[data-answer]')).toHaveCount(0)
  const start = Date.now()
  await input.press('Enter')
  await expect(button('停止核验')).toBeVisible()
  const row = page.locator('.ag-turn[data-answer]')
  await expect(row).toContainText('0.112')
  expect(Date.now() - start).toBeGreaterThanOrEqual(490)
  await expect(row).toContainText('0.039')
  await expect(row).toContainText('撤回')
  await fit()
  const id = await row.getAttribute('data-answer')
  for (const [i, n] of [3, 12, 1].entries()) {
    const c = row.locator('.sources button').nth(i)
    await expect(c).toContainText('第 ' + n + ' 页')
    await c.press('Enter')
    const panel = page.getByRole('complementary', { name: '出处核验' })
    await expect(panel).toContainText('已高亮引文所在行')
    await button('关闭出处').press('Enter')
    await expect(c).toBeFocused()
  }
  await page.screenshot({ path: 'artifacts/online/chat-' + width + '.png' })
  await page.goto(root + '#/knowledge/assistant')
  await expect(row).toHaveAttribute('data-answer', id)
  await link('评测中心')
  await button('创建任务').click()
  await button('指定题目').click()
  await page.getByLabel('选择题号').fill('B01')
  await page.getByRole('checkbox', { name: /B01/ }).check()
  await button('开始评测').click()
  await link('查看评测报告')
  await page.locator('.entry[data-id="B01"]').click()
  await expect(page.locator('.snapshot .claim')).toHaveCount(3)
  await page.reload()
  await expect(page.locator('.snapshot')).toHaveAttribute('data-case', 'B01')
  await fit()
  await page.screenshot({ path: 'artifacts/online/report-' + width + '.png' })
  // Follow the public walkthrough from the reloaded B01 detail into the isolated lab.
  await button('关闭详情').click()
  await button('诊断对照 · 8 题').click()
  await button('跨题分析 · 8 题').click()
  const cohort = page.locator('.cohort')
  await expect(cohort.getByRole('button', { name: /^原始召回/ })).toContainText('6 / 7')
  await button('N07 证据筛选 · 1 题').click()
  await cohort.locator('.records button').filter({ hasText: 'T02' }).click()
  await expect(page.locator('dialog .inspect .spread strong')).toContainText('N07')
  await fit()
  await page.screenshot({ path: 'artifacts/online/diagnosis-' + width + '.png' })
  await button('关闭详情').click()
  console.log('PASS', width, 'B01 report to eight-case diagnosis, T02 at N07')
  await page.goto(root + '#/knowledge/assistant?view=evaluation')
  await expect(page).toHaveURL(/#\/operation\/evaluations/)
  await expect(page.getByText('69/70', { exact: true })).toBeVisible()
  await ordinary(page)
  expect(errors).toEqual([])
  console.log(
    'PASS',
    width,
    'home, stop, focus, 3 original highlights, B01 report, old routes, ordinary assistant, zero model requests',
  )
  await page.close()
}
export async function verify(release, target) {
  const live = !!target.expected
  expect(release.content).toBe(target.expected || target.candidate)
  expect(release.source).toBe(target.source)
  for (let i = 0; i < 24; i++) {
    const remote = await fetch(root + 'release.json?check=' + Date.now())
      .then((r) => r.json())
      .catch(() => null)
    if (remote?.content === (target.expected || target.previous)) break
    if (!live || i === 23) throw Error('Unexpected public release version')
    await sleep(6000)
  }
  if (live) {
    for (const file of [
      'index.html',
      release.entry,
      'legacy.html',
      'pdf-credits.html',
      ...(await readdir(dir + '/paper-originals')).map((f) => 'paper-originals/' + f),
    ]) {
      const res = await fetch(root + file + '?check=' + release.content)
      expect(res.status).toBe(200)
      expect(
        Buffer.from(await res.arrayBuffer()).equals(await readFile(resolve(dir, file))),
        file,
      ).toBe(true)
    }
  }
  const browser = await chromium.launch()
  try {
    const cases = [1440, 390].map((w) => tour(browser, release, live, w))
    if (!live) cases.push(checkUpgrade(browser))
    const results = await Promise.allSettled(cases)
    for (const result of results)
      if (result.status === 'rejected') {
        console.error(result.reason)
        process.exitCode = 1
      }
  } finally {
    await browser.close()
  }
}
