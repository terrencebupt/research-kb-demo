import { expect } from '@playwright/test'
import { test } from '../localBrowser'
test('P7 公开案例可核对出处、降级和六种错引，不调用模型', async ({ page }) => {
  const calls: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/paper-model')) calls.push(r.url())
  })
  await page.goto('/knowledge')
  await page.getByRole('link', { name: '科研案例' }).click()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await expect(page.getByRole('heading', { name: '科研案例' })).toBeVisible()
  for (const [width, height] of [
    [1280, 720],
    [1440, 900],
    [1512, 729],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height })
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(width)
  }
  await page.getByRole('button', { name: /^\[3\] 预印本/ }).click()
  await expect(page.getByRole('link', { name: /原始 PDF/ })).toHaveAttribute('href', /#page=21$/)
  await button('缺少预印本').click()
  await expect(page.getByText(/缺少可核验的预印本证据/)).toBeVisible()
  await button('穿心莲提取物 显著性变化').click()
  await expect(page.getByRole('cell', { name: '0.112' })).toBeVisible()
  await button('错引测试').click()
  for (let i = 0; i < 6; i++) {
    await page.getByLabel('选择错误类型').selectOption(String(i))
    await button('注入错误').click()
    await expect(page.getByRole('status').filter({ hasText: '评分器检出' })).toBeVisible()
    await button('恢复正确引用').click()
    await expect(page.getByText('原始回答 · 通过')).toBeVisible()
  }
  expect(calls).toEqual([])
})
test('P7 从案例新建科研库默认启用模板，普通创建页保持关闭', async ({ page }) => {
  await page.goto('/knowledge/research')
  const toggle = page.getByRole('checkbox', { name: '启用科研论文模板' })
  await page.getByRole('link', { name: '新建科研库' }).click()
  await expect(toggle).toBeChecked()
  await page.goto('/knowledge/create')
  await expect(toggle).toBeVisible()
  await expect(toggle).not.toBeChecked()
})
