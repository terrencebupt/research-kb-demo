import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
async function enter(page: Page) {
  await page.goto('/home')
  await expect(page.getByText(/已发布 6\s*\/\s*6 份/).first()).toBeVisible({ timeout: 20000 })
}

test('P31 T07 从 B01 生成单条错引，恢复后必须独立复测才可关单，重开清除旧判定', async ({
  page,
}) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const note = page.getByLabel('操作理由')
  await enter(page)
  const follow = (name: string) => page.getByRole('link', { name, exact: true }).click()
  await follow('评测中心')
  await button('创建任务').click()
  await button('开始评测').click()
  await follow('查看评测报告')
  await page.locator('.entry').filter({ hasText: 'B01' }).first().click()
  await button('演练 E1 错引').click()
  await expect(page.getByText(/模拟故障 · 只将 E1/)).toBeVisible()
  await page.getByRole('link', { name: '跟踪问题', exact: true }).click()
  await button('登记问题').click()
  const score = page.locator('.comparison strong')
  await expect(score).toHaveText(['匹配 3/3', '匹配 2/3'])
  await note.fill('原文已核对，恢复正式版第 3 页')
  await button('关联变更').click()
  await expect(button('恢复 E1 并复测')).toBeEnabled()
  await note.fill('复测前不得关单')
  await expect(button('人工确认关闭')).toBeDisabled()
  await button('恢复 E1 并复测').click()
  await expect(score).toHaveText(['匹配 3/3', '匹配 2/3', '匹配 3/3'])
  await note.fill('核对变更和三条引用')
  await button('人工确认关闭').click()
  await expect(button('重开问题')).toBeVisible()
  await follow('并排查看回答、证据和执行节点 ↗')
  await expect(page.locator('.entry').filter({ hasText: 'B01' }).first()).toContainText('已关闭')
  await follow('查看关联问题 ↗')
  await expect(button('重开问题')).toBeVisible()
  await page.reload()
  await expect(score).toHaveText(['匹配 3/3', '匹配 2/3', '匹配 3/3'])
  await page.setViewportSize({ width: 390, height: 844 })
  await note.fill('重新核对引用')
  await button('重开问题').click()
  await expect(score).toHaveText(['匹配 3/3', '匹配 2/3'])
  await expect(page.locator('.issues aside a')).toHaveCount(1)
  await expect(page.locator('.issues')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('P31 反馈明细定位上轮与治理，登记去重，实库与执行记录分列', async ({ page }) => {
  await enter(page)
  const follow = (name: string) => page.getByRole('link', { name, exact: true }).click()
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await follow('科研助手 · 公开论文示范库')
  const questions = ['穿心莲提取物能显著降低肺炎发生率吗？', '那预印本呢？']
  for (const [j, q] of questions.entries()) {
    await page.getByRole('textbox', { name: '科研问题' }).fill(q)
    await click('发送')
    await expect(page.getByRole('button', { name: '点踩' })).toHaveCount(j + 1)
  }
  await page.getByRole('button', { name: '点踩' }).last().click()
  await page.getByRole('checkbox', { name: '不准确' }).check()
  await page.getByRole('textbox', { name: '补充说明' }).fill('核对预印本第 12 页')
  await click('提交反馈')
  await expect(page.getByRole('link', { name: '跟踪问题' })).toBeVisible()
  await follow('反馈明细')
  const scope = page.getByLabel('记录范围')
  await expect(scope).toHaveValue('业务记录')
  await expect(page.getByRole('row').filter({ hasText: questions[1] })).toHaveCount(0)
  await scope.selectOption({ label: '演示记录' })
  await expect(page.getByRole('row').filter({ hasText: questions[1] })).toContainText(
    '核对预印本第 12 页',
  )
  await click('详情')
  const drawer = page.getByRole('dialog')
  await expect(drawer).toContainText('第 2 轮')
  await follow('跟踪问题')
  await click('登记问题')
  await page.getByLabel('责任环节').selectOption({ label: '引用定位' })
  await click('分派')
  await expect(page.getByText(/分派 · 引用定位/)).toBeVisible()
  await follow('查看原记录 ↗')
  await follow('跟踪问题')
  await expect(page.locator('.issues aside a')).toHaveCount(1)
  await follow('查看原记录 ↗')
  await page.getByRole('link', { name: /^上轮 ·/ }).click()
  await expect(drawer).toContainText('第 1 轮')
  await expect(drawer).toContainText('回答时治理 · 显著性变化')
  await page.getByRole('link', { name: /^当前治理/ }).click()
  await expect(page.getByRole('heading', { name: '穿心莲提取物 · 肺炎发生率' })).toBeVisible()
  const issue = page.getByRole('dialog', { name: '问题详情' })
  await issue.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(issue).toHaveCount(0)
  await follow('知识资产分析')
  await expect(
    page.getByRole('region', { name: '科研知识资产' }).getByRole('row').last().getByRole('cell'),
  ).toHaveText(['公开论文示范库', '6', '2', '7 ↗', '5'])
  await follow('模型消费分析')
  await expect(page.getByRole('region', { name: '科研执行方式' }).locator('b')).toHaveText([
    '2',
    '0',
    '0',
    '0',
    '0',
    '0',
  ])
})
