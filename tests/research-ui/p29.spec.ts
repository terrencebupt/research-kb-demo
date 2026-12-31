import { test, expect } from '@playwright/test'
for (const width of [1440, 390]) {
  test('P29 同一份论文从任务到逐题证据及筛选返回 ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/home')
    await expect(page.getByText(/已发布 6\s*\/\s*6 份/).first()).toBeVisible({ timeout: 20000 })
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    const link = (name: string) => page.getByRole('link', { name, exact: true }).click()
    await link('评测中心')
    await click('创建任务')
    await click('指定题目')
    await page.getByLabel('选择题号').fill('B01')
    await page.getByRole('checkbox', { name: /B01/ }).check()
    await click('开始评测')
    await link('查看评测报告')
    await page.getByLabel('适用稿别').selectOption('撤回声明')
    await page.getByLabel('执行结果').selectOption('通过')
    const rows = page.locator('.entry')
    await expect(rows).toHaveCount(1)
    await rows.click()
    await expect(page.locator('.snapshot')).toHaveAttribute('data-case', 'B01')
    const claims = page.locator('.snapshot .claim')
    await expect(claims).toHaveCount(3)
    for (const [i, n] of [3, 12, 1].entries()) {
      const expected = await claims
        .nth(i)
        .getByRole('link', { name: /预期原文/ })
        .getAttribute('href')
      expect(expected).toContain('page=' + n + '&anchor=')
      expect(
        await claims
          .nth(i)
          .getByRole('link', { name: /核验原文/ })
          .getAttribute('href'),
      ).toBe(expected)
    }
    await page.getByText(/执行轨迹 ·/).click()
    await expect(page.locator('.execution')).toContainText('评分')
    await page.reload()
    await expect(page.getByRole('dialog')).toBeVisible()
    await click('关闭详情')
    await expect(page.getByLabel('适用稿别')).toHaveValue('撤回声明')
    await link('返回评测工作区')
    await expect(page.locator('.evaluation .result')).toHaveCount(1)
    await expect(page.locator('.evaluation .result')).toContainText('穿心莲')
  })
}
