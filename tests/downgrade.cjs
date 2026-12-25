// Two separate browser contexts. Use the unmodified demo plans on the test stack.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = 'http://127.0.0.1:' + (process.env.TEST_PORT || '18081')
async function main() {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
  const page = async (account) => {
    const p = await browser.newPage({ viewport: { width: 1360, height: 850 } })
    p.setDefaultTimeout(6000)
    await p.goto(base)
    await p.getByText(account, { exact: true }).click()
    if (process.env.DEMO_PASSWORD)
      await p.locator('input[autocomplete=current-password]').fill(process.env.DEMO_PASSWORD)
    await p.getByRole('button', { name: '继续' }).click()
    await p.locator('.tr:not(.th)').first().waitFor()
    return p
  }
  try {
    const ops = await page('PI · 平台运营员')
    const client = await page('云川 · 企业管理员')
    const row = ops.locator('.tr').filter({ hasText: '云川户外' })
    async function change(plan) {
      await row.getByText('管理').click()
      await ops.locator('dialog .quota').waitFor()
      await ops.getByText('变更套餐', { exact: true }).click()
      await ops.locator('dialog select').selectOption({ label: plan })
      if (plan === '基础版') await ops.getByText(/变更后部分资源将超额/).waitFor()
      await ops.getByText('确认变更', { exact: true }).click()
      await row.getByText(plan, { exact: true }).waitFor()
    }
    await row.getByText('专业版', { exact: true }).waitFor()
    await change('基础版')
    try {
      await client.getByText('订阅与用量', { exact: true }).click()
      await client.waitForURL('**/app/subscription')
      await client.reload()
      await client.getByText('超出 1', { exact: true }).waitFor()
      assert.match(await client.locator('.qrow').first().innerText(), /3\s*\/\s*2/)
      if (process.env.ICODE_SHOTS)
        await client.screenshot({ path: process.env.ICODE_SHOTS + '/downgrade.png' })
      await client.getByRole('link', { name: '产品与二维码' }).click()
      await client.getByText('查看二维码').first().click()
      await client.getByRole('button', { name: '生成二维码' }).click()
      await client.getByRole('alert').filter({ hasText: '额度不足' }).waitFor()
    } finally {
      await change('专业版')
    }
    await client.reload()
    await client.getByRole('link', { name: '订阅与用量' }).click()
    await client.getByText('剩余 2', { exact: true }).waitFor()
    console.log('PASS online downgrade 3/5 -> 3/2, blocked issuance, upgrade back to 3/5')
  } finally {
    await browser.close()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
