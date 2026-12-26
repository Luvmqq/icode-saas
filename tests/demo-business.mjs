// Isolated demo content only. No accounts, role assignments, production charges or live merchant calls.
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'

const billing = '/v2/billing'
const portal = '/v2/portal'
const sites = {
  admin: ['SONGYU', '品牌运营', '产品资料审核'],
  admin_b: ['YUNCHUAN', '质量管理', '批次复核'],
  dealer: ['DEALER', '渠道运营', '库存复核'],
  shop1: ['STORE1', '门店运营', '到货核对'],
  shop2: ['STORE2', '门店服务', '库存核对'],
}

// Each attachment visibly identifies its test purpose and contains no real invoice or bank data.
function sampleFile(kind, ref, amount, key, value) {
  const stream = [
    'BT /F1 22 Tf 46 720 Td (iCode   /   DEMO ONLY) Tj',
    '0 -55 Td /F1 18 Tf (' + kind + ') Tj',
    '0 -50 Td /F1 12 Tf (Reference   ' + ref + ') Tj',
    '0 -25 Td (Amount      CNY ' + (amount / 100).toFixed(2) + ') Tj',
    '0 -65 Td (Training sample. Not a valid invoice or bank receipt.) Tj ET',
  ].join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = []
  for (const [i, obj] of objects.entries()) {
    offsets.push(String(pdf.length).padStart(10, '0') + ' 00000 n ')
    pdf += i + 1 + ' 0 obj\n' + obj + '\nendobj\n'
  }
  const xref = pdf.length
  pdf += 'xref\n0 6\n0000000000 65535 f \n' + offsets.join('\n')
  pdf += '\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n'
  const file = new FormData()
  file.append(
    'file',
    new Blob([Buffer.from(pdf, 'ascii')], { type: 'application/pdf' }),
    'demo-' + ref + '.pdf',
  )
  file.append(key, value)
  return file
}

