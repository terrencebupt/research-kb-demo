import { verify } from './acceptance.mjs'
import target from './target.json' with { type: 'json' }
await verify()
if (target.expected) process.exit(0)
// Live production verification. All edits in this script are kept in an ephemeral browser context.
import { chromium, expect as check } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
const root = 'https://terrencebupt.github.io/research-kb-demo/'
const expect = check.configure({ timeout: 20000 })
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('response', (r) => {
  if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
})
page.on('request', (r) => {
  if (r.url().includes('/api/') || (/^https?:/.test(r.url()) && !r.url().startsWith(root)))
    errors.push(r.url())
})
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const ask = async (q) => {
  const f = page.getByRole('textbox', { name: '科研问题' })
  await f.fill(q)
  await f.press('Enter')
}
await mkdir('artifacts/online', { recursive: true })
const shot = (name) => page.screenshot({ path: 'artifacts/online/' + name + '.png' })
try {
  await page.goto(root)
  await expect(page.getByRole('textbox', { name: '科研问题' })).toBeVisible()
  console.log(
    'entry',
    page.url(),
    await page.locator('script[type=module]').first().getAttribute('src'),
  )
  await shot('start')
  await ask('穿心莲提取物能显著降低肺炎发生率吗？')
  await click('对比两版')
  const pair = page.getByRole('group', { name: '双版本对比' })
  for (const value of ['0.039', '0.112']) await expect(pair).toContainText(value)
  await shot('compare')
  await click('核验 E2 预印本 v1 第 12 页')
  const panel = page.getByRole('complementary', { name: '出处核验' })
  const focus = async (n) => {
    await expect(panel).toContainText('已高亮引文所在行 · 第 ' + n + ' 页')
    await expect(panel.locator('canvas')).toBeVisible()
    console.log('PDF verified and highlighted', n)
  }
  await focus(12)
  await shot('pdf')
  await click('E1 · 正式版 P')
  await focus(3)
  await click('E3 · 撤回声明')
  await focus(1)
  await click('关闭出处')
  await click('评测回答')
  await expect(page.getByText('原文匹配 3/3')).toBeVisible()
  await click('跨版错引')
  await expect(page.getByText('原文匹配 2/3')).toBeVisible()
  await click('登记问题')
  await click('填入排查建议')
  await click('加入问题跟踪')
  await page.getByLabel('处理说明').fill('确认正式版第 3 页，恢复原引用')
  await click('提交处理说明')
  await click('按原条件复测')
  await expect(page.getByText(/原文匹配 2\/3 → 3\/3/)).toBeVisible()
  await shot('retest')
  await click('返回科研助手')
  await ask('那只看最早的预印本呢？')
  await expect(page.getByRole('article')).toHaveCount(2)
  await expect(page.getByRole('article').last()).not.toContainText('0.112')
  await page.reload()
  await expect(page.getByRole('article')).toHaveCount(2)
  await click('评测中心')
  await click('Bad Case 跟踪')
  await click('重新打开')
  await expect(page.getByText('版本绑定 · 待处理')).toBeVisible()
  console.log('citation fault, retest, follow-up, reload and reopen OK')
  await page.goto(root + '#/knowledge/assistant?view=evaluation')
  await page.reload()
  await click('开始评测 · 70 题')
  await expect(page.getByText(/新增失败 0 题/)).toBeVisible()
  const delta = page.locator('.delta').filter({ hasText: '事后补标' })
  await expect(delta).toContainText('70/70')
  await expect(delta).toContainText('139/139')
  console.log(await delta.innerText())
  await shot('score')
  await page.goto(root + '#/knowledge')
  await page.getByRole('link', { name: '科研助手', exact: true }).click()
  await ask('四药联合治疗能显著降低 28 天死亡率吗？')
  await expect(page.getByRole('article').last()).toContainText('统计口径变化')
  await page.goto(root + '#/home')
  await expect(page.locator('main')).toBeVisible()
  await shot('home')
  expect(errors).toEqual([])
  console.log('research A + B, 70 cases, library, home OK. No model requests or page errors.')
} catch (e) {
  console.error(errors, (await page.locator('body').innerText()).slice(-600))
  await shot('failure')
  throw e
} finally {
  await browser.close()
}
