import { test, expect, type Page } from '@playwright/test'
function tools(page: Page) {
  const panel = page.locator('.evaluation')
  const click = (name: string) => panel.getByRole('button', { name, exact: true }).click()
  const state = (v: string) => expect(panel.locator('.state')).toHaveText(v, { timeout: 15000 })
  return { panel, click, state }
}
test('制度题集导入校验、版本、人工评审和历史任务', async ({ page }) => {
  await page.goto('/agent')
  await page.getByRole('link', { name: '评测工作区' }).click()
  const { panel, click, state } = tools(page)
  await panel.getByLabel('题集名称').fill('差旅验证')
  await panel.getByText('导入 JSON', { exact: true }).click()
  const item = { id: 'T1', question: '如何申请出差？', expected: '提交申请', evidence: 'Q@1' }
  for (const [rows, message] of [
    [[item, item], '题号重复'],
    [[{ id: '1' }], '问题缺失'],
    [[{ ...item, evidence: 'Q@555' }], '证据无效'],
  ] as const) {
    await panel.getByLabel('题集 JSON').fill(JSON.stringify(rows))
    await click('校验并导入')
    await expect(panel.getByRole('alert')).toContainText(message)
  }
  await panel.getByLabel('选择 JSON 文件').setInputFiles({
    name: 'travel.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify([item])),
  })
  await expect(panel.getByLabel('题号 1')).toHaveValue('T1')
  await click('发布题集')
  await expect(panel.getByLabel('执行目标')).toContainText('差旅助手 · a1')
  await expect(panel).toContainText('费用 0 元')
  await panel.getByLabel('人工评审').check()
  await click('开始评测')
  await state('待评审')
  await panel.locator('.result summary').click()
  await panel.getByPlaceholder('评审意见').fill('答案可核对')
  await click('评审通过')
  await state('已完成')
  await expect(panel.locator('.result summary')).toContainText('通过')
  await panel.getByRole('button', { name: /题集管理/ }).click()
  await click('编辑新版')
  await panel.getByLabel('问题 1').fill('修改后的问题')
  await click('发布题集')
  await expect(panel.getByLabel('题集版本')).toContainText('v2')
  await panel.locator('.history').first().click()
  await expect(panel.getByRole('heading', { name: '差旅验证 · v1' })).toBeVisible()
  await expect(panel.locator('.result summary')).toContainText(item.question)
})
test('知识调试、回放与注入均不调用模型，重试保留三题分母', async ({ page }) => {
  let requests = 0
  await page.route('**/api/paper-model', (r) => {
    requests++
    return r.abort()
  })
  await page.goto('/agent/evaluations')
  const { panel, click, state } = tools(page)
  await click('填入差旅示例')
  await click('发布题集')
  await click('知识调试')
  await click('开始评测')
  await state('已完成')
  await expect(panel).toContainText('通过 3')
  for (const mode of ['回放评分', '模拟注入']) {
    await click('新建任务')
    await click(mode)
    await panel.getByLabel('执行目标').selectOption({ label: '知识库调试' })
    if (mode === '模拟注入') await panel.getByLabel('移除副本中的引用').selectOption('TR-02')
    await click('开始评测')
    await state('已完成')
  }
  const row = panel.locator('.result').nth(1)
  await expect(row.locator('summary')).toContainText('未通过')
  await row.locator('summary').click()
  await click('重试本题')
  await expect(row).toContainText('第 2 次')
  await state('已完成')
  await expect(panel.locator('.result')).toHaveCount(3)
  expect(requests).toBe(0)
})
test('合并题集 70 题暂停、刷新恢复、继续和取消', async ({ page }) => {
  await page.goto('/agent/evaluations')
  const { panel, click, state } = tools(page)
  await panel.getByLabel('绑定资料').selectOption('public-paper-sample')
  await panel.getByLabel('题集名称').fill('完整基线')
  await click('发布题集')
  await click('开始评测')
  await expect(panel.locator('.attempt').first()).toBeAttached()
  await click('暂停')
  await state('已暂停')
  const n = await panel.locator('.attempt').count()
  await page.reload()
  await state('已暂停')
  await expect(panel.locator('.attempt')).toHaveCount(n)
  await click('继续')
  await expect.poll(() => panel.locator('.attempt').count()).toBeGreaterThan(n)
  await click('取消任务')
  await state('已取消')
  await expect(panel.locator('.result')).toHaveCount(70)
  await expect(panel.locator('.result summary').last()).toContainText('已取消')
})
test('严格核验要求授权，503 保留失败，重试重新确认费用', async ({ page }) => {
  let requests = 0
  await page.route('**/api/paper-model', (route) => {
    requests++
    const body = route.request().postDataJSON()
    return requests === 1
      ? route.fulfill({ status: 503, json: {} })
      : route.fulfill({
          json: { model: 'mock', order: body.evidence.map((f: { id: string }) => f.id) },
        })
  })
  await page.goto('/agent/evaluations')
  const { panel, click, state } = tools(page)
  await panel.getByLabel('绑定资料').selectOption('public-paper-sample')
  await panel.getByLabel('导入科研题包').selectOption('20')
  await panel.getByLabel('题集名称').fill('严格核验')
  await click('发布题集')
  await panel.getByLabel(/使用服务端模型核验/).check()
  await expect(panel).toContainText('0–20 次')
  await expect(panel.getByRole('button', { name: '开始评测' })).toBeDisabled()
  await panel.getByLabel('已了解费用并授权本次调用').check()
  await click('开始评测')
  await state('已完成')
  const first = panel.locator('.result').first()
  await expect(first.locator('summary')).toContainText('失败')
  await first.locator('summary').click()
  await expect(first).toContainText('HTTP_503')
  await expect(panel.getByRole('button', { name: '重试本题' }).first()).toBeDisabled()
  await panel.getByLabel(/授权本次重试/).check()
  const before = requests
  await first.getByRole('button', { name: '重试本题' }).click()
  await expect(first).toContainText('第 2 次')
  await state('已完成')
  expect(requests).toBe(before + 1)
  await expect(panel.locator('.result')).toHaveCount(20)
})
test('运行中直接刷新不会自动重新请求模型，恢复须再次授权', async ({ page }) => {
  let requests = 0
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/paper-model', async (route) => {
    requests++
    await hold
    await route.abort().catch(() => {})
  })
  const { panel, click, state } = tools(page)
  await page.goto('/agent/evaluations')
  await panel.getByLabel('绑定资料').selectOption('public-paper-sample')
  await panel.getByLabel('导入科研题包').selectOption('50')
  await panel.getByLabel('题集名称').fill('中断恢复')
  await click('发布题集')
  await panel.getByLabel(/使用服务端模型核验/).check()
  await panel.getByLabel('已了解费用并授权本次调用').check()
  await click('开始评测')
  try {
    await expect.poll(() => requests).toBe(1)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await state('运行中')
    await expect(panel).toContainText('此页面未在执行')
    await click('暂停')
    await state('已暂停')
    await expect(panel.getByRole('button', { name: '继续', exact: true })).toBeDisabled()
    await expect(panel.locator('.result')).toHaveCount(50)
    await click('取消任务')
    await state('已取消')
    expect(requests).toBe(1)
  } finally {
    release()
  }
})