export async function seedBusiness({ login, mark, log }) {
  assert.match(mark, /^[A-Z0-9]{2,10}$/)
  const owner = await login('owner')
  if ((await owner(billing + '/finance')).sandbox !== true) {
    log('交易与组织示例未写入，需同时开启演示模式与支付沙箱')
    return
  }
  const staff = await owner(portal + '/staff')
  const support = staff.find((s) => s.active && s.duty === 'SUPPORT' && s.username === 'support')
  const principal = staff.find((s) => s.active && s.owner && s.username === 'owner')
  const customers = {}
  const directory = await owner('/platform/tenants')
  for (const [name, [code]] of Object.entries(sites)) {
    const user = await login(name)
    const profile = await user('/auth/me')
    const account = directory.find((t) => t.id === profile.tenantId && t.active && t.code === code)
    assert(account && profile.role === 'ADMIN', '演示企业或管理员不匹配，已停止')
    customers[name] = { user, account }
  }
  log('已核对演示企业 ' + Object.keys(customers).length + ' 家，平台人员 ' + staff.length + ' 名，不增设账号')
  const prefix = '演示 ' + mark + ' · '
  const products = await owner(billing + '/catalog')
  async function product(name, priceCents, units, logistics) {
    const title = prefix + name
    const existing = products.find((p) => p.name === title)
    if (existing) {
      assert(
        existing.active &&
          existing.kind === 'QUOTA' &&
          existing.units === units &&
          existing.logistics === logistics &&
          existing.priceCents === priceCents &&
          !existing.requiresService,
        '演示商品已由运营人员调整，停止自动下单',
      )
      return existing
    }
    const { id } = await owner(billing + '/catalog', {
      name: title,
      priceCents,
      units,
      logistics,
      description: '含单品 ' + units + ' 件及物流码 ' + logistics + ' 个，分别计量，余额长期有效。',
      kind: 'QUOTA',
      months: 0,
      admins: 0,
      employees: 0,
      requiresService: false,
      features: '',
      active: true,
      version: 0,
    })
    return { id, version: 1, priceCents }
  }
  const small = await product('试产配套包', 2600, 500, 50)
  const batch = await product('批量交付包', 23600, 5000, 600)
  const existingOrders = (await owner(billing + '/sales')).orders
  let created = 0
  async function example(name, line, scenario, channel = 'BANK') {
    const { user, account } = customers[name]
    const ref = 'DEMO-' + mark + '-' + account.code + '-' + scenario
    // Contract orders preserve any purchases already waiting in an employee's personal cart.
    if (existingOrders.some((o) => o.contractNo === ref)) return
    const price = line.priceCents
    const { id } = await owner(billing + '/sales', {
      requestId: ref,
      contractNo: ref,
      tenantId: account.id,
      channel,
      items: [{ offerId: line.id, qty: 1, version: line.version, priceCents: price }],
    })
    const path = billing + '/orders/' + id
    const order = await user(path)
    assert(
      order.sandbox &&
        order.contractNo === ref &&
        order.totalCents === price &&
        order.status === 'PENDING' &&
        order.channel === channel &&
        order.tenantId === account.id,
    )
    created++
    if (scenario === 'OPEN') return
    const tradeNo = 'TR-' + ref
    const finance = billing + '/finance'
    if (channel === 'BANK') {
      await user(
        path + '/wire',
        sampleFile('Bank transfer sample', ref, price, 'note', prefix + '汇款凭证 ' + ref),
      )
      if (scenario === 'REVIEW') return
      const { status } = await owner(finance + '/' + id + '/receipt', {
        tradeNo,
        amountCents: price,
        note: prefix + '到账核对',
      })
      assert.equal(status, 'APPLIED')
      if (scenario !== 'MATCH') {
        const [row] = await owner(finance + '/reconcile', {
          rows: [{ channel, tradeNo, amountCents: price }],
        })
        assert.equal(row.result, '相符')
      }
    } else {
      assert(channel === 'WECHAT' || channel === 'ALIPAY')
      assert.equal((await user(path + '/simulate', {})).status, 'APPLIED')
    }
    if (scenario === 'INVOICE' || scenario === 'ISSUED') {
      const invoiceNo = 'INV-' + ref
      await user(path + '/invoice', {
        title: account.name + '（演示）',
        taxpayer: 'DEMO-' + mark + '-' + account.code,
        email: 'demo@example.test',
      })
      if (scenario === 'ISSUED')
        await owner(
          finance + '/' + id + '/invoice',
          sampleFile('Invoice sample', invoiceNo, price, 'invoiceNo', invoiceNo),
        )
    }
    if (scenario === 'REFUND' || scenario === 'RETURNED') {
      const refund = await user(path + '/refund', { note: prefix + '生产排期调整，申请退回未使用额度' })
      if (scenario === 'RETURNED') {
        // This is a synthetic BANK registration only. Never call an online merchant refund endpoint.
        assert.equal(channel, 'BANK')
        const r = finance + '/refunds/' + refund.id
        await owner(r + '/review', { approve: true, note: prefix + '未使用额度已核对' })
        const result = await owner(r + '/pay', { resultRef: 'REF-' + ref })
        assert.equal(result.status, 'DONE')
      }
    }
  }
  await example('admin', batch, 'ISSUED')
  await example('admin', small, 'OPEN')
  await example('admin', small, 'REVIEW')
  await example('admin', small, 'INVOICE', 'WECHAT')
  await example('admin', small, 'RETURNED')
  await example('admin_b', batch, 'MATCH')
  await example('admin_b', small, 'REFUND')
  await example('dealer', batch, 'ISSUED')
  await example('dealer', small, 'OPEN', 'ALIPAY')
  await example('shop1', small, 'PAID', 'ALIPAY')
  await example('shop2', small, 'PAID')
  log('交易示例新增合同订单 ' + created + ' 笔，覆盖待付、待审核、到账、核对、开票与退款')

  let entries = 0
  for (const [name, [, dept, job]] of Object.entries(sites)) {
    const { user } = customers[name]
    const department = dept + '部 · ' + mark
    const jobName = job + '岗 · ' + mark
    const roleName = job + ' · ' + mark
    let org = await user(portal + '/org')
    if (!org.units.some((x) => x.kind === 'DEPT' && x.name === department)) {
      await user(portal + '/units', { kind: 'DEPT', name: department })
      org = await user(portal + '/org')
      entries++
    }
    const parent = org.units.find((x) => x.kind === 'DEPT' && x.name === department).id
    if (!org.units.some((x) => x.kind === 'JOB' && x.name === jobName)) {
      await user(portal + '/units', { kind: 'JOB', name: jobName, parent })
      entries++
    }
    if (!org.roles.some((x) => x.name === roleName)) {
      const actions =
        name === 'admin' ? ['product.read'] : name === 'admin_b' ? ['print.read'] : ['flow.read']
      await user(portal + '/roles', { name: roleName, actions, department, maker: 0, warehouse: 0, shop: 0 })
      entries++
    }
  }
  log('组织示例新增部门、岗位与只读角色 ' + entries + ' 条，未修改成员或分配权限')
  // Retain a closed ticket for both support views without leaving any live access.
  for (const [name, agent] of [
    ['admin', support],
    ['admin_b', principal],
  ]) {
    if (!agent) continue
    const { user } = customers[name]
    const subject = prefix + '核对产品目录显示范围'
    const old = (await user(portal + '/support')).tickets.find(
      (t) => t.subject === subject && t.staff_id === agent.id,
    )
    if (old) continue
    const ticket = await user(portal + '/support', {
      subject,
      staff: agent.id,
      minutes: 1,
      scope: 'PRODUCTS',
    })
    await user(portal + '/support/' + ticket.id + '/revoke', {})
  }
  // Prepare a closed change request for each organization. No approval or execution call is issued.
  const specialist = support ? await login('support') : null
  let changes = 0
  for (const [index, name] of Object.keys(sites).entries()) {
    const { user, account } = customers[name]
    const assigned = (index % 2 === 0 && principal) || !support ? principal : support
    assert(assigned, '未找到指定支持人员')
    const agent = assigned.owner ? owner : specialist
    const subject = prefix + account.code + ' · 客服热线调整复核'
    const previous = await user(portal + '/support')
    const existing = previous.tickets.find((t) => t.subject === subject && t.staff_id === assigned.id)
    if (existing) continue
    const request = await user(portal + '/support', {
      subject,
      staff: assigned.id,
      minutes: 1,
      scope: 'CONFIG',
    })
    const key = portal + '/support/' + request.id
    try {
      await agent(key + '/request', { value: '演示申请 · 仅供审核 ' + mark + '-' + account.code })
      const change = (await user(portal + '/support')).changes.find((c) => c.ticket_id === request.id)
      assert.equal(change?.state, 'PENDING')
      await user(portal + '/changes/' + change.id + '/reject', {})
      changes++
    } finally {
      await user(key + '/revoke', {})
    }
  }
  log('已核对支持工单示例，新增驳回申请 ' + changes + ' 条，授权均已撤销，未执行配置变更')
}
