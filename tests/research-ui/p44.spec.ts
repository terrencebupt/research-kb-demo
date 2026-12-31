import { test, expect } from '@playwright/test'
for (const width of [1440, 390])
  test('P44 A01 原判与独立复核同屏、全文与落点可定位 ' + width, async ({ page }) => {
    test.setTimeout(60000)
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/home')
    await expect(page.getByText(/已发布 6\s*\/\s*6 份/).first()).toBeVisible({ timeout: 30000 })
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await page.getByRole('link', { name: '评测中心', exact: true }).click()
    await click('创建任务')
    await click('指定题目')
    await page.getByLabel('选择题号').fill('A01')
    await page.getByRole('checkbox', { name: /A01/ }).check()
    await click('开始评测')
    await page.getByRole('link', { name: '查看评测报告', exact: true }).click()
    await page.locator('.entry').click()
    const log = page.locator('.snapshot .generation')
    await log.getByText(/生成与评分/).click()
    await expect(log.locator('.verdict')).toContainText('评分执行 · 完成')
    await expect(log.locator('.verdict')).toContainText('样本原判 · 未通过')
    await expect(log.locator('.metrics > div')).toHaveCount(5)
    await expect(log.getByText(/E4 未列入.*P12.1/)).toBeVisible()
    await log
      .locator('summary > strong')
      .filter({ hasText: /N12.*引用绑定/ })
      .click()
    const e4 = log.locator('article').filter({
      has: page.locator('strong').filter({ hasText: /^E4\s/ }),
    })
    await expect(e4).toHaveCount(1)
    await expect(e4.locator('dt:text-is("绑定原件") + dd')).toContainText('第 21 页')
    await log
      .locator('summary > strong')
      .filter({ hasText: /N13.*评分与复核/ })
      .click()
    await expect(
      log.locator('.assertion summary').filter({ hasText: /观点 E4.*未通过/ }),
    ).toBeVisible()
    expect(await log.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(2)
  })
