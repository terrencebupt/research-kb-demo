import { mkdir, writeFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

const paper = '/agent/research-papers/chat'
const question = '穿心莲提取物能显著降低肺炎发生率吗？'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function openChat(page: Page, path = paper) {
  const calls: string[] = []
  await page.route('**/api/paper-model', async (route) => {
    calls.push(route.request().method())
    await route.abort()
  })
  await page.clock.install()
  await page.goto(path)
  const input = page.getByRole('textbox', {
    name: path === paper ? '科研问题' : '提问',
    exact: true,
  })
  await expect(input).toBeVisible()
  // Freeze only once the local application has loaded. Assertions never race the short status labels.
  await page.clock.pauseAt(new Date(Date.now() + 60_000))
  return { input, calls }
}

async function preview(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  const jpeg = await page.screenshot({
    type: 'jpeg',
    quality: 75,
    animations: 'disabled',
    caret: 'hide',
    style: '.account-box { visibility: hidden !important }',
  })
  return jpeg.toString('base64')
}

for (const width of [1440, 390]) {
  test('科研问答 ' + width + 'px 连续回车只交付一次，等待状态按顺序显示', async ({ page }) => {
    const height = width === 1440 ? 900 : 860
    await page.setViewportSize({ width, height })
    const { input, calls } = await openChat(page)
    const pending = page.locator('.ag-pending')
    const status = pending.locator('.ag-thinking[role="status"]')
    const answer = page.locator('.ag-turn .paper-response .delivery')
    const welcome = await preview(page)
    await input.fill(question)
    await input.press('Enter')
    await page.keyboard.press('Enter')
    await expect(pending.locator('.ag-question')).toHaveText(question)
    await expect(status).toBeVisible()
    await expect(status).toContainText('正在核对资料')
    await expect(button(page, '停止核验')).toBeVisible()
    await page.clock.runFor(500)
    await expect(status).toContainText('正在整理回答')
    await page.clock.runFor(259)
    await expect(pending).toBeVisible()
    await expect(answer).toHaveCount(0)
    await page.clock.resume()
    await expect(answer).toBeVisible()
    await expect(pending).toHaveCount(0)
    const turn = page.locator('.ag-turn')
    await expect(turn).toHaveCount(1)
    await expect(turn).toContainText('0.112')
    for (const name of ['E2', '对比两版', '点赞', '点踩'])
      await expect(turn.getByRole('button', { name, exact: true })).toBeVisible()
    await expect(input).toHaveValue('')
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(1)
    const answered = await preview(page)
    await mkdir('artifacts/platform', { recursive: true })
    await writeFile(
      'artifacts/platform/chat-' + width + '.json',
      JSON.stringify({ width, height, welcome, answered }),
    )
    // A single collapsed visual log for clients that cannot open Actions ZIP artifacts.
    // Only the public fixture is shown, with the account widget hidden.
    if (process.env.GITHUB_ACTIONS) {
      await writeFile(
        'artifacts/platform/chat-preview-' + width + '.log',
        [welcome, answered]
          .flatMap((jpeg, index) =>
            jpeg
              .match(/.{1,8000}/g)!
              .map((chunk) => 'preview-' + width + '-' + index + ' ' + chunk),
          )
          .join('\n') + '\n',
      )
    }
    const source = button(page, 'E2')
    await source.click()
    const reader = turn.getByRole('complementary', { name: '出处核验' })
    await expect(reader).toContainText('此稿已撤回')
    const readerBox = (await reader.boundingBox())!
    expect(readerBox.x + readerBox.width).toBeLessThanOrEqual(width + 1)
    if (width === 1440) {
      const textBox = (await answer.boundingBox())!
      expect(textBox.x + textBox.width).toBeLessThanOrEqual(readerBox.x)
    } else {
      const conversation = (await page.locator('.ag-conversation').boundingBox())!
      expect(readerBox.width).toBeGreaterThanOrEqual(conversation.width - 1)
    }
    await page.keyboard.press('Escape')
    await expect(reader).toHaveCount(0)
    await expect(source).toBeFocused()
    await expect(turn).toHaveAttribute('data-answer', /.+/)
    const id = await turn.getAttribute('data-answer')
    await page.reload()
    await expect(turn).toHaveCount(1)
    await expect(turn).toHaveAttribute('data-answer', id!)
    expect(calls).toEqual([])
  })
}

test('科研停止后恢复输入，新会话不会收到上一轮的迟到回答，搜索仅过滤历史', async ({ page }) => {
  const { input, calls } = await openChat(page)
  await input.fill(question)
  await input.press('Enter')
  await expect(button(page, '停止核验')).toBeVisible()
  await page.clock.runFor(500)
  await button(page, '停止核验').click()
  await expect(input).toHaveValue(question)
  await expect(page.locator('.ag-pending')).toHaveCount(0)
  await input.press('Enter')
  await expect(page.locator('.ag-pending')).toBeVisible()
  await button(page, '开始新对话').click()
  await expect(input).toHaveValue('')
  await page.clock.runFor(2000)
  await page.clock.resume()
  await expect(page.locator('.ag-pending, .ag-turn')).toHaveCount(0)
  const other = '四药联合治疗能显著降低 28 天死亡率吗？'
  await input.fill(other)
  await input.press('Enter')
  const values = page.locator('.ag-turn .delivery')
  await expect(values).toContainText('HR 0.53')
  await expect(values).toContainText('95% CI')
  await expect(values).not.toContainText('FTC/TDF')
  await expect(page.locator('.ag-turn .delivery')).toContainText('绝对风险差未达显著')
  await page.reload()
  const history = page.locator('.ag-side')
  const search = history.getByRole('searchbox', { name: '搜索会话' })
  const saved = history.getByText(other, { exact: true })
  await expect(saved).toBeVisible()
  await expect(history.getByText(question, { exact: true })).toHaveCount(0)
  await search.fill('穿心莲')
  await expect(saved).not.toBeVisible()
  await expect(page.locator('.ag-turn .ag-question')).toHaveText(other)
  await search.fill('四药')
  await expect(saved).toBeVisible()
  expect(calls).toEqual([])
})

test('普通助手保留示例填入、生成状态与原文引用', async ({ page }) => {
  const { input, calls } = await openChat(page, '/agent/G/chat')
  const prompt = '本次归档要交什么？'
  await button(page, prompt).click()
  await expect(input).toHaveValue(prompt)
  await expect(page.locator('.ag-turn')).toHaveCount(0)
  await input.press('Enter')
  await expect(page.locator('.ag-thinking')).toBeVisible()
  await expect(button(page, '停止生成')).toBeVisible()
  await page.clock.resume()
  await expect(page.locator('.ag-cite')).toContainText('第 12 页')
  await expect(page.locator('.ag-turn')).toHaveCount(1)
  await expect(page.locator('.ag-thinking, .paper-response')).toHaveCount(0)
  expect(calls).toEqual([])
})
