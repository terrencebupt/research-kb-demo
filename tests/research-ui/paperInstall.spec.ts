import { test, expect } from '@playwright/test'
import { papers } from '../../src/domain/paperManifest'

test('P26 预置逐件失败重试、刷新去重、原件解析及切片', async ({ page }) => {
  test.setTimeout(60000)
  const failed = papers[0]
  await page.route(
    '**/paper-originals/' + failed.fingerprint + '.pdf',
    (r) => r.fulfill({ status: 404 }),
    { times: 1 },
  )
  await page.goto('/')
  await page.getByRole('link', { name: '查看论文', exact: true }).click()
  await expect(page.locator('.import-state').getByText(/已发布 5 \/ 6 份/)).toBeVisible({
    timeout: 20000,
  })
  await page.getByRole('button', { name: '重试导入' }).click()
  await expect(page.getByText(/有效发布 6 份.*440 个切片/)).toBeVisible({ timeout: 15000 })
  const folder = page.url()
  const rows = page.locator('tbody tr')
  for (const [word, n] of [
    ['四药联合', 2],
    ['穿心莲提取物', 4],
    ['全部研究', 6],
  ] as const) {
    await page.getByRole('button', { name: word, exact: true }).click()
    await expect(rows).toHaveCount(n)
  }
  await page.getByRole('link', { name: '加工记录', exact: true }).click()
  await expect(rows).toHaveCount(6)
  await expect(page.getByText(/指纹一致/)).toHaveCount(6)
  const before = await rows.allInnerTexts()
  await page.reload()
  await expect(rows).toHaveCount(6)
  expect(await rows.allInnerTexts()).toEqual(before)
  const list = await rows.evaluateAll((entries) =>
    entries.map((row) => Array.from(row.querySelectorAll('a')).map((a) => a.href)),
  )
  for (const [pdf, chunks] of list) {
    expect(pdf.split('/').slice(0, -2)).toEqual(folder.split('/').slice(0, -2))
    await page.goto(pdf)
    await page.getByRole('button', { name: '论文解析', exact: true }).click()
    await expect(page.getByText(/原文线索 · \d+/)).toBeVisible()
    await expect(page.locator('canvas').first()).toBeVisible()
    await page.goto(chunks)
    await expect(page.getByRole('checkbox', { name: '选择切片 1', exact: true })).toBeVisible()
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(folder)
  await expect(page.getByRole('button', { name: '目录', exact: true })).toBeVisible()
  expect((await page.locator('main').boundingBox())!.width).toBeGreaterThan(300)
})
