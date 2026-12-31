import { expect, test, type Page } from '@playwright/test'

const appPath = '/agent/research-papers/chat'
const question = '穿心莲提取物能显著降低肺炎发生率吗？'
const field = (page: Page) => page.getByRole('textbox', { name: '科研问题' })
const identity = (page: Page) =>
  page.locator('.ag-turn').evaluate((el) => ({
    version: el.getAttribute('data-version'),
    thread: el.getAttribute('data-thread'),
    turn: el.getAttribute('data-turn'),
    answer: el.getAttribute('data-answer'),
  }))

test('P18 并发首次进入、连续刷新、从列表及旧渠道返回均定位同一轮', async ({ page, context }) => {
  const second = await context.newPage()
  await Promise.all([page.goto('/knowledge/assistant'), second.goto(appPath)])
  for (const tab of [page, second]) {
    await expect(tab).toHaveURL(new RegExp(appPath + '$'))
    await expect(field(tab)).toBeVisible()
  }
  await field(page).fill(question)
  await field(page).press('Enter')
  await expect(page.locator('.ag-turn')).toContainText('显著性变化')
  const ids = await identity(page)
  expect(ids.version).toBe('1')
  for (const id of [ids.thread, ids.turn, ids.answer]) expect(id).toBeTruthy()
  await page.getByRole('button', { name: '点赞', exact: true }).click()
  await expect(page.locator('.ag-turn')).toContainText('已赞')
  for (const p of [page, page, second]) {
    await p.reload()
    await expect(p.locator('.ag-turn')).toContainText('已赞')
    expect(await identity(p)).toEqual(ids)
  }
  await page.locator('.ag-side').getByRole('link', { name: '智能体', exact: true }).click()
  const link = page.getByRole('link', { name: '科研论文助手 · 历史回放', exact: true })
  await expect(link).toHaveCount(1)
  await link.click()
  await expect(page).toHaveURL(new RegExp(appPath + '$'))
  expect(await identity(page)).toEqual(ids)
  await page.goto('/demo/apps/research-papers/use')
  expect(await identity(page)).toEqual(ids)
  await page.getByRole('link', { name: '问答详情', exact: true }).click()
  const detail = page.getByRole('dialog', { name: '问答详情' })
  for (const text of [question, ids.answer!, ids.thread!, '0.112', '0.039', '点赞'])
    await expect(detail).toContainText(text)
  await expect(detail.getByRole('link', { name: /第 12 页/ })).toHaveAttribute(
    'href',
    /^https:.*#page=12$/,
  )
  await expect(detail).not.toContainText('查看 3 次调用样例')
})
test('P18 手动选证后刷新及送评均不重发，普通问答与科研问答隔离', async ({ page }) => {
  let calls = 0
  await page.route('**/api/paper-model', (route) => {
    calls++
    return route.fulfill({ json: { model: 'P18-test', order: ['E2'], tokens: 31 } })
  })
  await page.goto(appPath)
  await page.getByLabel('核验方式').selectOption({ label: 'DeepSeek 核验' })
  await page.getByRole('button', { name: question, exact: true }).click()
  const turn = page.locator('.ag-turn')
  await expect(turn).toContainText('P18-test')
  const ids = await identity(page)
  await page.reload()
  await expect(turn).toContainText('P18-test')
  await turn.getByText('核验过程').click()
  await expect(turn).toContainText('选择 E2')
  await turn.getByRole('button', { name: '评测回答' }).click()
  await page.getByRole('button', { name: '跨版错引', exact: true }).click()
  await expect(page.getByText('原文匹配 2/3')).toBeVisible()
  await page.getByRole('button', { name: '返回科研助手' }).click()
  expect(await identity(page)).toEqual(ids)
  await page.goto('/agent/G/chat')
  await page.getByRole('button', { name: '本次归档要交什么？' }).click()
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await expect(page.locator('.ag-cite')).toContainText('第 12 页')
  await expect(page.locator('.paper-response')).toHaveCount(0)
  await page.goto('/knowledge/assistant')
  await expect(turn).toContainText('P18-test')
  expect(await identity(page)).toEqual(ids)
  expect(calls).toBe(1)
})
test('P18 错误库参数和未开通渠道不会降级为公开助手', async ({ page }) => {
  await page.goto('/knowledge/assistant?library=missing')
  await expect(page.locator('main')).toContainText('无权')
  await expect(field(page)).toHaveCount(0)
  await page.goto(appPath + '?library=missing')
  await expect(page.locator('main')).toContainText('绑定已变更')
  await expect(field(page)).toHaveCount(0)
  await page.goto('/demo/apps/research-papers/channel/sdk')
  await expect(page.locator('main')).toContainText('渠道不可用')
  await expect(field(page)).toHaveCount(0)
})
