import { test, expect, type Page } from '@playwright/test'

const center = '/operation/evaluations'
const chat = '/agent/research-papers/chat'
const selected = async (page: Page, menu: string) => {
  const active = page.locator('.rail nav .active')
  await expect(active).toHaveCount(1)
  await expect(active).toHaveAttribute('href', menu)
  await expect(active).toHaveAttribute('aria-current', 'page')
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true })
test('P25 完整首页、原回答送评、跨页返回与对象失效', async ({ page }) => {
  await page.goto('/')
  await selected(page, '/home')
  await expect(page.locator('.rail nav a')).toHaveCount(12)
  await expect(page.getByText(/已发布 6 .*6 份/).first()).toBeVisible({ timeout: 25000 })
  await link(page, '前往问答').click()
  await selected(page, '/agent')
  await button(page, '穿心莲提取物能显著降低肺炎发生率吗？').click()
  await button(page, '评测回答').click()
  await selected(page, center)
  const execution = page.locator('.audit .execution')
  await expect(execution).toBeVisible()
  const id = await execution.getAttribute('data-answer-id')
  expect(id).toBeTruthy()
  await page.reload()
  await expect(execution).toHaveAttribute('data-answer-id', id!)
  await button(page, '返回科研助手').click()
  await expect(page.locator('.ag-turn')).toHaveAttribute('data-answer', id!)
  for (const bad of [
    '/knowledge/missing/evaluation',
    chat + '?view=evaluation&library=wrong',
    chat + '?view=evaluation&answer=unknown',
    center + '?taskId=unknown',
    center + '?app=G&library=B',
    center + '?library=A&library=B',
  ]) {
    await page.goto(bad)
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.locator('.audit,.metrics,.snapshot,.evaluation .panel')).toHaveCount(0)
  }
})
test('P25 旧评测任务、报告、过滤及问题单共用一个菜单，错误对象下隐藏复制与导出', async ({
  page,
}) => {
  await page.goto('/agent/evaluations')
  await selected(page, center)
  await button(page, '填入差旅示例').click()
  await button(page, '发布题集').click()
  await button(page, '开始评测').click()
  await link(page, '查看评测报告').click()
  await selected(page, center)
  await expect(page.locator('.report .entry')).toHaveCount(3)
  await page.locator('.report .entry').first().click()
  await expect(page.locator('.snapshot')).toContainText('行程单')
  const old = new URL(page.url())
  old.pathname = old.pathname.replace('/operation/', '/agent/')
  old.searchParams.set('search', 'TR-01')
  old.searchParams.set('group', '全部')
  await page.goto(old.href)
  await expect(page.locator('.snapshot')).toHaveAttribute('data-case', 'TR-01')
  await expect(button(page, '下一题')).toBeDisabled()
  await selected(page, center)
  old.searchParams.set('library', 'B')
  await page.goto(old.href)
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(button(page, '复制链接')).toHaveCount(0)
  await expect(button(page, '导出当前范围')).toHaveCount(0)
  await expect(page.locator('main')).not.toContainText('行程单')
  await page.goto('/agent/evaluations/issues')
  await expect(page.locator('.issues')).toBeVisible()
  await selected(page, center)
})
test('P25 旧版科研核验可在手机查看，保留冻结分数与不同的运行进度', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/knowledge/assistant?view=evaluation')
  await selected(page, center)
  await expect(page.getByText('69/70', { exact: true })).toBeVisible()
  await expect(page.getByText('历史实测', { exact: false }).first()).toBeVisible()
  await expect(button(page, '开始评测')).toHaveCount(0)
  await link(page, '题集管理').click()
  await page.getByLabel('题集名称').fill('历史回放验证')
  await button(page, '发布题集').click()
  await button(page, '开始评测').click()
  await expect(page.getByLabel('任务进度')).toHaveAttribute('max', '70')
  await link(page, '查看评测报告').click({ timeout: 24000 })
  await expect(page.locator('.report .entry')).toHaveCount(70)
  await selected(page, center)
  await page.getByLabel('题目范围').selectOption('未通过')
  await expect(page.locator('.report .entry')).toHaveCount(1)
  await page.locator('.report .entry').click()
  await link(page, '跟踪问题').click()
  await expect(page.getByRole('heading', { name: '登记评测问题' })).toBeVisible()
  await selected(page, center)
  await link(page, '返回评测工作区').click()
  await expect(page.locator('.snapshot')).toHaveAttribute('data-case', 'A01')
  await expect(page.locator('.report .entry')).toHaveCount(1)
})
