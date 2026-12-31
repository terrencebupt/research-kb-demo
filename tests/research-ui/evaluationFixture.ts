import { expect, type Page } from '@playwright/test'

// The legacy URL now supplies scope only. Generate a separate current result
// through the same task runner used by ordinary library evaluations.
export async function openPaperReport(page: Page, keyboard = false) {
  await page.goto('/knowledge/assistant?view=evaluation')
  await expect(page.getByText('69/70', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: '题集管理', exact: true }).click()
  await page.getByLabel('题集名称').fill('历史摘录回归')
  await page.getByRole('button', { name: '发布题集', exact: true }).click()
  await executeReport(page, keyboard)
}
export async function executeReport(page: Page, keyboard = false) {
  await page.getByRole('button', { name: '开始评测', exact: true }).click()
  const link = page.getByRole('link', { name: '查看评测报告', exact: true })
  await expect(link).toBeVisible({ timeout: 25000 })
  if (keyboard) await link.press('Enter')
  else await link.click()
  await expect(page.locator('.report .entry')).toHaveCount(70)
}
