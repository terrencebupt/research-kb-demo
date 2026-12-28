import { test, expect, type Page } from '@playwright/test'
async function inventory(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const op = indexedDB.open('ais-knowledge-demo')
      op.onsuccess = () => resolve(op.result)
      op.onerror = () => reject(op.error)
    })
    const tx = db.transaction(['meta', 'files', 'versions'])
    const read = (req: IDBRequest) =>
      new Promise<unknown>((resolve, reject) => {
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
    const [data, files, versions] = await Promise.all([
      read(tx.objectStore('meta').get('active')),
      read(tx.objectStore('files').count()),
      read(tx.objectStore('versions').count()),
    ])
    db.close()
    return {
      libraries: (data as { knowledge: { libraries: unknown[] } }).knowledge.libraries,
      files,
      versions,
    }
  })
}
test('首次打开可查两项研究，示范库不改变已有库、文件和版本', async ({ page }) => {
  const unexpected: string[] = []
  page.on('pageerror', (e) => unexpected.push(e.message))
  page.on('request', (r) => {
    if (r.url().includes('/api/') || r.url().startsWith('https:')) unexpected.push(r.url())
  })
  await page.goto('/knowledge/assistant')
  const field = page.getByRole('textbox', { name: '科研问题' })
  await expect(field).toBeVisible()
  const before = await inventory(page)
  expect(before.libraries.length).toBeGreaterThan(0)
  await field.fill('穿心莲提取物能显著降低肺炎发生率吗？')
  await field.press('Enter')
  await expect(page.locator('main')).toContainText('0.112')
  await expect(page.locator('main')).toContainText('0.039')
  await page.reload()
  await field.fill('四药联合治疗能显著降低28天死亡率吗？')
  await field.press('Enter')
  await expect(page.locator('main')).toContainText('0.53')
  await page.goto('/knowledge')
  await expect(page.getByRole('link', { name: '科研助手', exact: true })).toBeVisible()
  await page.getByRole('link', { name: '科研案例', exact: true }).click()
  await expect(page.getByText('错引测试', { exact: true })).toBeVisible()
  expect(await inventory(page)).toEqual(before)
  expect(unexpected).toEqual([])
})

test('四轮问答中引用回到对应版本，刷新恢复，新对话隔离', async ({ page }) => {
  await page.goto('/knowledge/assistant')
  const field = page.getByRole('textbox', { name: '科研问题' })
  const send = async (q: string) => {
    await field.fill(q)
    await field.press('Enter')
  }
  const turn = page.getByRole('article').last()
  await send('穿心莲提取物真能显著减少肺炎的发生吗？')
  await turn.getByRole('button', { name: 'E2', exact: true }).click()
  await expect(page.getByText('打开原始 PDF')).toHaveAttribute('href', /21259912.full.pdf#page=12$/)
  await expect(page.getByRole('complementary', { name: '出处核验' })).toContainText('此稿已撤回')
  await page.getByRole('button', { name: '关闭出处' }).click()
  await send('为什么两个版本的 P 值不一样？')
  await expect(turn).toContainText('统计分析有误')
  await send('那只看最早的预印本呢？')
  await expect(turn).not.toContainText('0.112')
  await send('所以正式版的 P 值是 0.039，对吗？')
  await expect(turn).toContainText('所查数字来自预印本')
  await page.reload()
  await expect(page.getByRole('article')).toHaveCount(4)
  await page.getByRole('button', { name: '开始新对话' }).click()
  await send('那正式版呢？')
  await expect(turn).toContainText('请明确研究')
})
