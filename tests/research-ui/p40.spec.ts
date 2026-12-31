import { test, expect, type Page } from '@playwright/test'

const q = '正式版说穿心莲组肺炎发生率显著更低吗？'
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const input = (p: Page) => p.getByLabel('科研问题', { exact: true })
const body = (p: Page) => p.locator('.ag-turn .delivery').last()
async function open(p: Page) {
  await p.route('**/api/paper-model', (route) => route.abort())
  await p.goto('/home')
  await expect(p.getByText(/已发布 6\s*\/\s*6/)).toBeVisible({ timeout: 35000 })
  await p.goto('/agent')
  await p.getByRole('link', { name: '科研助手 · 公开论文示范库', exact: true }).click()
  await expect(input(p)).toBeEnabled()
}
async function ask(p: Page, question: string, answer: RegExp) {
  await input(p).fill(question)
  await button(p, '发送').click()
  await expect(body(p)).toContainText(answer)
}
test.use({ video: 'on', permissions: ['clipboard-read', 'clipboard-write'] })
for (const width of [1440, 390]) {
  test('P40 原智能体内停止、重发、三处核验、复制、追问和切换 ' + width, async ({ page: p }) => {
    test.setTimeout(100000)
    await p.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await p.clock.install()
    await open(p)
    await p.clock.pauseAt(new Date(Date.now() + 60000))
    await input(p).fill(q)
    await input(p).press('Enter')
    await p.keyboard.press('Enter')
    await expect(p.getByRole('status').filter({ hasText: '正在核对资料' })).toBeVisible()
    await p.clock.runFor(350)
    await expect(p.getByText('正在整理回答', { exact: true })).toBeVisible()
    await p.clock.runFor(409)
    await expect(p.locator('.ag-turn .delivery')).toHaveCount(0)
    await button(p, '停止核验').click()
    await p.clock.runFor(1000)
    await expect(input(p)).toHaveValue(q)
    await expect(p.locator('.ag-turn .delivery')).toHaveCount(0)
    await p.clock.resume()
    await button(p, '发送').click()
    const first = body(p)
    await expect(first).toContainText(/0\.112[\s\S]*0\.039[\s\S]*统计分析有误/)
    await expect(p.locator('.ag-turn .delivery')).toHaveCount(1)
    const panel = p.getByRole('complementary', { name: '出处核验' })
    for (const [id, page] of [
      ['E1', 3],
      ['E2', 12],
      ['E3', 1],
    ] as const) {
      const ref = first.getByRole('button', { name: id, exact: true }).first()
      await ref.scrollIntoViewIfNeeded()
      const top = () => p.locator('.ag-messages').evaluate((el) => el.scrollTop)
      const position = await top()
      await ref.click()
      await expect(panel).toContainText('第 ' + page + ' 页')
      await expect(panel).toContainText(/已高亮引文所在行.*页内第/)
      await expect(
        p
          .getByRole('group', { name: '参考来源' })
          .getByRole('button', { name: new RegExp('^' + id) }),
      ).toHaveAttribute('aria-pressed', 'true')
      if (id === 'E2') await expect(panel).toContainText('此稿已撤回')
      if (id === 'E3') await expect(panel).toContainText('仅核对撤回及原因')
      if (width === 390) expect((await panel.boundingBox())!.width).toBeGreaterThan(360)
      await p.keyboard.press('Escape')
      await expect(ref).toBeFocused()
      expect(Math.abs((await top()) - position)).toBeLessThanOrEqual(2)
    }
    await p.getByRole('group', { name: '参考来源' }).getByRole('button', { name: /^E3/ }).click()
    await button(p, '定位正文').click()
    await expect(first.getByRole('button', { name: 'E3', exact: true }).first()).toBeFocused()
    await p.getByText('对照原答', { exact: true }).click()
    await expect(p.getByText(/改造前 · P32 首段/)).toBeVisible()
    await button(p, '复制回答').click()
    await expect(p.locator('.feedback[role=status]')).toContainText('已复制')
    const copy = await p.evaluate(() => navigator.clipboard.readText())
    expect(
      copy.replace(/\s/g, '').startsWith((await first.innerText()).replace(/\s/g, '')),
    ).toBeTruthy()
    expect(copy.match(/page=\d+/g)).toEqual(['page=3', 'page=12', 'page=1'])
    expect(copy).not.toContain('改造前')
    await button(p, '那 CRP 呢？').click()
    await expect(body(p)).toContainText(/两版均报告 P = 0.023/)
    await expect(body(p)).not.toContainText('0.039')
    const fresh = button(p, width === 390 ? '新会话' : '开始新对话')
    await input(p).fill(q)
    await button(p, '发送').click()
    await fresh.click()
    await ask(p, '那 CRP 呢？', /请明确研究/)
    await expect(p.locator('.ag-turn .delivery')).toHaveCount(1)
    expect(
      await p.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(1)
  })
}
test('P40 多指标与单值引文及等待时切库', async ({ page: p }) => {
  test.setTimeout(90000)
  await open(p)
  await ask(p, '四药联合能显著降低28天死亡率吗？', /aRR/)
  for (const [id, n] of [
    ['E2', 8],
    ['E4', 21],
  ] as const) {
    await body(p).getByRole('button', { name: id, exact: true }).first().click()
    await expect(p.getByRole('complementary', { name: '出处核验' })).toContainText(
      '已高亮引文所在行 · 第 ' + n + ' 页',
    )
    await button(p, '关闭出处').click()
  }
  await ask(p, '正式版图2B给出的 HR 和置信区间是多少？', /HR 0\.53/)
  await button(p, '出处在哪？').click()
  await expect(p.locator('.ag-turn .delivery')).toHaveCount(3)
  await expect(body(p)).toContainText(/第 3 页.*0\.29 至 0\.96/)
  await expect(body(p)).not.toContainText('预印本')
  await input(p).fill(q)
  await button(p, '发送').click()
  await p
    .getByLabel('选择科研知识库', { exact: true })
    .selectOption({ label: '公开论文示范库（历史摘录）' })
  await expect(p.getByText(/只读摘录回放/)).toBeVisible()
  await ask(p, '那 CRP 呢？', /请明确研究/)
  await expect(p.locator('.ag-turn .delivery')).toHaveCount(1)
})
