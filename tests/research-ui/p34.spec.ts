import { test, expect, type Page } from '@playwright/test'
const link = (page: Page, name: string) =>
  page.locator('.rail nav').getByRole('link', { name, exact: true })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const datasets = (page: Page) => page.getByRole('button', { name: /^题集管理 ·/ })
const tasks = (page: Page) => page.getByRole('button', { name: /^评测任务 ·/ })
const recent = (page: Page) => page.getByRole('region', { name: '最近评测' })
async function unobstructed(page: Page) {
  await expect
    .poll(() =>
      link(page, '评测中心').evaluate((el) => {
        const r = el.getBoundingClientRect()
        const nav = el.closest('nav')!.getBoundingClientRect()
        return (
          r.top >= nav.top &&
          r.bottom <= nav.bottom &&
          el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
        )
      }),
    )
    .toBe(true)
}
for (const [width, height] of [
  [1440, 900],
  [1366, 720],
  [1280, 600],
  [1024, 420],
  [390, 844],
]) {
  test('P34 首页主导航 → 题集管理 → 评测任务 ' + width + '×' + height, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/home')
    await expect(page.getByText(/已发布 6 .*6 份/).first()).toBeVisible({ timeout: 25000 })
    await expect(page.locator('.rail nav a')).toHaveCount(12)
    const entry = link(page, '评测中心')
    if (height > 600) {
      await button(page, '展开').click()
      await expect(button(page, '收起')).toHaveAttribute('aria-expanded', 'true')
      await expect(page.locator('.rail nav .nav-group').last()).toContainText(
        /知识治理.*问答明细.*评测中心/,
      )
    } else {
      if (height === 420) {
        await page.locator('.rail nav').hover()
        await page.mouse.wheel(0, 800)
      }
      await unobstructed(page)
      await entry.hover()
      await expect(page.getByRole('tooltip')).toHaveText('评测中心')
      await page.mouse.move(500, 150)
      await link(page, '问答明细').press('Tab')
      await expect(entry).toBeFocused()
      await expect(page.getByRole('tooltip')).toHaveText('评测中心')
    }
    await unobstructed(page)
    if (height === 600) await page.keyboard.press('Enter')
    else await entry.click()
    await expect(datasets(page)).toHaveAttribute('aria-pressed', 'true')
    if (width === 390) await expect(button(page, '展开')).toHaveAttribute('aria-expanded', 'false')
    await expect(entry).toHaveAttribute('aria-current', 'page')
    await tasks(page).click()
    await expect(tasks(page)).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.empty-tasks')).toContainText('暂无评测任务')
    await unobstructed(page)
    await page.goBack()
    await expect(datasets(page)).toHaveAttribute('aria-pressed', 'true')
    await page.goBack()
    await expect(recent(page)).toContainText('暂无评测任务')
    await recent(page).getByRole('link', { name: '进入评测中心' }).click()
    await expect(tasks(page)).toHaveAttribute('aria-pressed', 'true')
    await link(page, '评测中心').click()
    await expect(datasets(page)).toHaveAttribute('aria-pressed', 'true')
  })
}
test('P34 创建本地任务后刷新和返回仍是同一任务，再从侧栏进入时显示题集', async ({ page }) => {
  await page.goto('/home')
  await expect(page.getByText(/已发布 6 .*6 份/).first()).toBeVisible({ timeout: 25000 })
  await link(page, '评测中心').click()
  await button(page, '填入差旅示例').click()
  await button(page, '发布题集').click()
  await button(page, '知识调试').click()
  await button(page, '开始评测').click()
  const state = page.locator('.evaluation .state')
  await expect(state).toHaveText('已完成', { timeout: 15000 })
  const name = await page.locator('.evaluation h2').first().innerText()
  await page.reload()
  await expect(state).toHaveText('已完成')
  await link(page, '首页').click()
  await expect(recent(page)).toContainText('已执行 3/3')
  await page.goBack()
  await expect(state).toHaveText('已完成')
  await link(page, '首页').click()
  await recent(page).locator('a.entry').click()
  await expect(page.locator('.evaluation h2').first()).toHaveText(name)
  await link(page, '首页').click()
  await link(page, '评测中心').click()
  await expect(datasets(page)).toHaveAttribute('aria-pressed', 'true')
})
test('P34 无权身份看不到评测入口，直接访问受限', async ({ page }) => {
  await page.goto('/home')
  await button(page, '用户菜单').click()
  await page.getByRole('menuitem', { name: '退出登录' }).click()
  await button(page, '退出').click()
  await page.getByLabel('演示身份').selectOption('c')
  await button(page, '进入知识管理平台').click()
  await expect(page.locator('.rail nav a')).toHaveCount(2)
  await expect(link(page, '评测中心')).toHaveCount(0)
  await expect(recent(page)).toHaveCount(0)
  await page.goto('/operation/evaluations?tab=tasks')
  await expect(page.getByText('资料暂不可访问')).toBeVisible()
  await expect(page.locator('.evaluation')).toHaveCount(0)
})
test('P34 阅读者没有可用题集，先转到题集管理且不能打开不存在的任务', async ({ page }) => {
  await page.goto('/home')
  await button(page, '用户菜单').click()
  await page.getByRole('menuitem', { name: '退出登录' }).click()
  await button(page, '退出').click()
  await page.getByLabel('演示身份').selectOption('b')
  await button(page, '进入知识管理平台').click()
  await expect(page.locator('.rail nav a')).toHaveCount(5)
  await recent(page).getByRole('link', { name: '进入评测中心' }).click()
  await expect(page.locator('.empty-tasks')).toContainText('请先创建并发布题集')
  await expect(page.getByRole('link', { name: '问题跟踪', exact: true })).toHaveCount(0)
  await button(page, '新建任务').click()
  await expect(datasets(page)).toHaveAttribute('aria-pressed', 'true')
  await page.goto('/operation/evaluations?tab=tasks&taskId=unavailable')
  await expect(page.getByText(/评测链接无效/)).toBeVisible()
  await expect(page.locator('.evaluation .history,.evaluation .result')).toHaveCount(0)
})
