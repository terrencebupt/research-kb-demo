import { test, expect, type Page } from '@playwright/test'
const button = (p: Page, name: string | RegExp) =>
  p.getByRole('button', { name, exact: typeof name === 'string' }).first()
const center = async (p: Page) =>
  p.getByRole('link', { name: '评测中心', exact: true }).first().click()
test('P42 侧栏创建检索任务，查历史、关联原答、跨身份复核并查看正式报告', async ({
  page: p,
  context,
}) => {
  test.setTimeout(90000)
  let calls = 0
  await context.route('**/api/paper-model', (route) => {
    calls++
    return route.abort()
  })
  await p.goto('/home')
  await expect(p.getByText(/已发布 6\s*\/\s*6/)).toBeVisible({ timeout: 35000 })
  await center(p)
  await button(p, '填入差旅示例').click()
  await button(p, '发布题集').click()
  await p.getByRole('combobox', { name: '评测对象' }).selectOption({ label: '通用库检索' })
  await button(p, '开始评测').click()
  await expect(p.getByRole('link', { name: '通过 3', exact: true })).toBeVisible()
  await p.getByLabel('搜索评测').fill('P32')
  await button(p, /P32 · 冻结回归/).click()
  await p.getByLabel('只看未通过').check()
  await expect(
    p
      .getByText(/A01.*四药联合/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible()
  await p.goto('/agent')
  await p.getByRole('link', { name: '科研助手 · 公开论文示范库', exact: true }).click()
  const question = '只核对正式版穿心莲肺炎发生率的 P 值'
  await p.getByLabel('科研问题').fill(question)
  await button(p, '发送').click()
  await expect(p.getByRole('link', { name: '问答详情', exact: true })).toBeVisible()
  await center(p)
  await button(p, '关联原答').click()
  await button(p, '加入待审核草稿').click()
  await expect(p.getByLabel('必答内容', { exact: true })).toHaveValue('')
  for (const [name, v] of Object.entries({
    题集名称: '肺炎终点核验',
    目标终点: '肺炎发生率',
    必答内容: '0.112|未达到统计显著性',
    禁答内容: '0.039',
    拒答或澄清条件: '正式版缺失时拒答',
  }))
    await p.getByLabel(name, { exact: true }).fill(v)
  await p.getByRole('checkbox', { name: /E1 · 正式版/ }).check()
  await button(p, '提交独立复核').click()
  await expect(button(p, /等待复核/)).toBeVisible()
  await expect(button(p, '发布已复核版本')).toHaveCount(0)
  const editor = await context.newPage()
  await editor.goto('/demo/tools')
  await editor.getByLabel('演示身份').selectOption('editor')
  await expect(editor.getByLabel('演示身份')).toHaveValue('editor')
  await editor.getByRole('link', { name: '返回首页' }).click()
  await center(editor)
  await button(editor, /待我复核/).click()
  await expect(button(editor, '复核通过')).toBeDisabled()
  await editor.getByLabel('复核依据').fill('正式版第3页 P 0.112')
  await button(editor, '复核通过').click()
  await expect(editor.getByText(/复核人 丙/)).toBeVisible()
  await button(p, '刷新').click()
  await button(p, '发布已复核版本').click()
  await expect(p.getByText(/冻结范围.*肺炎终点核验/)).toBeVisible()
  await button(p, '开始评测').click()
  await p.getByRole('link', { name: '查看评测报告' }).click()
  await button(p, /QA-01.*通过/).click()
  await expect(p.getByText(/标注 甲.*复核 丙/)).toBeVisible()
  await expect(p.locator('.full-answer').first()).toContainText('0.112')
  expect(calls).toBe(0)
})
