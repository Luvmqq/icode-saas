// Operates only on the supplied release's labels, dedicated warehouses and product-level policies.
// A completed recall is the final durable checkpoint. Historical manifests prevent duplicate shipments on retry.
import assert from 'node:assert/strict'

const base = '/v2/flow'
const codes = (items) => items.map((i) => i.token).join('\n')
const same = (rows, items) =>
  rows.length === items.length && items.every((i) => rows.some((r) => r.item_id === i.itemId))
const shape = (user, items) => ({ warehouseId: user.warehouseId, shopId: user.shopId, items })

export async function seedFlow({ login, mark, log, goods, refill }) {
  const { A: a, B: b, R: r, D: d } = goods
  const x = a.items,
    y = b.items,
    z = r.items
  assert(x.length >= 24 && y.length >= 12 && z.length >= 3 && a.batchId !== r.batchId)
  assert.deepEqual([x.length, y.length, z.length], [24, 12, 3])
  assert(
    [a, b, r].every((group) => group.batchNo.includes('-' + mark + '-')),
    '仅接收本次演示的专用批次',
  )
  const all = [...x, ...y, ...z]
  assert(all.every((i) => i.itemId && i.token) && new Set(all.map((i) => i.itemId)).size === all.length)
  assert(a.cartons.length >= 4 && b.cartons.length >= 3 && d.cartons.length >= 2 && d.pallets.length >= 2)
  const note = (s) => mark + ' · ' + s
  async function actor(name, location, region, shopName) {
    const session = await login(name)
    const call = (path, body) => session(base + path, body)
    const ctx = await call('/context')
    const id = ctx.tenant.id
    const add = async (name, shop, shopId = 0) =>
      (await call('/sites', { shop, name, region, shopId, contact: shop ? '门店服务台' : '' })).id
    const ensureWarehouse = async (label, shopId = 0) => {
      const name = label + ' · ' + mark
      const row = ctx.warehouses.find((w) => w.tenant_id === id && w.name === name)
      if (row) {
        assert.equal(row.region, region)
        assert.equal(row.shop_id || 0, shopId)
        return row.id
      }
      return add(name, false, shopId)
    }
    const store = ctx.tenant.kind === 'STORE'
    const shop = store ? ctx.shops[0]?.id : ctx.shops.find((s) => s.name === shopName + ' · ' + mark)?.id
    const shopId = shop || (await add((shopName || location) + ' · ' + mark, true))
    const warehouseId = await ensureWarehouse(location, store ? shopId : 0)
    const retail = store ? null : await ensureWarehouse(shopName + '备货仓', shopId)
    return { id, call, warehouseId, retail, shopId, ctx, history: await call('/shipments') }
  }
  const [A, B, D, S, T] = await Promise.all([
    actor('admin', '华东成品仓', '江苏省南京市', '松屿直营店'),
    actor('admin_b', '江南成品仓', '浙江省杭州市', '云川体验店'),
    actor('dealer', '江宁配送中心', '江苏省南京市', '远川直营网点'),
    actor('shop1', '湖滨零售仓', '江苏省南京市'),
    actor('shop2', '云栖零售仓', '上海市黄浦区'),
  ])
  const result = {
    shop1: { ...shape(S, x.slice(0, 6)), other: [y[0]] },
    shop2: shape(T, x.slice(6, 8)),
    dealer: { warehouseId: D.warehouseId },
    maker: { warehouseId: A.warehouseId },
    makerB: { warehouseId: B.warehouseId },
  }
  if (refill) {
    assert(refill.batchId === a.batchId && refill.items.length === 4)
    assert((await A.call('/recalls')).some((row) => row.batch_id === r.batchId))
    const current = new Set()
    for (const u of [A, D, T]) {
      for (const row of await u.call('/stock?warehouse=' + u.warehouseId)) current.add(row.item_id)
    }
    const missing = refill.items.filter((i) => !current.has(i.itemId))
    if (missing.length)
      await A.call('/inbound', {
        warehouseId: A.warehouseId,
        codes: codes(missing),
        note: note('上海追加订单入库'),
      })
    await ship(A, D, refill.items, '云栖二店追加订单')
    await ship(D, T, refill.items, '上海追加配送')
    log('云栖二店补货 4 件，已核对厂家审批、经销商放行和收货明细')
    return result
  }
  if ((await A.call('/recalls')).some((row) => row.batch_id === r.batchId)) {
    log('已完成本批次流转，保留现有库存和盘点状态')
    return result
  }
  for (const [u, v] of [
    [A, D],
    [B, D],
    [D, S],
    [D, T],
  ]) {
    assert(
      u.ctx.partners.some((row) => row.maker_id === u.id && row.dealer_id === v.id && row.state === 'ACTIVE'),
      '需要已有的演示企业合作关系',
    )
  }
  const stock = (u) => u.call('/stock?warehouse=' + u.warehouseId)
  const marked = new Set(all.map((i) => i.itemId))
  const known = new Set()
  for (const u of [A, B, D, S, T]) {
    const rows = await stock(u)
    if (u.retail) rows.push(...(await u.call('/stock?warehouse=' + u.retail)))
    assert(
      rows.every((i) => marked.has(i.item_id)),
      '专用仓库已包含其他商品，停止初始化',
    )
    for (const row of rows) known.add(row.item_id)
  }
  async function inbound(u, items) {
    const rest = items.filter((i) => !known.has(i.itemId))
    if (rest.length)
      await u.call('/inbound', { warehouseId: u.warehouseId, codes: codes(rest), note: note('完工验收入库') })
  }
  async function policy(u, productId, mode) {
    assert(u.ctx.products.some((p) => p.id === productId))
    const existing = (await u.call('/regions')).policies.find(
      (p) => p.dealer_id === D.id && p.product_id === productId,
    )
    if (existing) {
      assert(existing.mode === mode && existing.region === '江苏省', '保留已存在的商品区域策略')
      return
    }
    await u.call('/policies', { dealerId: D.id, productId, mode, region: '江苏省', threshold: 3, hours: 24 })
  }
  await inbound(A, [...x, ...z])
  await inbound(B, y)
  await policy(A, a.productId, 'APPROVE')
  await policy(B, b.productId, 'WARN')
  log('已核对生产入库、合作渠道和商品区域规则')

  async function wrap(u, field, token, items, remove = false) {
    const rows = await stock(u)
    const held = rows.filter((i) => i[field] === token)
    if (remove && !held.length) return
    if (held.length) assert(same(held, items), '包装内容发生变化，保留原包装')
    if (!remove && held.length) return
    const toScan = remove ? token : codes(items)
    await u.call(remove ? '/unpack' : '/pack', {
      warehouseId: u.warehouseId,
      codes: toScan,
      parent: token,
      note: note(field === 'pallet' ? (remove ? '拆托分拣' : '整托集货') : remove ? '拆箱核验' : '装箱复核'),
    })
  }
  const box = (u, token, items, remove) => wrap(u, 'carton', token, items, remove)
  const pallet = (u, token, items, remove) => wrap(u, 'pallet', token, items, remove)
  async function ship(
    u,
    v,
    items,
    description,
    { prepare, kind = 'SHIP', packageCode, pause = false, exceptions = [] } = {},
  ) {
    const route = '/shipments'
    const existing = u.history.filter(
      (s) =>
        s.warehouse_id === u.warehouseId &&
        s.destination_id === v.warehouseId &&
        s.kind === kind &&
        s.total === items.length,
    )
    let order
    for (const h of existing)
      if (same(await u.call(route + '/' + h.id), items)) {
        order = h
        break
      }
    if (!order) {
      if (prepare) await prepare()
      order = await u.call(route, {
        kind,
        warehouseId: u.warehouseId,
        destinationId: v.warehouseId,
        codes: packageCode || codes(items),
        note: note(description),
      })
    }
    if (pause) return order.id
    const url = route + '/' + order.id
    if (order.state === 'HELD') {
      const warning = (await A.call('/regions')).warnings.find(
        (w) => w.shipment_id === order.id && w.mode === 'APPROVE',
      )
      assert(warning, '跨区单据缺少对应的厂家审批')
      if (warning.state === 'PENDING')
        await A.call('/warnings/' + warning.id, {
          decision: 'APPROVED',
          result: '同意本批次发往上海指定门店',
        })
      else assert.equal(warning.state, 'APPROVED')
      await u.call(url + '/release', {})
    }
    const lines = await v.call(url)
    const pending = new Set(lines.filter((l) => l.state === 'TRANSIT').map((l) => l.item_id))
    for (const [item, state, reason] of exceptions) {
      if (pending.delete(item.itemId)) await v.call(url + '/receive', { state, codes: item.token, reason })
    }
    if (pending.size)
      await v.call(url + '/receive', {
        state: 'RECEIVED',
        codes: '',
        reason: kind === 'RETURN' ? '原渠道退回，核实包装和批号' : '',
      })
    return order.id
  }
  async function resolve(u, id, item, action, result) {
    const row = (await u.call('/cases')).find((c) => c.shipment_id === id && c.item_id === item.itemId)
    assert(row, '未找到待处理的收货差异')
    if (row.state === 'OPEN') await u.call('/cases/' + row.id, { action, result, code: item.token })
  }
  const mainA = x.slice(0, 16),
    mainB = y.slice(0, 8)
  await ship(A, D, mainA, '松屿常规补货', {
    packageCode: a.pallets[0],
    prepare: async () => {
      await box(A, a.cartons[0], x.slice(0, 6))
      await box(A, a.cartons[1], x.slice(6, 12))
      await box(A, a.cartons[2], x.slice(12, 16))
      await pallet(A, a.pallets[0], mainA)
    },
  })
  await ship(B, D, mainB, '云川常规补货', {
    packageCode: b.pallets[0],
    prepare: async () => {
      await box(B, b.cartons[0], y.slice(0, 4))
      await box(B, b.cartons[1], y.slice(4, 8))
      await pallet(B, b.pallets[0], mainB)
    },
  })
  await pallet(D, a.pallets[0], mainA, true)
  await pallet(D, b.pallets[0], mainB, true)
  const first = [...x.slice(0, 6), ...y.slice(0, 4)]
  await ship(D, S, first, '湖滨一店跨厂拼托', {
    packageCode: d.pallets[0],
    prepare: async () => {
      await box(D, a.cartons[0], x.slice(0, 6), true)
      await box(D, b.cartons[0], y.slice(0, 4), true)
      await box(D, d.cartons[0], x.slice(0, 6))
      await box(D, d.cartons[1], y.slice(0, 4))
      await pallet(D, d.pallets[0], first)
    },
  })
  await pallet(S, d.pallets[0], first, true)
  await box(S, d.cartons[0], x.slice(0, 6), true)
  await box(S, d.cartons[1], y.slice(0, 4), true)

  const second = [...x.slice(6, 12), ...y.slice(4, 8)]
  const secondShipment = await ship(D, T, second, '云栖二店跨区配送', {
    packageCode: d.pallets[1],
    prepare: () => pallet(D, d.pallets[1], second),
    exceptions: [
      [y[4], 'CHECK', '包装受潮，等待复检'],
      [y[5], 'SHORT', '首轮卸货时未找到该件'],
      [y[6], 'REFUSED', '外包装破损，原车返运'],
    ],
  })
  await resolve(T, secondShipment, y[5], 'RECEIVE', '在第二车次找到原件，核码后补收')
  await box(T, a.cartons[1], x.slice(6, 12), true)
  await box(D, a.cartons[2], x.slice(12, 16), true)
  log('已核对跨厂家拼托、跨区审批、异议签收和补收')

  const back = await ship(T, D, [x[9], x[10]], '上海退换货复核', { kind: 'RETURN' })
  await resolve(D, back, x[9], 'PASS', '核实退货标签和批次，包装完好')
  await ship(D, A, [x[9]], '厂家返仓复检', { kind: 'RETURN' })
  const returnB = await ship(S, D, [y[3]], '湖滨一店换货', { kind: 'RETURN' })
  await resolve(D, returnB, y[3], 'PASS', '原标签清晰，无使用痕迹')
  const factory = await ship(D, B, [y[3]], '退回原厂', { kind: 'RETURN' })
  await resolve(B, factory, y[3], 'PASS', '复检合格，恢复库存')
  await ship(A, D, x.slice(16, 20), '华东补货在途', {
    pause: true,
    packageCode: a.cartons[3],
    prepare: () => box(A, a.cartons[3], x.slice(16, 20)),
  })
  await ship(D, T, [x[12]], '云栖跨区补货申请', { pause: true })
  await ship(D, S, [x[13]], '湖滨加急补货', { pause: true })
  await box(B, b.cartons[2], y.slice(8, 10))
  await ship(A, { ...A, warehouseId: A.retail }, [x[20]], '直营门店补货', { kind: 'TRANSFER' })
  await ship(B, { ...B, warehouseId: B.retail }, [y[10]], '体验店调拨', { kind: 'TRANSFER', pause: true })
  await ship(A, D, z, '渠道抽验样品')
  await ship(D, S, [z[0]], '湖滨门店抽验')
  await ship(D, T, [z[1]], '云栖门店抽验')
  log('已核对原渠道退货、厂家返仓、待收货单和调拨记录')

  async function take(u, missing, review) {
    const url = '/stocktakes'
    const list = await u.call(url)
    const candidate = list.records.find((c) => c.warehouse_id === u.warehouseId && c.maker_id === 0)
    const id =
      candidate?.id ||
      (await u.call(url, { warehouseId: u.warehouseId, makerId: 0, note: note('月底库存复核') })).id
    const path = url + '/' + id
    let detail = await u.call(path)
    assert(
      detail.log.some((row) => row.note === note('月底库存复核')),
      '仅允许复核本次专用盘点单',
    )
    assert(!detail.next && detail.lines.every((l) => marked.has(l.item_id)))
    if (detail.state === 'OPEN') {
      const pending = new Set(
        detail.lines
          .filter((l) => l.state === 'EXPECTED' && l.item_id !== missing?.itemId)
          .map((l) => l.item_id),
      )
      if (pending.size)
        await u.call(path + '/scan', { codes: codes(all.filter((i) => pending.has(i.itemId))) })
      await u.call(path + '/submit', {
        missing: missing ? 1 : 0,
        reason: missing ? '货位实盘少一件，转入复核区' : '逐件扫码，账实一致',
      })
      detail = await u.call(path)
    }
    if (review && detail.state === 'REVIEW')
      await u.call(path + '/review', {
        action: 'FOUND',
        codes: missing.token,
        reason: '在待上架区找回，复核单品身份后恢复可售',
      })
  }
  await take(A, x[23], true)
  await take(B)
  await take(D, x[15], false)
  await take(S)
  await take(T)
  const reserved = await stock(S)
  assert(
    [...result.shop1.items, ...result.shop1.other].every((i) =>
      reserved.some((s) => s.item_id === i.itemId && s.state === 'AVAILABLE' && !s.pallet && !s.carton),
    ),
  )
  const pinned = await stock(T)
  assert(
    result.shop2.items.every((i) =>
      pinned.some((s) => s.item_id === i.itemId && s.state === 'AVAILABLE' && !s.pallet && !s.carton),
    ),
  )
  await A.call('/recalls', {
    batchId: r.batchId,
    notice: note('抽验批次暂停流通，请携商品至原购买门店办理退换。'),
    contact: '松屿门店售后服务台',
  })
  log('已核对 5 家企业盘点、隔离与找回，完成指定批次召回。两家门店共保留 9 件可售样品。')
  return result
}
