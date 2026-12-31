import { test, expect } from '@playwright/test'
for (const width of [1440, 390]) {
  test('P43 逐题追踪正式版证据行，刷新后按原任务读取 ' + width, async ({ page }) => {
    test.setTimeout(60000)
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/home')
    await expect(page.getByText(/已发布 6\s*\/\s*6 份/).first()).toBeVisible({ timeout: 30000 })
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await page.getByRole('link', { name: '评测中心', exact: true }).click()
    await click('创建任务')
    await click('指定题目')
    await page.getByLabel('选择题号').fill('B01')
    await page.getByRole('checkbox', { name: /B01/ }).check()
    await click('开始评测')
    await page.getByRole('link', { name: '查看评测报告', exact: true }).click()
    await page.locator('.entry').click()
    const log = page.locator('.snapshot .retrieval')
    for (const reload of [false, true]) {
      if (reload) await page.reload()
      await log.getByText(/检索链路/).click()
      await expect(log.locator('.stage')).toHaveCount(8)
      await log.locator('.stage').last().locator('summary').first().click()
      await log
        .getByRole('button', { name: /正式版/ })
        .first()
        .click()
      await expect(log.locator('.route span')).toHaveCount(5)
      await expect(log.locator('.route span').filter({ hasText: '保留' })).toHaveCount(5)
      await expect(log.getByText('查看全部证据')).toBeVisible()
      expect(await log.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(2)
    }
  })
}
