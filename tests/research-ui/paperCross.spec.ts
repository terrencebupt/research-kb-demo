import { test, expect } from '@playwright/test'

test('P28 在真实库提问、核对原件并从通用评测中心回看原答', async ({ page }) => {
  test.setTimeout(90000)
  let model = 0
  await page.route('**/api/paper-model', (r) => {
    model++
    return r.abort()
  })
  await page.goto('/')
  await page.getByRole('link', { name: '查看论文', exact: true }).click()
  await expect(page.getByText(/有效发布 6 份.*440 个切片/)).toBeVisible({ timeout: 30000 })
  await page.goto('/agent')
  await page.getByRole('link', { name: /^科研助手 · 公开论文示范库$/ }).click()
  await expect(page).not.toHaveURL(/research-papers/)
  const question = '正式版说穿心莲组肺炎发生率显著更低吗？'
  const input = page.getByLabel('科研问题', { exact: true })
  const send = async (text: string) => {
    const before = await page.locator('.ag-turn[data-answer]').count()
    await input.fill(text)
    await input.press('Enter')
    await expect(page.locator('.ag-turn[data-answer]')).toHaveCount(before + 1)
    await expect(page.locator('.ag-turn .paper-response').last()).toBeVisible()
    await expect(input).toBeEnabled()
  }
  await input.fill(question)
  await input.press('Enter')
  await page.getByRole('button', { name: '停止核验' }).click()
  await expect(input).toHaveValue(question)
  await expect(page.locator('.ag-turn[data-answer]')).toHaveCount(0)
  await send(question)
  const first = page.locator('.ag-turn[data-answer]').first()
  const id = await first.getAttribute('data-answer')
  expect(id).toBeTruthy()
  await expect(first).toContainText('待确认')
  await first.getByRole('button', { name: '对比两版' }).click()
  await expect(first.locator('.counts')).toHaveCount(2)
  for (const [i, n] of [3, 12, 1].entries()) {
    const cite = first.locator('.sources button').nth(i)
    await expect(cite).toContainText('第 ' + n + ' 页')
    await cite.click()
    const panel = page.getByRole('complementary', { name: '出处核验' })
    await expect(panel).toContainText('版本指纹匹配')
    await expect(panel).toContainText('已高亮引文所在行')
    await panel.getByRole('button', { name: '关闭出处' }).click()
    await expect(cite).toBeFocused()
  }
  await send('为什么不一样？')
  await expect(page.locator('.delivery').last()).toContainText('统计分析有误')
  await send('只看最早版本')
  await send('那 v3 呢？')
  await expect(page.locator('.sources').last()).toContainText('第 18 页')
  await send('那 CRP 呢？')
  await expect(page.locator('.delivery').last()).toContainText('一致')
  await send('穿心莲提取物能显著降低肺炎发生率吗？')
  await page.goto('/operation/evaluations')
  await page.getByRole('button', { name: '关联原答' }).click()
  await page.getByLabel('题号', { exact: true }).selectOption('B01')
  await expect(page.locator('.choice')).toHaveCount(2)
  await page.getByRole('button', { name: '与当前原答对比' }).click()
  await page.reload()
  await expect(page.locator('.audit .execution')).toHaveCount(2)
  await expect(page.locator('.audit .execution').first()).toHaveAttribute('data-answer-id', id!)
  await page.setViewportSize({ width: 390, height: 844 })
  expect(
    await page.locator('main').evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
  ).toBeTruthy()
  expect(model).toBe(0)
})
