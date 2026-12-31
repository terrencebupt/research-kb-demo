import { test, expect, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { papers } from '../../src/domain/paperManifest'

const base = process.env.AIS_PAGES_TEST_URL
const visit = (p: Page, path: string) => p.goto(base ? base + '#' + path : path)
const route = (p: Page) => (base ? new URL(p.url()).hash.slice(1) : new URL(p.url()).pathname)
const click = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).click()
const question = '正式版说穿心莲组肺炎发生率显著更低吗？'
async function ask(p: Page, id: string, create = false) {
  await visit(p, '/knowledge/assistant?library=' + id)
  if (create) await click(p, '创建私有科研助手')
  const input = p.getByLabel('科研问题', { exact: true })
  await expect(input).toBeEnabled()
  const answers = p.locator('.ag-turn[data-answer] .paper-response')
  const before = await answers.count()
  await input.fill(question)
  await input.press('Enter')
  await expect(answers).toHaveCount(before + 1)
  return answers.last()
}

async function report(p: Page, id: string) {
  await visit(p, '/operation/evaluations?library=' + id)
  await p.getByLabel('题集名称').fill('独立核验 B01')
  await p.getByLabel('绑定资料').selectOption(id)
  await p.getByLabel('导入科研题包').selectOption('20')
  await click(p, '发布题集')
  await click(p, '指定题目')
  await p.getByLabel('选择题号').fill('B01')
  await p.getByRole('checkbox', { name: /B01/ }).check()
  await click(p, '开始评测')
  await p.getByRole('link', { name: '查看评测报告' }).click()
  await p.locator('.entry[data-id="B01"]').click()
  const claims = p.locator('.snapshot .claim')
  await expect(claims).toHaveCount(3)
  const paths: string[] = []
  for (const [i, n] of [3, 12, 1].entries()) {
    const a = claims.nth(i).getByRole('link', { name: /核验原文/ })
    const path = await a.evaluate((e) => (e as HTMLAnchorElement).href)
    expect(path).toContain('/knowledge/' + id + '/')
    expect(path).toContain('page=' + n + '&anchor=')
    expect(
      await claims
        .nth(i)
        .getByRole('link', { name: /预期原文/ })
        .evaluate((e) => (e as HTMLAnchorElement).href),
    ).toBe(path)
    paths.push(path)
  }
  return paths
}

