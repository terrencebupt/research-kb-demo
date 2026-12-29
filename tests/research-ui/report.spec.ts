import { test, expect, type Page } from '@playwright/test'
import type { Snapshot } from '../../src/domain/evaluationReport'
import { readFile } from 'node:fs/promises'
async function center(page: Page) {
  await page.goto('/knowledge/assistant?view=evaluation')
  await expect(page.getByText('69/70', { exact: true })).toBeVisible()
}
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
async function openReport(p: Page) {
  await center(p)
  await button(p, '查看评测报告').click()
  await expect(p.locator('.report .entry')).toHaveCount(70)
}
test('P21 遍历 70 题，按保存批次逐项验证问题、上轮、屏蔽、回答、引文、判定和执行', async ({
  page,
}) => {
  test.setTimeout(120000)
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/')) requests.push(r.url())
  })
  await openReport(page)
  const saved = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const op = indexedDB.open('ais-knowledge-demo')
      op.onsuccess = () => resolve(op.result)
      op.onerror = () => reject(op.error)
    })
    const req = db.transaction('meta').objectStore('meta').getAll()
    const rows = await new Promise<Snapshot[]>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    db.close()
    return rows.find((r) => r.legacy)!
  })
  expect(saved.task.rows).toHaveLength(70)
  await page.locator('.entry').first().click()
  let prior = 0,
    masked = 0,
    empty = 0
  for (const [i, c] of saved.dataset.rows.entries()) {
    const panel = page.locator('.snapshot[data-case="' + c.id + '"]')
    const row = saved.task.rows[i],
      out = row.attempts[0].output!
    await expect(panel.locator('.question')).toHaveText(c.question)
    await expect(panel.locator('.full-answer')).toHaveText(out.text)
    await expect(panel.locator('header strong')).toHaveText(row.status)
    await expect(panel.locator('.execution')).toHaveAttribute('data-execution', out.trace.id)
    await expect(panel.locator('.execution li')).toHaveCount(out.trace.nodes.length)
    await expect(panel.locator('.required')).toHaveCount(c.trial!.required.length)
    await expect(panel.locator('.required a')).toHaveCount(c.trial!.required.length)
    await expect(panel.locator('.reference')).toHaveCount(
      out.paper!.proofs!.filter((p) => p.reference).length,
    )
    for (const [j, t] of out.paper!.targets!.entries())
      await expect(panel.locator('.required').nth(j)).toContainText(t.label)
    if (c.trial!.previous) {
      prior++
      await expect(panel.locator('.prior')).toContainText(c.trial!.previous)
    }
    if (c.trial!.remove.length) {
      masked++
      await expect(panel.locator('.mask')).toContainText(c.trial!.remove.join('、'))
    }
    if (!out.sources.length) {
      empty++
      await expect(panel).toContainText('无观点输出')
    }
    await expect(panel.locator('blockquote')).toHaveText(out.sources.map((s) => s.quote))
    if (i < 69) await button(page, '下一题').click()
  }
  expect([prior, masked, empty]).toEqual([10, 6, 4])
  await expect(button(page, '下一题')).toBeDisabled()
  await button(page, '上一题').click()
  const prev = saved.dataset.rows[68].id
  await expect(page.locator('.snapshot')).toHaveAttribute('data-case', prev)
  const direct = page.url()
  await page.reload()
  await expect(page.locator('.snapshot')).toHaveAttribute('data-case', prev)
  await button(page, '关闭详情').click()
  await page.getByLabel('题目范围').selectOption('有上轮')
  await expect(page.locator('.entry')).toHaveCount(10)
  await page.locator('.entry').first().click()
  await button(page, '关闭详情').click()
  await expect(page.locator('.entry')).toHaveCount(10)
  await page.goto(direct)
  await expect(page.locator('.snapshot')).toHaveAttribute('data-case', prev)
  expect(requests).toEqual([])
})
test('P21 指标分母、漏标 E4、版本零命中、筛选导出和未测', async ({ page }) => {
  await center(page)
  await page.getByRole('button', { name: /引用正确.*138\/139/ }).click()
  await expect(page.locator('.entry')).toHaveCount(139)
  await button(page, '未命中 1').click()
  await expect(page.locator('.entry')).toHaveCount(1)
  const file = page.waitForEvent('download')
  await button(page, '导出当前范围').click()
  const data = JSON.parse(await readFile(await (await file).path(), 'utf-8'))
  expect(data.objects).toMatchObject([{ id: 'A01', anchor: 'claim-E4' }])
  expect(data.rows).toHaveLength(1)
  await page.locator('.entry').click()
  await expect(page.locator('.claim.focused')).toContainText('aRR 0.62')
  await expect(page.locator('.claim.focused a')).toHaveAttribute('href', /#page=21$/)
  await expect(page.locator('.snapshot')).toContainText('补标 P12.1')
  await expect(page.locator('.snapshot')).toContainText('冻结 P6.1')
  await button(page, '关闭详情').click()
  for (const [metric, count] of [
    ['观点覆盖', 137],
    ['题目通过', 70],
    ['原文落点', 147],
  ] as const) {
    await page.locator('.cards button').filter({ hasText: metric }).click()
    await expect(page.locator('.entry')).toHaveCount(count)
  }
  await page.locator('.cards button').filter({ hasText: '版本不符' }).click()
  await expect(page.locator('.empty')).toContainText('已筛选 70 道题')
  await button(page, '全部对象 70').click()
  await expect(page.locator('.entry')).toHaveCount(70)
  await page.getByLabel('搜索题号或问题').fill('not-present-in-dataset')
  await button(page, '搜索').click()
  await expect(page.locator('.cards button:disabled')).toHaveCount(6)
  await expect(page.locator('.cards').first()).toContainText('未测')
})
test('P21 六个错误注入副本与同题比较分类均可下钻', async ({ page }) => {
  await center(page)
  await button(page, '错误注入').click()
  for (let i = 0; i < 6; i++) {
    await button(page, '对比副本').nth(i).click()
    const columns = page.locator('.faults .pair section')
    await expect(columns).toHaveCount(2)
    expect(await columns.first().locator('article').allTextContents()).not.toEqual(
      await columns.last().locator('article').allTextContents(),
    )
    await button(page, '收起').click()
  }
  await button(page, '示范库回归').click()
  await button(page, '开始评测 · 70 题').click()
  await button(page, '并排比较').click()
  await button(page, '持续失败 1').click()
  await expect(page.locator('.entry')).toHaveCount(1)
  await page.locator('.entry').click()
  await expect(page.locator('.full-answer')).toHaveCount(2)
  await expect(page.locator('.diff')).toContainText('执行标识不同')
  const ids = await page
    .locator('.execution')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-execution')))
  expect(new Set(ids).size).toBe(2)
  await button(page, '关闭详情').click()
  await button(page, '两次均通过 69').click()
  await expect(page.locator('.entry')).toHaveCount(69)
  for (const filter of ['新增失败', '修复', '不可比']) {
    await button(page, filter + ' 0').click()
    await expect(page.locator('.empty')).toBeVisible()
  }
})
test('P21 工作区制度题结果可定位，撤销应用后深链不可读', async ({ page }) => {
  await page.goto('/agent/evaluations')
  await button(page, '填入差旅示例').click()
  await button(page, '发布题集').click()
  await button(page, '开始评测').click()
  await page.getByRole('link', { name: '查看评测报告' }).click()
  await page.locator('.entry').first().click()
  await expect(page.locator('.full-answer')).toContainText('行程单')
  await expect(page.locator('.cards button')).toHaveCount(4)
  await expect(page.locator('.cards')).toContainText('检索命中')
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const op = indexedDB.open('ais-knowledge-demo')
      op.onsuccess = () => resolve(op.result)
      op.onerror = () => reject(op.error)
    })
    const tx = db.transaction('meta', 'readwrite'),
      store = tx.objectStore('meta'),
      req = store.get('active')
    req.onsuccess = () => {
      const m = req.result
      m.agents.find((a: { id: string }) => a.id === 'G').deleted = true
      store.put(m, 'active')
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  })
  await page.reload()
  await expect(page.locator('.report [role=alert]')).toContainText('记录不可用')
  await expect(page.locator('.full-answer')).toHaveCount(0)
})
