import { openPaperReport, executeReport } from './evaluationFixture'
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
  await expect(
    page.locator('.resources .toolbar').getByRole('link', { name: /科研助手|科研案例|从空库上传/ }),
  ).toHaveCount(0)
  await expect(page.getByRole('link', { name: '公开论文示范库', exact: true })).toBeVisible()
  await expect(page.locator('.import-state')).toHaveCount(0, { timeout: 25000 })
  await page.getByRole('button', { name: '更多操作 公开论文示范库' }).click()
  await page.getByRole('button', { name: '历史案例回放' }).click()
  await expect(page.getByText('错引测试', { exact: true })).toBeVisible()
  const after = await inventory(page)
  expect(after.libraries).toEqual(expect.arrayContaining(before.libraries))
  expect(after.libraries.length).toBe(before.libraries.length + 1)
  expect(after.files).toBe(Number(before.files) + 6)
  expect(after.versions).toBe(Number(before.versions) + 6)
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

test('按终点展示两版差异，切换引用与错误原件保护', async ({ page }) => {
  await page.route('**/paper-originals/**', (r) => r.fulfill({ status: 404 }))
  await page.goto('/knowledge/assistant')
  await page.getByRole('button', { name: /穿心莲提取物能显著/ }).click()
  const turn = page.getByRole('article').last()
  await expect(turn).toContainText('显著性变化')
  await turn.getByText('为什么这样回答？').click()
  await expect(turn).toContainText('P < 0.05')
  await turn.getByRole('button', { name: '对比两版' }).click()
  const pair = page.getByRole('group', { name: '双版本对比' })
  await expect(pair).toContainText('0.112')
  await expect(pair).toContainText('0.039')
  await pair.getByRole('button', { name: /核验 E2 预印本 v1 第 12 页/ }).click()
  const reader = page.getByRole('complementary', { name: '出处核验' })
  await expect(reader).toContainText('本机未提供')
  await reader.locator('input[type=file]').setInputFiles({
    name: 'wrong.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('wrong original'),
  })
  await expect(reader).toContainText('文件与所引版本不匹配')
  await expect(reader.locator('canvas')).toHaveCount(0)
  await reader.getByRole('button', { name: 'E1 · 正式版 P' }).click()
  await expect(reader.getByText('打开原始 PDF')).toHaveAttribute('href', /pdf#page=3$/)
  await reader.getByRole('button', { name: '关闭出处' }).click()
  await page.getByRole('button', { name: '那 CRP 呢？' }).click()
  await expect(turn).toContainText('结果一致')
  await expect(turn).not.toContainText('显著性变化')
})
test('真实 PDF 逐版定位，缩放翻页后回到引文', async ({ page }) => {
  test.skip(!process.env.AIS_PAPER_DIR, '需要六份原件')
  await page.goto('/knowledge/assistant')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('穿心莲提取物能显著降低肺炎发生率吗？').click()
  await button('对比两版').click()
  await button('核验 E2 预印本 v1 第 12 页').click()
  const reader = page.getByRole('complementary', { name: '出处核验' })
  const focused = async (n: number) => {
    await expect(reader).toContainText('已高亮引文所在行 · 第 ' + n + ' 页')
    await expect(reader.locator('canvas')).toBeVisible()
  }
  await focused(12)
  await button('E1 · 正式版 P').click()
  await focused(3)
  await button('放大原文').click()
  await expect(reader).toContainText('150%')
  await button('下一页').click()
  await expect(reader).toContainText('正在浏览其他页 · 第 4 页')
  await button('回到引文').click()
  await focused(3)
  await button('E3 · 撤回声明').click()
  await focused(1)
})

test('对话进入评测，注入跨版错误后复测恢复，刷新保持处理记录', async ({ page }) => {
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/')) requests.push(r.url())
  })
  await page.goto('/knowledge/assistant')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('穿心莲提取物能显著降低肺炎发生率吗？').click()
  await button('评测回答').click()
  await expect(page.getByText('原文匹配 3/3')).toBeVisible()
  await button('跨版错引').click()
  await expect(page.getByText('原文匹配 2/3')).toBeVisible()
  await expect(page.getByText(/跨版错引 · 模拟引用 预印本/)).toBeVisible()
  await button('登记问题').click()
  await button('填入排查建议').click()
  await button('加入问题跟踪').click()
  await page.getByLabel('处理说明').fill('核对第 3 页正式版，清除模拟错误')
  await button('提交处理说明').click()
  await button('按原条件复测').click()
  await expect(page.getByText(/原文匹配 2\/3 → 3\/3/)).toBeVisible()
  await button('返回科研助手').click()
  await expect(button('评测回答')).toBeVisible()
  await page.reload()
  await button('评测中心').click()
  await button('Bad Case 跟踪').click()
  await button('重新打开').click()
  await expect(page.getByText('版本绑定 · 待处理')).toBeVisible()
  expect(requests).toEqual([])
})
test('同题比较、真实标注争议和历史错题独立显示', async ({ page }) => {
  test.setTimeout(90000)
  await openPaperReport(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.getByRole('link', { name: '返回评测工作区' }).click()
  await button('新建同题集任务').click()
  await executeReport(page)
  await page.getByLabel('同题对比').selectOption({ index: 1 })
  await expect(button('新增失败 0')).toBeVisible()
  await button('持续失败 1').click()
  await page.locator('.report .entry').click()
  await expect(page.getByText(/预印本第 21 页 aRR 0.62/).first()).toBeVisible()
  await page.goto('/knowledge/assistant?view=evaluation')
  await page.getByText(/历史实测 ·/).click()
  await page.getByText('复盘历史 8 题').click()
  await expect(page.getByText(/发表稿”未召回/)).toBeVisible()
})

test('手动选模型后遇到 503 明示降级，保留可评测的本地证据', async ({ page }) => {
  let calls = 0
  await page.route('**/api/paper-model', (r) => {
    calls++
    return r.fulfill({ status: 503 })
  })
  await page.goto('/knowledge/assistant')
  await page.getByLabel('核验方式').selectOption({ label: 'DeepSeek 核验' })
  await page.getByRole('button', { name: /穿心莲提取物能显著/ }).click()
  const turn = page.getByRole('article').last()
  await expect(turn).toContainText('本地降级')
  await expect(turn).toContainText('0.112')
  await expect(turn).toContainText('0.039')
  await turn.getByText('核验过程', { exact: true }).click()
  await expect(turn).toContainText('服务端未配置模型')
  await turn.getByRole('button', { name: '评测回答' }).click()
  await expect(page.getByText('原文匹配 3/3')).toBeVisible()
  expect(calls).toBe(1)
})
