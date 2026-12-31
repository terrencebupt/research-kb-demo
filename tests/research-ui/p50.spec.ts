import { test, expect } from '@playwright/test'
import type { Outline } from '../../src/domain/paperGeneration'

test('P50 原问答和严格任务使用独立生成职责，不自动重试或以降级冒充成功', async ({ page }) => {
  test.setTimeout(90000)
  let calls = 0
  await page.route('**/api/paper-model', async (route) => {
    if (route.request().method() !== 'POST')
      return route.fulfill({ json: { enabled: true, model: 'fixture' } })
    const body = route.request().postDataJSON()
    expect(body.mode).toBe('generate')
    calls++
    const paragraphs = (body.outline as Outline).map(({ id, refs, units }) => ({
      id,
      refs,
      text: units.map((u) => u.at(-1)).join(''),
    }))
    if (calls === 2) paragraphs[0].text += '疗效确定。'
    await route.fulfill({ json: { model: 'fixture', finish: 'stop', tokens: 57, paragraphs } })
  })
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await page.goto('/home')
  await expect(page.getByText(/已发布 6\s*\/\s*6/).first()).toBeVisible({ timeout: 35000 })
  await page.goto('/agent')
  await page.getByRole('link', { name: '科研助手 · 公开论文示范库', exact: true }).click()
  await page.getByLabel('核验方式').selectOption('generate')
  for (let i = 1; i <= 2; i++) {
    await page
      .getByLabel('科研问题', { exact: true })
      .fill('正式版说穿心莲组肺炎发生率显著更低吗？')
    await click('发送')
    await expect(page.locator('.ag-turn')).toHaveCount(i)
    const last = page.locator('.ag-turn').last()
    await expect(last).toContainText(i === 1 ? '受约束生成' : '本地降级')
    await expect(last).not.toContainText('疗效确定。')
  }
  await page.goto('/home')
  await page.getByRole('link', { name: '评测中心', exact: true }).click()
  await click('创建任务')
  await click('指定题目')
  await page.getByLabel('选择题号').fill('B01')
  await page.getByRole('checkbox', { name: /B01/ }).check()
  await page.getByLabel(/使用服务端模型核验/).check()
  const approve = page.getByLabel('已了解费用并授权本次调用')
  await approve.check()
  await page.getByLabel('模型职责').selectOption({ label: '受约束生成（逐段校验）' })
  await expect(approve).not.toBeChecked()
  await approve.check()
  await click('开始评测')
  await page.getByRole('link', { name: '查看评测报告', exact: true }).click()
  await page.locator('button.entry').click()
  await expect(page.getByRole('dialog', { name: '逐题详情' })).toContainText('0.112')
  expect(calls).toBe(3)
})
