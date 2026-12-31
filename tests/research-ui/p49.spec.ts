import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test('P49 异常旧库升级原子中止，恢复合法元数据后仍保留原文件与独立存储', async ({ page }) => {
  // Exclusive browser context, never open the user's database.
  await page.route('**/p49-fixture', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<title>P49</title>' }),
  )
  await page.goto('/p49-fixture')
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        localStorage.setItem('unrelated-p49', 'keep')
        const req = indexedDB.open('ais-knowledge-demo', 1)
        req.onupgradeneeded = () => {
          req.result
            .createObjectStore('meta')
            .put({ title: '旧库测试', epoch: 'legacy-49', revision: 'bad' }, 'active')
          req.result
            .createObjectStore('files')
            .put(new Blob(['P49-original']), ['legacy-49', 'old'])
        }
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          req.result.close()
          resolve()
        }
      }),
  )
  await page.goto('/home')
  await expect(page.getByText('本地数据无法打开')).toBeVisible()
  const evidence = await page.evaluate(async () => {
    const read = <T>(req: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
    const db = await read(indexedDB.open('ais-knowledge-demo'))
    const tx = db.transaction(['meta', 'files'], 'readwrite')
    const store = tx.objectStore('meta')
    const old = await read(store.get('active'))
    const raw = await read(tx.objectStore('files').get(['legacy-49', 'old']))
    const result = [db.version, old.revision, Array.from(db.objectStoreNames)]
    await read(store.put({ ...old, revision: 3 }, 'active'))
    db.close()
    return [...result, await raw.text()]
  })
  expect(evidence).toEqual([1, 'bad', ['files', 'meta'], 'P49-original'])
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByText(/已发布 6\s*\/\s*6 份/).first()).toBeVisible({ timeout: 35000 })
  expect(
    await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open('ais-knowledge-demo')
          req.onerror = () => reject(req.error)
          req.onsuccess = () => {
            const db = req.result
            const tx = db.transaction(['meta', 'files'])
            const raw = tx.objectStore('files').get(['legacy-49', 'old'])
            const meta = tx.objectStore('meta').get('active')
            tx.oncomplete = async () => {
              db.close()
              resolve([
                db.version,
                meta.result.epoch,
                await raw.result.text(),
                localStorage.getItem('unrelated-p49'),
              ])
            }
          }
        }),
    ),
  ).toEqual([2, 'legacy-49', 'P49-original', 'keep'])
})

test('P49 报告筛选后复制、下载不带检索词，刷新原题不重跑', async ({ page, context }) => {
  test.setTimeout(80000)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  let model = 0
  await context.route('**/api/paper-model', (r) => {
    model++
    return r.abort()
  })
  await page.goto('/home')
  await expect(page.getByText(/已发布 6\s*\/\s*6 份/).first()).toBeVisible({ timeout: 35000 })
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await page.getByRole('link', { name: '评测中心', exact: true }).click()
  await click('创建任务')
  await click('指定题目')
  await page.getByLabel('选择题号').fill('B01')
  await page.getByRole('checkbox', { name: /B01/ }).check()
  await click('开始评测')
  await page.getByRole('link', { name: '查看评测报告', exact: true }).click()
  await page.getByLabel('搜索题号或问题').fill('穿心莲')
  await click('搜索')
  await expect(page).toHaveURL(/search=/)
  await expect(page.locator('button.entry')).toHaveCount(1)
  const pending = page.waitForEvent('download')
  await click('导出当前范围')
  const exported = JSON.parse(await readFile(await (await pending).path(), 'utf8'))
  expect(exported.scope).not.toHaveProperty('search')
  expect(exported.range).toEqual(['B01'])
  expect(exported.rows[0].question).toContain('穿心莲')
  await page.locator('button.entry').click()
  const dialog = page.getByRole('dialog', { name: '逐题详情' })
  await expect(dialog).toContainText('0.112')
  const label = dialog.locator('.identity summary')
  await expect(label).toHaveText(/执行 [\da-f]{8}/)
  const original = await label.innerText()
  await click('复制链接')
  await expect(dialog.getByText('已复制，需在有权限的原浏览器中打开')).toBeVisible()
  const url = new URL(await page.evaluate(() => navigator.clipboard.readText()))
  expect(url.origin).toBe(new URL(page.url()).origin)
  expect(url.searchParams.has('search')).toBe(false)
  expect(url.searchParams.get('case')).toBe('B01')
  await page.goto(url.href)
  await page.reload()
  await expect(label).toHaveText(original)
  await click('执行轨迹 Trace')
  await expect(dialog.getByRole('button', { name: /^N07\s*证据筛选/ })).toBeVisible()
  expect(model).toBe(0)

  // This logout is scoped to the fresh Playwright context and its second tab.
  const control = await context.newPage()
  await control.goto('/home')
  await control.getByRole('button', { name: '用户菜单', exact: true }).click()
  await control.getByRole('menuitem', { name: '退出登录' }).click()
  await control.getByRole('button', { name: '退出', exact: true }).click()
  for (const tab of [control, page]) {
    await expect(tab.getByText('当前会话已退出', { exact: true })).toBeVisible()
    await expect(tab.locator('.snapshot,.execution,.metrics')).toHaveCount(0)
    await expect(tab.locator('body')).not.toContainText(/0[.]112|0[.]039|穿心莲组肺炎/)
    await expect(tab.getByRole('button', { name: /复制|导出|下载/ })).toHaveCount(0)
  }
  await page.reload()
  await expect(page.getByText('当前会话已退出', { exact: true })).toBeVisible()
  await expect(dialog).toHaveCount(0)
})
