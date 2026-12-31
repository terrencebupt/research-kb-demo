import { test, expect, type Page } from '@playwright/test'
import { papers } from '../../src/domain/paperManifest'
const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const rel = (p: Page) => p.getByRole('dialog', { name: '稿件关系' })
async function folder(p: Page) {
  await p.goto('/home')
  await p.getByRole('link', { name: '查看论文', exact: true }).click()
  await expect(p.getByText(/有效发布 6 份.*440 个切片/)).toBeVisible({ timeout: 30000 })
  return p.url()
}
test.describe('P36 原预览与稿件关系', () => {
  test.setTimeout(90000)
  test('逐稿打开、同一文件切换视图，切片回原页', async ({ page: p }) => {
    const list = await folder(p)
    for (const file of papers) {
      await btn(p, file.name).last().click()
      await expect(p.locator('canvas').first()).toBeVisible()
      await expect(p.locator('.title .edition')).toHaveText(file.edition)
      await btn(p, '对比').click()
      await expect(p.locator('.markdown')).toBeVisible()
      await btn(p, '稿件关系').click()
      await expect(rel(p).locator('.track li')).toHaveCount(file.id.startsWith('B') ? 4 : 2)
      await rel(p).getByRole('button', { name: '关闭' }).click()
      await expect(btn(p, '对比')).toHaveAttribute('aria-pressed', 'true')
      await btn(p, '知识切片').click()
      await p
        .getByRole('link', { name: /定位原文/ })
        .first()
        .click()
      await expect(p.getByText(/已高亮切片起始行/)).toBeVisible()
      await p.goto(list)
    }
  })
  test('撤回标识、关联依据、旧链接与关联历史', async ({ page: p }) => {
    const list = await folder(p),
      root = list.replace(/0\/folder$/, '')
    const row = p.locator('tbody tr').filter({ hasText: papers[3].name })
    await row.getByRole('link', { name: '稿件关系' }).click()
    await expect(rel(p).locator('.track li')).toHaveCount(4)
    await expect(rel(p).locator('.track li').filter({ hasText: papers[1].name })).not.toContainText(
      '已撤回',
    )
    const id = p.url().split('/').at(-2)
    await p.goto(root + 'papers?item=' + id + '&v=1')
    await expect(rel(p)).toBeVisible()
    await expect(btn(p, '解除关联')).toBeDisabled()
    await rel(p).getByLabel('关联依据').fill('已核对本稿与对照文档，试验解除')
    await btn(p, '解除关联').click()
    await expect(rel(p).locator('.review strong').first()).toHaveText('已解除')
    await rel(p)
      .getByText(/关联历史/)
      .click()
    await expect(rel(p)).toContainText('试验解除')
    await p.goto(root + 'papers')
    await expect(p).toHaveURL(list)
  })
})