async function revoke(p: Page, id: string) {
  const other = await p.context().newPage()
  await other.addInitScript(() => sessionStorage.setItem('ais.role', 'editor'))
  await visit(p, '/knowledge/' + id + '/permission')
  const grant = p.getByLabel('丙 · 编辑者 角色')
  await expect(p.getByRole('button', { name: '添加协作者' })).toBeVisible()
  if (!(await grant.count())) {
    await click(p, '添加协作者')
    await p.getByPlaceholder('搜索人员').fill('丙')
    await p.getByRole('checkbox', { name: /丙 · 编辑者/ }).check()
    await click(p, '确认')
  }
  const save = async (level: string) => {
    await grant.selectOption(level)
    await click(p, '保存')
    await click(p, '确认保存')
    await expect(p.getByText('权限已保存', { exact: false })).toBeVisible()
  }
  await save('5')
  const answer = await ask(other, id, true)
  await expect(answer).toContainText('0.112')
  const chat = other.url()
  const [pdf] = await report(other, id)
  const detail = other.url()
  // Keep the original report open while access changes in the owner's tab.
  const live = await p.context().newPage()
  await live.addInitScript(() => sessionStorage.setItem('ais.role', 'editor'))
  await live.goto(detail)
  await expect(live.locator('.snapshot')).toContainText('0.112')
  await expect(live.getByRole('button', { name: '复制链接', exact: true })).toBeVisible()
  await other.goto(pdf)
  await expect(other.locator('canvas').first()).toBeVisible()
  await save('1')
  await expect(other.getByText('资料暂不可访问')).toBeVisible()
  await expect(live.locator('main')).toContainText(
    /不可访问|不可用|无法访问|无权|失效|未授权|不存在|暂不可|没有权限|权限不足/,
  )
  await expect(live.locator('body')).not.toContainText(/0[.]112|0[.]039|独立核验 B01|穿心莲组肺炎/)
  await expect(live.locator('.snapshot,.metrics,.execution')).toHaveCount(0)
  await expect(live.getByRole('button', { name: /复制|导出|下载/ })).toHaveCount(0)
  await live.close()
  for (const url of [pdf, chat, detail]) {
    await other.goto(url)
    await expect(other.locator('main')).toBeVisible()
    await expect(other.locator('main')).toContainText(
      /不可访问|不可用|无法访问|无权|失效|未授权|不存在|暂不可|没有权限|权限不足/,
    )
    await expect(other.locator('main')).not.toContainText(
      /0\.112|0\.039|aimr-0125|独立核验 B01|medRxiv-21259912|穿心莲组肺炎/,
    )
    await expect(other.locator('canvas,.ag-turn,.snapshot,.metrics,.execution')).toHaveCount(0)
    await expect(other.getByRole('button', { name: /复制|导出|下载/ })).toHaveCount(0)
  }
  await visit(other, '/operation/evaluations')
  await expect(other.locator('.evaluation')).toBeVisible()
  await expect(other.locator('main')).not.toContainText('独立核验 B01')
  await other.close()
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(135000)
  if (base && process.env.AIS_PAGES_PREVIEW) {
    await page.context().route(base + '**', (r) => {
      const file = resolve(
        'dist-pages',
        decodeURIComponent(
          new URL(r.request().url()).pathname.slice(new URL(base).pathname.length),
        ) || 'index.html',
      )
      if (!file.startsWith(resolve('dist-pages') + '/')) return r.abort()
      return r.fulfill({ path: file })
    })
  }
  await page.goto(base || '/')
  await expect(page.getByText(/已发布 6\s*\/\s*6 份/).first()).toBeVisible({ timeout: 35000 })
})
test('T10 示范库撤权同时收回在读原文、历史会话和报告', async ({ page: p }) => {
  await p.getByRole('link', { name: '查看论文', exact: true }).click()
  await expect(p.getByText(/有效发布 6 份.*440 个切片/)).toBeVisible()
  await revoke(p, route(p).split('/')[2])
})
test('T09 / T10 从空库到三份原件、治理、单题报告与跨标签撤权', async ({ page: p }) => {
  await p.getByRole('link', { name: '从空库上传', exact: true }).click()
  await p.locator('#kb-name').fill('独立验收')
  await click(p, '提交')
  await expect(p).toHaveURL(/\/0\/folder$/)
  await expect(p.getByText(/有效发布 0 份/)).toBeVisible()
  await expect(p.locator('.manifest summary')).toContainText('缺件 6 份')
  const id = route(p).split('/')[2],
    lib = '/knowledge/' + id
  const empty = await ask(p, id, true)
  await expect(empty).toContainText('没有已发布的论文')
  await expect(empty.locator('.sources button')).toHaveCount(0)
  for (const [i, k] of [0, 3, 2].entries()) {
    await visit(p, lib + '/0/folder')
    await click(p, '上传文件')
    await p
      .getByLabel('本地文件', { exact: true })
      .setInputFiles(resolve('artifacts/integration', papers[k].name))
    await click(p, '确认导入')
    await expect(p.getByText(new RegExp('有效发布 ' + (i + 1) + ' 份'))).toBeVisible({
      timeout: 18000,
    })
    if (i === 0) {
      const one = await ask(p, id)
      await expect(one.locator('.sources button')).toHaveCount(1)
      await expect(one).toContainText('0.112')
      await expect(one).not.toContainText('0.039')
      continue
    }
    await visit(p, lib + '/0/folder')
    await p
      .locator('tbody tr')
      .filter({ hasText: papers[0].name })
      .getByRole('link', { name: '稿件关系' })
      .click()
    for (const [name, index] of [['对照发表稿', k]] as const) {
      const select = p.getByLabel(name)
      const value = await select
        .locator('option')
        .filter({ hasText: papers[index].name })
        .getAttribute('value')
      await select.selectOption(value!)
    }
    await p.getByLabel('关联依据').fill('已核对研究题名与来源')
    await p.getByRole('button', { name: /^(确认关联|手动关联)$/ }).click()
    await expect(p.locator('.review .line strong').first()).toHaveText('人工确认')
  }
  await visit(p, lib + '/health/issues?view=papers')
  await p
    .getByRole('link', { name: /查看详情 肺炎发生率.*aimr-0125[.]pdf/ })
    .first()
    .click()
  await expect(p.locator('.difference')).toContainText('0.039')
  await expect(p.locator('.difference')).toContainText('0.112')
  await p.getByLabel('复核说明').fill('本库核验第 3、12、1 页')
  await click(p, '确认差异')
  await expect(p.locator('.timeline')).toContainText('本库核验')
  const full = await ask(p, id)
  await expect(full).toContainText('已确认')
  await expect(full.locator('.sources button')).toHaveCount(3)
  await report(p, id)
  await revoke(p, id)
})
