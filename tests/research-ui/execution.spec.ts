import { test, expect } from '@playwright/test'
const question = '穿心莲提取物能显著降低肺炎发生率吗？'
const path = '/agent/research-papers/chat'
test('P19 五个入口回看同一执行，刷新与分享均不重复请求', async ({ page, context }) => {
  let count = 0
  await context.route('**/api/paper-model', (route) => {
    count++
    return route.fulfill({ json: { model: 'trace-demo', tokens: 31, order: ['E2'] } })
  })
  await page.goto(path)
  await page.getByLabel('核验方式').selectOption({ label: 'DeepSeek 核验' })
  await page.getByRole('button', { name: question, exact: true }).click()
  const t = page.locator('.ag-turn')
  await expect(t).toContainText('trace-demo')
  const id = await t.getAttribute('data-execution'),
    answer = await t.getAttribute('data-answer')
  expect(id).toBeTruthy()
  expect(answer).toBeTruthy()
  await page.getByRole('button', { name: '点赞', exact: true }).click()
  await expect(t).toContainText('已赞')
  await page.getByRole('button', { name: '评测回答' }).click()
  const run = '.audit .execution'
  await expect(page.locator(run)).toHaveAttribute('data-execution', id!)
  await expect(page.locator(run)).toHaveAttribute('data-answer-id', answer!)
  await page.reload()
  await expect(page.locator(run)).toHaveAttribute('data-execution', id!)
  const second = await context.newPage()
  await second.goto(page.url())
  await expect(second.locator(run)).toHaveAttribute('data-execution', id!)
  await second.goto(path + '?view=evaluation&answer=unknown')
  await expect(second.getByText('原回答不可访问', { exact: false })).toBeVisible()
  await expect(second.locator('.audit')).toHaveCount(0)
  await page.getByRole('button', { name: '返回科研助手' }).click()
  await page.getByRole('link', { name: '问答详情', exact: true }).click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.locator('.execution')).toHaveAttribute('data-execution', id!)
  await drawer.getByText(/执行轨迹/).click()
  await expect(drawer).toContainText('E1、E3')
  await drawer.getByRole('link', { name: '查看反馈' }).click()
  await expect(drawer.locator('.execution')).toHaveAttribute('data-execution', id!)
  await drawer.getByText(/查看本次模型调用/).click()
  await drawer.getByRole('link', { name: '核对模型调用明细' }).click()
  const row = page.getByRole('region', { name: '调用明细' }).locator('tbody tr')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText(id!)
  await expect(row).toContainText(answer!)
  await row.getByRole('link', { name: '查看关联问答' }).click()
  await expect(drawer.locator('.execution')).toHaveAttribute('data-execution', id!)
  expect(count).toBe(1)
})
test('P19 非法证据编号与敏感响应被隔离，本地回答保留可核验的最终引用', async ({ page }) => {
  await page.route('**/api/paper-model', (route) =>
    route.fulfill({
      status: 502,
      json: { model: 'trace-demo', error: 'evidence', order: ['E999'], secret: 'sk-hidden' },
    }),
  )
  await page.goto(path)
  await page.getByLabel('核验方式').selectOption({ label: 'DeepSeek 核验' })
  await page.getByRole('button', { name: question, exact: true }).click()
  await page.getByText('核验过程', { exact: true }).click()
  const trace = page.locator('.ag-turn .execution')
  await trace.getByText(/执行轨迹/).click()
  for (const field of ['降级', 'INVALID_EVIDENCE', 'E999', 'E1、E2、E3', '用量未上报'])
    await expect(trace).toContainText(field)
  await expect(page.locator('body')).not.toContainText('sk-hidden')
})
