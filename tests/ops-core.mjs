import { openPasswordForm } from './login-form.mjs'
// Destructive workflows only against independent local fixtures.
import { context } from './demo-session.mjs'
import { chromium } from 'playwright'
import { writeFileSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const ctx = context(),
  site = ctx.site
assert(['localhost', '127.0.0.1'].includes(new URL(site).hostname))
const run = 'QA' + Date.now().toString(36).toUpperCase()
const b = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
const log = [],
  failures = []
const save = () => {
  if (process.env.OPS_OUT) writeFileSync(process.env.OPS_OUT, JSON.stringify(log, null, 2))
}
const users = (
  process.env.MENU_ACCOUNTS ||
  'owner platform finance admin admin_b dealer keeper keeper_b shop1 shop2 editor viewer printer'
).split(' ')
async function ops(user) {
  const p = await b.newPage({ viewport: { width: 1366, height: 865 }, acceptDownloads: true })
  let path = 'login'
  const button = (name, scope = p) => scope.getByRole('button', { name, exact: true })
  const field = (name) => p.getByLabel(name, { exact: true })
  const mark = (action, method = 'UI') => {
    log.push({ user, path, action, result: 'PASS', method })
    save()
  }
  const call = async (pattern, fn, status = 200) => {
    const promise = p.waitForResponse((r) => pattern.test(r.url()) && r.request().method() !== 'OPTIONS')
    await fn()
    const r = await promise
    assert.equal(r.status(), status, pattern.toString())
    await r.finished()
    return r
  }
  const visit = async (key) => {
    path = key
    await p.goto(site + prefix + key, { waitUntil: 'networkidle' })
    await p.locator('main h1').waitFor()
    assert.equal(new URL(p.url()).pathname, prefix + key)
  }
  const prefix = ['owner', 'platform', 'finance'].includes(user) ? '/platform/' : '/app/'
  const danger = async () => {
    assert.equal(await p.locator('.rmsg:visible,main .error:visible').count(), 0)
  }
  p.setDefaultTimeout(9000)
  p.on('pageerror', (e) => failures.push([user, path, e.name]))
  const file = async (locator, re, content) => {
    const download = p.waitForEvent('download', { timeout: 35000 })
    await locator.click()
    const d = await download
    assert.match(d.suggestedFilename(), re)
    const data = readFileSync(await d.path())
    assert(data.length > 10)
    if (content) assert(data.subarray(0, content.length).equals(Buffer.from(content)))
    await d.delete()
    return data.toString('utf8')
  }
  try {
    await p.goto(site + '/login')
    await openPasswordForm(p)
    await p.locator('[autocomplete=username]').fill(user)
    await p.locator('[autocomplete=current-password]').fill(ctx.password(user))
    await button('继续').click()
    await p.locator('nav.tree').waitFor()
    const me = await (await p.request.get(site + '/api/auth/me')).json()
    assert.equal(me.username, user)
    const has = (k) => me.permissions.includes(k)
    const test = (k) => !process.env.OPS_ONLY || process.env.OPS_ONLY.includes(k)
    if (user === 'owner' && test('operations')) {
      await visit('operations')
      const note = p.getByPlaceholder('留空关闭公告')
      const minutes = p.locator('main input[type=number]')
      const init = await note.inputValue()
      const time = await minutes.inputValue()
      await call(/portal\/operations$/, () => button('刷新状态').click())
      assert.equal(await note.inputValue(), init)
      mark('刷新运行状态，复核当前公告与授权时限')
      await minutes.fill('1441')
      await button('保存设置').click()
      assert.equal(await minutes.evaluate((el) => el.validity.rangeOverflow), true)
      mark('拒绝超过 1440 分钟的授权时限')
      await minutes.fill(time)
      try {
        await note.fill(run)
        await call(/portal\/operations$/, () => button('保存设置').click())
        await visit('home')
        await p.getByText(run, { exact: false }).first().waitFor()
        path = 'operations'
        mark('修改公告，在工作台核对')
      } finally {
        await visit('operations')
        await note.fill(init)
        await minutes.fill(time)
        await call(/portal\/operations$/, () => button('保存设置').click())
        await visit('operations')
        assert.equal(await note.inputValue(), init)
        mark('恢复原公告和授权时限')
      }
    }
    if (has('product.read') && (await p.locator('a[href="/app/products"]').count()) && test('products')) {
      await visit('products')
      const row = (sku) => p.locator('.tr:not(.th)').filter({ hasText: sku }).first()
      const sheet = p.locator('dialog[open]')
      const sku = run + user
      const close = () => sheet.getByLabel('关闭', { exact: true }).click()
      const search = field('搜索')
      const reset = async () => {
        if (await button('清空').count()) await button('清空').click()
      }
      const first = p.locator('.products .tr:not(.th)').first()
      if (await first.count()) {
        const existing = await first.locator('.mono').innerText()
        await search.fill(existing)
        await button('查看二维码', first).click()
        await sheet.getByText('基础二维码', { exact: true }).waitFor()
        if (await sheet.locator('summary').count()) await sheet.locator('summary').first().click()
        if (!has('product.write')) assert.equal(await button('生成二维码', sheet).count(), 0)
        await close()
        await reset()
        mark('按编号查询、查看产品二维码、关闭并清空筛选')
      }
      await search.fill(sku + '-EMPTY')
      await p.getByText('没有匹配的结果').waitFor()
      await reset()
      assert.equal(await button('新建产品').count(), has('product.write') ? 1 : 0)
      assert.equal(await button('导出当前结果').count(), me.role === 'ADMIN' ? 1 : 0)
      mark('无结果查询及新增、导出权限')
      if (has('print.read')) {
        for (const s of ['生产批次', '批量制码与打印']) {
          await p.locator('main .quick').getByText(s).click()
          await p.waitForURL(/\/app\/print-/)
          await p.locator('main h1').waitFor()
          await visit('products')
          mark('跳转' + s + '后返回产品列表')
        }
      }
      if (has('product.write')) {
        await button('新建产品').click()
        await button('新建产品', sheet).click()
        assert.equal(await sheet.locator('[name=name]').evaluate((el) => el.validity.valueMissing), true)
        await sheet.locator('[name=name]').fill('产品' + sku)
        await sheet.locator('[name=sku]').fill(sku)
        await call(/\/api\/products$/, () => button('新建产品', sheet).click())
        await row(sku).waitFor()
        mark('必填校验、新建独立产品并复查列表')
        await button('编辑产品', row(sku)).click()
        await sheet.locator('[name=name]').fill('更新' + sku + '界'.repeat(48))
        await sheet.locator('[name=sku]').fill(sku + '-1')
        await call(/\/products\/\d+$/, () => button('保存', sheet).click())
        await row(sku + '-1')
          .getByText('更新' + sku, { exact: false })
          .waitFor()
        mark('编辑名称与编号、超过 48 字名称的审计记录')
        const uploads = button('导入产品')
        await uploads.click()
        assert.match(await file(button('下载 CSV 模板'), /\.csv$/), /产品名称,产品编号/)
        const upload = async (raw) => {
          await sheet
            .locator('[type=file]')
            .setInputFiles({ name: 'products.csv', mimeType: 'text/csv', buffer: Buffer.from(raw) })
        }
        await upload('名称,编号\nX,Y')
        await sheet.getByText(/请使用模板/).waitFor()
        await upload('产品名称,产品编号\nX,Y\nZ,y')
        await sheet.getByText(/与前面/).waitFor()
        mark('下载模板、拒绝错误表头与重复编号')
        await upload('产品名称,产品编号\n临时,' + sku + '-2\n冲突,' + sku + '-1')
        await sheet.getByText(/待导入 2 条/).waitFor()
        await call(/\/products\/import$/, () => button('确认导入').click(), 409)
        await sheet.getByText(/整批未导入/).waitFor()
        await button('取消', sheet).click()
        await visit('products')
        assert.equal(await row(sku + '-2').count(), 0)
        mark('数据库编号冲突，首行一并回滚')
        await uploads.click()
        await upload('\uFEFF产品名称,产品编号\r\n"测试,双""引号",' + sku + '-2\r\n=产品,' + sku + '-3')
        await sheet.getByText(/待导入 2 条/).waitFor()
        await call(/\/products\/import$/, () => button('确认导入').click())
        await row(sku + '-2').waitFor()
        await search.fill(sku)
        await p.getByText('共 3 条记录').waitFor()
        mark('CSV 引号、逗号及 BOM 批量导入，核对三条筛选结果')
        if (me.role === 'ADMIN') {
          const text = await file(button('导出当前结果'), /\.csv$/)
          assert(text.includes("'=产品") && text.includes('测试,双""引号') && text.split('\r\n').length === 4)
          mark('导出筛选记录，校验内容和公式前缀转义')
          await button('删除产品', row(sku + '-2')).click()
          await button('取消', sheet).click()
          for (const suffix of ['-2', '-3']) {
            await button('删除产品', row(sku + suffix)).click()
            await call(/\/products\/\d+$/, () => button('确认删除', sheet).click())
            await row(sku + suffix).waitFor({ state: 'hidden' })
          }
          mark('取消删除、确认删除并复核两条未关联产品已移除')
        } else assert.equal(await button('删除产品').count(), 0)
        const product = row(sku + '-1')
        await button('查看二维码', product).click()
        await call(/\/codes$/, () => button('生成二维码', sheet).click())
        await sheet.locator('summary').first().click()
        await sheet.locator('svg[role=img]').first().waitFor()
        mark('生成基础码并展开二维码图像')
        if (me.role === 'ADMIN') {
          await button('作废', sheet).click()
          await button('取消', sheet).click()
          if (!(await button('作废', sheet).isVisible())) await sheet.locator('summary').first().click()
          await button('作废', sheet).click()
          await call(/\/void$/, () => button('确认作废', sheet).click())
          await sheet
            .getByText(/已作废/)
            .first()
            .waitFor()
          mark('取消作废、确认作废、核对码状态')
        } else assert.equal(await button('作废', sheet).count(), 0)
        await close()
        if (me.role === 'ADMIN') {
          await button('删除产品', product).click()
          await call(/\/products\/\d+$/, () => button('确认删除', sheet).click(), 409)
          await sheet.getByText(/不能删除/).waitFor()
          await close()
          mark('曾生成二维码的产品拒绝删除')
        }
        await button('编辑产品', product).click()
        await sheet.locator('[name=sku]').fill(sku + '-4')
        await call(/\/products\/\d+$/, () => button('保存', sheet).click(), 409)
        await sheet.getByText(/只能修改名称/).waitFor()
        await button('取消', sheet).click()
        await reset()
        mark('已关联二维码时禁止改变产品编号')
      }
    }
    if (has('report.read') && test('reports')) {
      await visit('reports')
      const q = async (fn) => {
        const res = await call(/\/reports\/query$/, fn)
        await p.locator('.rpanel .rstat').first().waitFor()
        const data = await res.json()
        assert.equal(await p.locator('.rtable tbody tr').count(), data.rows.length)
        return data
      }
      const press = (name) => q(() => button(name).click())
      const topic = field('报表类型')
      const all = await topic.locator('option').evaluateAll((os) => os.map((o) => [o.value, o.textContent]))
      let populated = ''
      for (const [k, title] of all) {
        if ((await topic.inputValue()) === k) await press('查询')
        else await q(() => topic.selectOption(k))
        if (await p.locator('.rtable tbody tr').count()) populated ||= k
        mark('选择并核对明细 · ' + title)
        if ((await button('下一页').count()) && (await button('下一页').isEnabled())) {
          await press('下一页')
          await press('上一页')
          mark('下一页和上一页 · ' + title)
        }
      }
      assert(populated, 'require a populated report')
      if ((await topic.inputValue()) !== populated) await q(() => topic.selectOption(populated))
      for (const name of ['近 7 天', '近 30 天', '近 90 天', '全部']) {
        await press(name)
        mark('按时间筛选 · ' + name)
      }
      for (const name of ['趋势', '区域分布', '构成', '分类']) {
        await button(name).click()
        assert.match(await button(name).getAttribute('class'), /ractive/)
        mark('切换图表 · ' + name)
      }
      const limit = field('起始日期')
      await limit.fill('2026-11-01')
      await field('截止日期').fill('2026-10-31')
      await button('查询').click()
      assert(await limit.evaluate((el) => !el.validity.valid))
      await press('重置')
      mark('拒绝起止日期倒置、重置时间条件')
      for (const col of [4, 5]) {
        const f = p
          .locator('.rtable tbody tr td:nth-child(' + col + ') button')
          .filter({ hasText: /[^\s—]/ })
          .first()
        if (await f.count()) {
          const v = (await f.innerText()).trim()
          await q(() => f.click())
          const chip = p.locator('.rbar button.routline').filter({ hasText: v }).first()
          await q(() => chip.click())
          mark((col === 4 ? '分类' : '地区') + '明细筛选并清空')
        }
      }
      await field('搜索记录').fill(run + 'Z')
      await p.getByText(/筛选条件已更改/).waitFor()
      if (has('report.export')) {
        assert(await button('Excel').isDisabled())
        assert(await button('PDF').isDisabled())
        mark('修改条件但未查询时禁止导出旧结果')
      }
      const empty = await press('查询')
      assert.equal(empty.count, 0)
      await press('重置')
      mark('搜索不存在记录，重置并恢复列表')
      if (has('report.export')) {
        await file(button('Excel'), /\.xlsx$/i, 'PK')
        mark('导出 Excel 并检查文件头')
        await file(button('PDF'), /\.pdf$/i, '%PDF')
        mark('导出 PDF 并检查文件头')
      } else {
        assert.equal((await button('Excel').count()) + (await button('PDF').count()), 0)
        mark('无导出授权时隐藏 Excel 和 PDF')
      }
      if (user === 'owner' && (await button('全量重算').count())) {
        await call(/\/reports\/rebuild$/, () => button('全量重算').click())
        mark('提交全量重算')
      }
      await danger()
    }
    if (has('report.read') && test('dashboard')) {
      await visit('dashboard')
      const select = field('大屏布局')
      const ready = async () => {
        await p.locator('button[aria-label="刷新大屏"]:enabled').waitFor()
        await p.locator('.rtile').first().waitFor()
        await danger()
      }
      await ready()
      for (const n of ['30', '60', '300', '0']) await field('自动刷新').selectOption(n)
      for (const n of ['7', '90', '365', '30']) {
        await call(/summary\?days=/, () => field('汇总天数').selectOption(n))
        await ready()
        mark('汇总周期 · ' + n + ' 天')
      }
      await call(/summary\?days=/, () => button('刷新大屏').click())
      await ready()
      await p.getByTitle('全屏展示').click()
      await p.getByTitle('退出全屏').click()
      await p.getByTitle('全屏展示').waitFor()
      mark('选择自动刷新间隔、手动刷新、进入及退出全屏')
      const opts = await select.locator('option').evaluateAll((xs) => xs.map((o) => o.value))
      for (const opt of opts.slice(1)) {
        await select.selectOption(opt)
        await ready()
      }
      await select.selectOption('0')
      mark('切换全部可见大屏并返回预设')
      for (const [n, trigger] of [
        p.getByTitle('查看明细').first(),
        p.locator('.rtotal button').first(),
      ].entries()) {
        await trigger.click()
        await p.locator('.rstat').first().waitFor()
        await button('返回大屏').click()
        await ready()
        mark(n === 0 ? '查看明细并返回' : '从数值按钮下钻并返回')
      }
      if (has('report.design')) {
        const unique = run + '-' + user
        await button('自定义大屏').click()
        await field('大屏名称').fill('')
        assert(await button('保存').isDisabled())
        await field('大屏名称').fill(unique)
        const tiles = p.locator('.rgrid article')
        const count = await tiles.count()
        await field('新增指标').selectOption({ index: 0 })
        await button('添加图表').click()
        assert.equal(await tiles.count(), count + 1)
        await p.getByTitle('移除图表').last().click()
        assert.equal(await tiles.count(), count)
        mark('新建布局、空名禁用保存、添加及移除图表')
        await field('指标').first().selectOption({ index: 0 })
        for (const kind of ['pie', 'map', 'line', 'bar', 'number'])
          await field('组件类型').first().selectOption(kind)
        await field('宽度').first().selectOption('2')
        await field('高度').first().selectOption('2')
        if (count > 1) {
          await p.getByTitle('后移', { exact: true }).first().click()
          await p.getByTitle('前移', { exact: true }).nth(1).click()
          await tiles.first().dragTo(tiles.nth(1))
          assert.equal(await field('高度').nth(1).inputValue(), '2')
          mark('图表前移、后移、拖动排序并核对高度')
        }
        await field('发布至本工作空间').check()
        await call(/\/reports\/boards$/, () => button('保存').click())
        await ready()
        const boardId = await select.inputValue()
        assert.notEqual(boardId, '0')
        assert((await select.locator('option:checked').innerText()).includes(unique))
        mark('切换组件和尺寸，保存并发布到本工作空间')
        await button('复制').click()
        assert((await field('大屏名称').inputValue()).includes('副本'))
        await button('取消').click()
        await ready()
        await select.selectOption(boardId)
        await button('编辑布局').click()
        await field('大屏名称').fill(unique + ' 已更新')
        await field('发布至本工作空间').uncheck()
        await call(/\/reports\/boards$/, () => button('保存').click())
        await ready()
        assert((await select.locator('option:checked').innerText()).includes('已更新'))
        mark('复制进入副本、取消、编辑并取消共享')
        await button('编辑布局').click()
        p.once('dialog', (d) => d.dismiss())
        await button('删除大屏').click()
        assert.equal(await field('大屏名称').inputValue(), unique + ' 已更新')
        p.once('dialog', (d) => d.accept())
        await call(/\/boards\/\d+$/, () => button('删除大屏').click())
        await ready()
        assert.equal(await select.locator('option[value="' + boardId + '"]').count(), 0)
        mark('取消删除、确认删除临时大屏、复查布局列表')
      } else {
        assert(!(await button('自定义大屏').count()))
        mark('非设计账号看不到编辑或新建布局')
      }
    }

    await danger()
    console.log('PASS', user, log.filter((x) => x.user === user).length)
  } catch (e) {
    const info = [
      user,
      path,
      e.name,
      e.message.split('\n')[0].slice(0, 110),
      e.stack
        .split('\n')
        .filter((l) => l.includes('ops-core'))
        .slice(0, 3)
        .map((v) => v.split(':').slice(-2).join(':')),
    ]
    console.log('ERROR', ...info)
    failures.push(info)
    if (process.env.OPS_OUT && !['login', 'operations'].includes(path))
      await p.screenshot({ path: process.env.OPS_OUT + '-' + user + '.png' }).catch(() => {})
  } finally {
    await p.close()
  }
}
try {
  const queue = [...users]
  await Promise.all(
    [1, 2].map(async () => {
      while (queue.length) await ops(queue.shift())
    }),
  )
  console.log(log.length, 'actions', failures.length, 'failures')
  if (failures.length) process.exitCode = 1
} finally {
  save()
  await b.close()
}
