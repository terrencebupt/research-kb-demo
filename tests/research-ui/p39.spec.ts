import { test, expect, type Page } from '@playwright/test'
const click = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).click()
const name = '科研助手 · 公开论文示范库'
const q = '正式版说穿心莲组肺炎发生率显著更低吗？'
async function installed(p: Page) {
  await p.goto('/home')
  await p.getByRole('link', { name: '查看论文', exact: true }).click()
  await expect(p.getByText(/有效发布 6 份.*440 个切片/)).toBeVisible({ timeout: 30000 })
  return p.url().replace(/\/0\/folder$/, '')
}
async function ask(p: Page) {
  const input = p.getByLabel('科研问题', { exact: true })
  await expect(input).toBeEnabled()
  await input.fill(q)
  await input.press('Enter')
  const body = p.locator('.delivery').last()
  await expect(body).toContainText('0/29 对 3/28')
  await expect(body).toContainText(/0\.112[\s\S]*0\.039[\s\S]*统计分析有误/)
  return body
}
test('P39 原列表筛选、配置与双入口调试同一份库', async ({ page: p }) => {
  test.setTimeout(90000)
  const lib = await installed(p)
  await p.goto('/agent')
  const link = p.getByRole('link', { name, exact: true })
  for (const k of ['任务', '写作', '对话']) {
    await click(p, k + '智能体')
    await expect(link).toHaveCount(k === '对话' ? 1 : 0)
  }
  await p.getByRole('link', { name: '编辑' + name, exact: true }).click()
  await click(p, '知识配置')
  await expect(p.locator('.binding')).toContainText(/使用中.*公开论文示范库.*库修订/)
  await click(p, '对话调试')
  const answer = await (await ask(p)).innerText()
  await p.goto(lib + '/debug')
  await click(p, '科研问答')
  expect(await (await ask(p)).innerText()).toEqual(answer)
  await expect(p.locator('.evidence-answer')).toContainText('撤回依据')
})
for (const width of [1440, 390])
  test('P39 站内正文与历史回放 ' + width, async ({ page: p }) => {
    test.setTimeout(90000)
    await p.setViewportSize({ width, height: 844 })
    const lib = await installed(p)
    await p.goto(
      lib.replace(/\/knowledge\/[^/]+$/, '/knowledge/assistant?library=' + lib.split('/').pop()),
    )
    const body = await ask(p)
    const answer = await body.innerText()
    const id = await p.locator('.ag-turn[data-answer]').last().getAttribute('data-answer')
    expect(id).toBeTruthy()
    await body.getByRole('button', { name: 'E3', exact: true }).click()
    await expect(p.getByRole('complementary', { name: '出处核验' })).toContainText('第 1 页')
    await click(p, '关闭出处')
    await p.reload()
    await expect(p.locator('.delivery').last()).toBeVisible()
    expect(await p.locator('.delivery').last().innerText()).toBe(answer)
    expect(await p.locator('.ag-turn[data-answer]').last().getAttribute('data-answer')).toBe(id)
  })
