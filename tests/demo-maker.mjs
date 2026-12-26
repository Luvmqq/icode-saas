// Business examples are identified by dedicated SKUs, batch numbers and idempotent print keys.
// Keep the returned labels and the private cache out of logs and the public repository.
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'

const print = '/v2/print'
const marketing = '/v2/marketing'
const date = (delta) => new Date(Date.now() + 8 * 3600000 + delta * 86400000).toISOString().slice(0, 10)

const products = {
  A: {
    prefix: 'SY',
    name: '杉雨藤条香薰',
    brand: '松屿 · 林间集',
    spec: '120 mL · 雪松与佛手柑',
    mode: 'INNER',
    ingredients: '植物来源扩香基液、香精、藤条',
    description: '旋开内塞后插入藤条，可按空间大小调整用量。请远离火源并避免儿童接触。',
    origin: '江苏省南京市江宁区',
    materials: '松屿香氛工坊 · 配液一线',
    quality: '外观、装量、密封性抽检合格',
    accent: '#225243',
    offer: '香氛系列满 128 元减 20 元',
    campaign: '林间集门店礼遇',
  },
  B: {
    prefix: 'YC',
    name: '溪行真空保温杯',
    brand: '云川 · 溪行',
    spec: '480 mL · 岩青色',
    mode: 'SCRATCH',
    ingredients: '316 不锈钢内胆、食品接触用硅胶密封圈',
    description: '首次使用前请清洗杯身与杯盖。盛放热饮后，请缓慢开启杯盖。',
    origin: '浙江省金华市永康市',
    materials: '云川金工厂 · 保温容器二线',
    quality: '杯盖防漏、保温性能、表面涂层抽检合格',
    accent: '#24526a',
    offer: '随行杯系列满 150 元减 25 元',
    campaign: '溪行装备季',
  },
  C: {
    prefix: 'SY',
    name: '白茶泡沫洗手液',
    brand: '松屿 · 林间集',
    spec: '300 mL · 按压瓶',
    mode: 'SCRATCH',
    ingredients: '水、甘油、椰油酰胺丙基甜菜碱、茶叶提取物',
    description: '按压取泡沫，揉搓双手后用清水冲洗。',
    origin: '江苏省南京市溧水区',
    materials: '松屿日化厂 · 灌装二线',
    quality: '泵头出液、净含量、包装密封性抽检合格',
    accent: '#685a37',
    offer: '指定洗护产品第二件半价',
    campaign: '白茶洗护体验礼',
  },
  E: {
    prefix: 'YC',
    name: '松岭折叠营灯',
    brand: '云川 · 溪行',
    spec: '暖白光 · 可充电',
    mode: 'SINGLE',
    ingredients: '铝合金、聚碳酸酯、硅胶',
    description: '展开提手即可悬挂。收纳前请关闭灯具，保持充电接口干燥。',
    origin: '浙江省宁波市宁海县',
    materials: '云川装备厂 · 营灯装配一线',
    quality: '点亮、充放电及提手结构抽检合格',
    accent: '#554633',
  },
}

function layout(roll) {
  const part = (type, x, y, w, h) => ({ type, x, y, w, h })
  return roll
    ? {
        width: 86,
        height: 52,
        margin: 0,
        gap: 0,
        paper: 'ROLL',
        parts: [
          part('qr', 3, 6, 35, 35),
          part('name', 40, 5, 42, 7),
          part('code', 40, 15, 42, 4),
          part('batch', 40, 21, 42, 4),
          part('date', 40, 27, 42, 4),
          part('barcode', 40, 35, 42, 8),
          part('serial', 4, 45, 78, 4),
        ],
      }
    : {
        width: 64,
        height: 42,
        margin: 7,
        gap: 2,
        paper: 'A4',
        parts: [
          part('qr', 1, 4, 29, 29),
          part('name', 31, 4, 31, 6),
          part('code', 31, 12, 31, 4),
          part('batch', 31, 18, 31, 4),
          part('date', 31, 24, 31, 4),
          part('serial', 3, 34, 58, 5),
        ],
      }
}

const catalog = async (u) => u(print + '/catalog')
async function prepare(ctx, users, logisticsOnly = false) {
  const { mark, save, read } = ctx
  const profile = new Map()
  for (const u of users) {
    const c = await catalog(u)
    const templates = []
    for (const roll of [false, true]) {
      const name =
        (roll ? '物流卷标 · 86 × 52' : logisticsOnly ? '仓储箱标 · A4' : '单品三列 · A4') + ' · ' + mark
      const existing = c.templates.find((t) => t.name === name)
      const t = existing || (await u(print + '/templates', { name, layout: layout(roll) }))
      templates.push(t.id)
    }
    profile.set(u, { templates, site: c.site || ctx.site || ctx.base || 'http://127.0.0.1:18191' })
  }
  return async function job(
    u,
    key,
    series,
    units,
    cartons,
    pallets,
    { pending = false, lost = [], retain = 0 } = {},
  ) {
    const { site, templates } = profile.get(u)
    const requestKey = 'maker-' + mark + '-' + key
    const { id: orderId } = await u(print + '/orders', {
      batchId: series?.batchId || null,
      units,
      cartons,
      pallets,
      site,
      templateId: templates[units ? 0 : 1],
      requestKey,
    })
    const uri = print + '/orders/' + orderId
    let order = await u(uri)
    for (let i = 0; i < 100 && ['QUEUED', 'PRINTING'].includes(order.status); i++) {
      await pause(400)
      order = await u(uri)
    }
    assert.ok(['READY', 'DELIVERED'].includes(order.status), '工单 ' + orderId + ' 当前状态 ' + order.status)
    if (pending) return { orderId, status: order.status }
    const cache = 'maker-' + key + '-' + mark
    if (order.status === 'READY') {
      const data = await u(uri + '/export', { format: 'PDF', start: 1, count: order.quantity })
      if (retain) {
        const credentials = data.labels
          .filter((l) => l.kind === 'UNIT' && l.seq <= retain)
          .map(({ token, innerToken, scratch }) => ({ token, innerToken, scratch }))
        await save(cache, { orderId, credentials })
      }
      await u(uri + '/deliver', { lost, reason: lost.length ? '抽检发现印刷套色偏移，销毁损耗标签' : '' })
      order = await u(uri)
    }
    const saved = retain ? await read(cache) : null
    const active = order.labels.filter((l) => l.status === 'ACTIVE')
    const items = active
      .filter((l) => l.kind === 'UNIT')
      .map(({ id, token, itemId, serial, seq }) => {
        const keys = saved?.orderId === orderId ? saved.credentials.find((k) => k.token === token) : null
        return { id, token, itemId, serial, seq, ...keys }
      })
    const codes = (kind) => active.filter((l) => l.kind === kind).map((l) => l.token)
    return {
      ...series,
      orderId,
      orderNo: order.orderNo,
      items,
      cartons: codes('CARTON'),
      pallets: codes('PALLET'),
    }
  }
}

async function history(u) {
  const all = []
  for (let offset = 0; ; offset += 50) {
    const rows = await u(print + '/changes?offset=' + offset)
    all.push(...rows.slice(0, 50))
    if (rows.length <= 50) return all
  }
}

export async function seedRedemptionPoints({ login, mark, log, read, save }) {
  for (const [account, name] of [
    ['shop1', '南京市 · 湖滨一店 · 一层服务台'],
    ['shop2', '上海市黄浦区 · 云栖二店 · 收银台'],
  ]) {
    const key = 'point-' + account + '-' + mark
    if (await read(key)) continue
    const shop = await login(account)
    const point = marketing + '/redemption-point'
    const current = await shop(point)
    if (!current.publicName) await shop(point, { publicName: name }, 200, 'PUT')
    await save(key, { applied: true })
  }
  log('核销网点公开展示信息已就绪')
}

export async function seedStorePrint(ctx) {
  const { login, mark, log } = ctx
  const users = [await login('shop1'), await login('shop2'), await login('dealer')]
  const job = await prepare(ctx, users, true)
  for (const [i, u] of users.entries()) {
    const key = 'WAREHOUSE-' + (i + 1)
    const done = await job(u, key, null, 0, 6, 2, { lost: [6] })
    await job(u, key + '-WAIT', null, 0, 4, 1, { pending: true })
    const detail = await u(print + '/orders/' + done.orderId)
    const forms = await history(u)
    for (const [seq, action, why] of [
      [1, 'REPRINT', '分拣箱标签磨损，旧标已回收并核对装箱清单'],
      [7, 'REPLACE', '周转托盘旧标无法辨识，申请更换托盘码'],
    ]) {
      const reason = why + ' · ' + mark
      if (forms.some((r) => r.orderNo === done.orderNo && r.reason === reason)) continue
      const label = detail.labels.find((r) => r.seq === seq)
      if (!label || label.status !== 'ACTIVE') continue
      await u(print + '/labels/' + label.id + '/changes', {
        action,
        reason,
        intact: action === 'REPRINT',
        recovered: action === 'REPRINT',
      })
    }
  }
  log('门店及经销商仓储箱/托标、待交付工单与补换标申请已就绪')
}

export async function seedMaker(ctx) {
  const { login, mark, log, read, save } = ctx
  assert.match(mark, /^[A-Za-z0-9_-]{2,12}$/)
  const A = await login('admin'),
    B = await login('admin_b'),
    D = await login('dealer'),
    operator = await login('printer')
  const job = await prepare(ctx, [A, B, D])

  async function makeProduct(u, key, n) {
    const p = products[key]
    const sku = p.prefix + '-' + mark + '-0' + n
    const existing = (await catalog(u)).products.find((x) => x.sku === sku)
    if (existing) assert.equal(existing.name, p.name, '预留 SKU 已由不同产品使用')
    const productId = existing?.id || (await u('/products', { name: p.name, sku })).id
    if (!existing || (!existing.brand && !existing.spec && !existing.description && !existing.ingredients)) {
      const { mode, brand, spec, description, ingredients } = p
      await u(print + '/products/' + productId, { mode, brand, spec, description, ingredients }, 200, 'PUT')
    }
    return { productId, sku, ...p }
  }
  async function batch(u, p, key, days) {
    const batchNo = p.sku + '-' + key
    const existing = (await catalog(u)).batches.find(
      (b) => b.batchNo === batchNo && b.productId === p.productId,
    )
    const batchId =
      existing?.id ||
      (
        await u(print + '/batches', {
          batchNo,
          productId: p.productId,
          producedOn: date(-days),
          expiresOn: p.prefix === 'SY' ? date(720 - days) : null,
          origin: p.origin,
          materials: p.materials,
          quality: p.quality,
        })
      ).id
    return { batchNo, batchId, productId: p.productId }
  }

  const secondaryA = await makeProduct(A, 'C', 2),
    secondaryB = await makeProduct(B, 'E', 2)
  const mainA = await makeProduct(A, 'A', 1),
    mainB = await makeProduct(B, 'B', 1)
  const c = await batch(A, secondaryA, '01', 28),
    e = await batch(B, secondaryB, '01', 25)
  const r = await batch(A, mainA, '01', 21)
  const a = await batch(A, mainA, '02', 11),
    b = await batch(B, mainB, '02', 9)
  const goods = {}
  goods.A = await job(A, 'A', a, 24, 4, 1, { retain: 6 })
  goods.B = await job(B, 'B', b, 12, 3, 1, { retain: 1 })
  goods.R = await job(A, 'R', r, 3, 0, 0)
  goods.D = await job(D, 'D', null, 0, 2, 2)
  goods.C = await job(A, 'C', c, 8, 2, 0, { retain: 1, lost: [8] })
  goods.E = await job(B, 'E', e, 6, 1, 0, { lost: [6] })
  for (const [key, qty] of Object.entries({ A: 24, B: 12, R: 3 })) assert.equal(goods[key].items.length, qty)
  await job(A, 'A-WAIT', a, 12, 1, 0, { pending: true })
  await job(B, 'B-WAIT', b, 8, 2, 0, { pending: true })
  log('厂家产品与批次、印刷模板、交付与待领取工单已就绪')

  const forms = await history(operator)
  const cOrder = await operator(print + '/orders/' + goods.C.orderId)
  async function change(seq, action, reason, approve) {
    const note = reason + ' · ' + mark
    const existing = forms.find((v) => v.orderNo === cOrder.orderNo && v.reason === note)
    if (existing && existing.status !== 'WAITING') return
    const label = cOrder.labels.find((l) => l.seq === seq)
    if (!label || label.status !== 'ACTIVE') return
    const reprint = action === 'REPRINT'
    const form =
      existing ||
      (await operator(print + '/labels/' + label.id + '/changes', {
        action,
        reason: note,
        recovered: reprint,
        intact: reprint,
      }))
    if (approve !== undefined) await A(print + '/changes/' + form.id + '/review', { approve })
  }
  await change(9, 'REPRINT', '箱体完整，原标油墨模糊，旧标已回收', true)
  await change(2, 'REPLACE', '单品外标折损，申请更换配对标签', true)
  await change(3, 'REPLACE', '外箱边角变形，申请更换箱内单品标签', false)
  await change(10, 'REPRINT', '装车前复核发现箱标边缘翘起，内容与装箱单已核对')
  await change(4, 'REPLACE', '单品刮层破损，申请重新配码')
  goods.C = await job(A, 'C', c, 8, 2, 0, { retain: 1, lost: [8] })
  const bForms = await history(B)
  const eOrder = await B(print + '/orders/' + goods.E.orderId)
  for (const [seq, action, why] of [
    [7, 'REPRINT', '箱标印迹不清，已回收原标并核对装箱清单'],
    [4, 'REPLACE', '成品单件外标破损，申请换码'],
  ]) {
    const reason = why + ' · ' + mark
    if (bForms.some((form) => form.orderNo === eOrder.orderNo && form.reason === reason)) continue
    const label = eOrder.labels.find((l) => l.seq === seq)
    if (!label || label.status !== 'ACTIVE') continue
    await B(print + '/labels/' + label.id + '/changes', {
      action,
      reason,
      intact: action === 'REPRINT',
      recovered: action === 'REPRINT',
    })
  }
  log('补印与换标审批已就绪')

  async function promote(u, p, group, key) {
    const info = await u(marketing)
    const scope = 'PRODUCT',
      target = String(p.productId)
    const pages = info.versions.filter((v) => v.scope_type === scope && v.target === target)
    const marker = 'page-' + key + '-' + mark
    if (!pages.length || (await read(marker))) {
      let state = await read(marker)
      if (!pages.length || !state || state.target !== target) state = { target }
      const persist = async () => save(marker, state)
      if (!pages.length) await persist()
      const card = (type, title = '', text = '', image = '') => ({ type, title, text, image })
      const make = (withJourney, image = '') => ({
        color: p.accent,
        radius: 18,
        cards: [
          card('hero', p.name, p.spec, image),
          ...(p.mode === 'SINGLE' ? [] : [card('benefit', '到店礼遇')]),
          card('product', '产品信息'),
          card('batch', '生产批次'),
          ...(withJourney ? [card('journey', '流转记录'), card('quality', '原料与质检')] : []),
          card('contact', '售后服务', '如需咨询，请向购买门店提供产品批号。'),
        ],
      })
      const version = async (name, design, live) => {
        if (state[name]) return
        const { id } = await u(marketing + '/pages', { scope, target, design })
        if (live) await u(marketing + '/pages/' + id + '/publish', {})
        state[name] = id
        await persist()
      }
      if (!state.live) {
        if (!pages.length || pages.every((v) => Object.values(state).includes(v.id))) {
          await version('previous', make(false), true)
          const image = await cover(key)
          await version('live', make(true, image), true)
        }
      }
      if (state.live && !state.draft) {
        const draft = make(true)
        draft.cards.splice(1, 0, card('text', '包装回收', '使用完毕后，请按当地分类要求回收包装。'))
        await version('draft', draft, false)
      }
      if (state.live && (key === 'A' || key === 'B')) {
        // Keep the product page in force. Alternative scopes are editable drafts only.
        for (const [scopeType, value] of [
          ['BRAND', p.brand],
          ['BATCH', String(group.batchId)],
        ]) {
          if (info.versions.some((v) => v.scope_type === scopeType && v.target === value)) continue
          const draft = make(true)
          draft.cards[0] =
            scopeType === 'BRAND'
              ? card('hero', '', '产品信息与门店服务')
              : card('hero', p.name, '生产批次 ' + group.batchNo)
          await u(marketing + '/pages', { scope: scopeType, target: value, design: draft })
        }
      }
    }
    if (!p.campaign || !info.stores.length) return
    const name = p.campaign + ' · ' + mark
    const existing = info.campaigns.find(
      (v) => v.name === name && v.product_id === p.productId && v.batch_id === group.batchId,
    )
    group.campaignId =
      existing?.id ||
      (
        await u(marketing + '/campaigns', {
          name,
          product: p.productId,
          batch: group.batchId,
          offer: p.offer,
          starts: date(-1),
          ends: date(180),
          expires: date(210),
          stores: info.stores.map((v) => v.id),
        })
      ).id
  }
  await promote(A, mainA, goods.A, 'A')
  await promote(B, mainB, goods.B, 'B')
  await promote(A, secondaryA, goods.C, 'C')
  await promote(B, secondaryB, goods.E, 'E')
  log('扫码页面、草稿、历史版本与门店优惠已就绪')
  return goods
}

// Local vector artwork, rasterized in memory so it uses the same image format as editor uploads.
async function cover(key) {
  const { chromium } = await import('playwright')
  const { existsSync } = await import('node:fs')
  const browser = await chromium.launch({
    headless: true,
    ...(existsSync(chromium.executablePath()) ? {} : { channel: process.env.BROWSER_CHANNEL || 'msedge' }),
  })
  try {
    const page = await browser.newPage()
    const perfumed = key === 'A' || key === 'C'
    const colors = perfumed
      ? ['#ede6d2', '#cfdccb', '#92ac8c', '#466956', '#f9e0a7', '#ad6e30', '#613016']
      : ['#e4f0f2', '#b5d2df', '#789aa9', '#22485f', '#9bb9c8', '#4e7a88', '#24404c']
    const [sky, haze, hill, pine, glass, mid, shadow] = colors
    const label = perfumed ? 'SONGYU' : 'YUNCHUAN'
    const name = { A: 'CEDAR  /  120 mL', B: 'TRAIL  /  480 mL', C: 'TEA  /  300 mL', E: 'CAMP  /  LIGHT' }[
      key
    ]
    const branches = Array.from(
      { length: 7 },
      (_, i) =>
        '<path d="M ' +
        (438 + i * 4) +
        ' 183 L ' +
        (371 + i * 26) +
        ' ' +
        (12 + Math.abs(3 - i) * 12) +
        '" stroke="#866c46" stroke-width="4" stroke-linecap="round"/>',
    ).join('')
    const ridges = Array.from({ length: 16 }, (_, i) => {
      const x = i < 8 ? 25 + 35 * i : 617 + 36 * (i - 8)
      return (
        '<path d="M ' +
        x +
        ' 290 l -26 0 15 -28 -11 0 15 -27 -7 0 14 -30 14 30 -7 0 15 27 -11 0 15 28Z" fill="' +
        pine +
        '" opacity=".33" transform="translate(0 ' +
        ((i % 4) * 9 - 19) +
        ')"/>'
      )
    }).join('')
    const top =
      key === 'A'
        ? branches + '<rect x="414" y="142" width="72" height="32" rx="7" fill="#292d2a"/>'
        : key === 'C'
          ? '<path d="M440 98 V50 H376" fill="none" stroke="#283934" stroke-width="14"/><rect x="414" y="86" width="72" height="24" rx="5" fill="#30423e"/>'
          : key === 'B'
            ? '<rect x="388" y="39" width="124" height="46" rx="13" fill="#233842"/><rect x="393" y="79" width="114" height="12" fill="#c7d3cf"/>'
            : '<path d="M382 111 V96 a68 62 0 1 1 136 0 V111" fill="none" stroke="#354c56" stroke-width="9"/><rect x="350" y="100" width="200" height="26" rx="9" fill="#435c66"/>'
    const [w, y] = { A: [178, 168], B: [134, 90], C: [164, 106], E: [162, 121] }[key],
      x = 450 - w / 2
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="390">' +
      '<defs><linearGradient id="sky" x2="0%" y2="100%"><stop stop-color="' +
      sky +
      '"/><stop offset="1" stop-color="' +
      haze +
      '"/></linearGradient><linearGradient id="body"><stop stop-color="' +
      shadow +
      '"/><stop offset=".16" stop-color="' +
      glass +
      '"/><stop offset=".49" stop-color="' +
      mid +
      '"/><stop offset="1" stop-color="' +
      shadow +
      '"/></linearGradient></defs>' +
      '<rect width="900" height="390" fill="url(#sky)"/><circle cx="680" cy="102" r="63" fill="#fff9e6" opacity=".86"/>' +
      '<path d="M0 148L182 74L297 146L427 86L660 206L800 117L900 155V390H0Z" fill="' +
      hill +
      '" opacity=".45"/>' +
      '<path d="M0 228L130 166L350 232L581 197L785 151L900 206V390H0Z" fill="' +
      hill +
      '" opacity=".66"/>' +
      ridges +
      '<path d="M0 250 Q246 222 415 268 T900 235 V390H0Z" fill="' +
      pine +
      '" opacity=".68"/>' +
      '<path d="M0 312Q170 290 394 302T900 304V390H0Z" fill="' +
      sky +
      '"/><ellipse cx="483" cy="343" rx="149" ry="16" fill="' +
      shadow +
      '" opacity=".17"/>' +
      top +
      '<rect x="' +
      x +
      '" y="' +
      y +
      '" width="' +
      w +
      '" height="' +
      (343 - y) +
      '" fill="url(#body)" rx="23"/>' +
      '<rect x="' +
      (x + 5) +
      '" y="208" width="' +
      (w - 10) +
      '" height="90" rx="3" fill="#fff8e5" opacity=".94"/>' +
      '<g font-family="Arial,sans-serif" text-anchor="middle" fill="#283c3c"><text x="450" y="244" font-size="18" font-weight="700" letter-spacing="1.5">' +
      label +
      '</text><text x="450" y="270" font-size="11" letter-spacing="1">' +
      name +
      '</text></g></svg>'
    return await page.evaluate(async (svg) => {
      const im = new Image()
      im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
      await im.decode()
      const c = document.createElement('canvas')
      c.width = 900
      c.height = 390
      c.getContext('2d').drawImage(im, 0, 0)
      return c.toDataURL('image/webp', 0.94)
    }, svg)
  } finally {
    await browser.close()
  }
}

// Fresh labels for a second sales counter. Keep the hidden codes only in the private fixture directory.
export async function seedRefill(ctx, group) {
  const user = await ctx.login('admin')
  const job = await prepare(ctx, [user])
  const series = { batchNo: group.batchNo, productId: group.productId, batchId: group.batchId }
  const more = await job(user, 'REPLENISH', series, 4, 0, 0, { retain: 4 })
  ctx.save('refill', more)
  return more
}

export async function seedQualityCheck(ctx) {
  const u = await ctx.login('admin_b')
  const info = await catalog(u)
  const p = info.products.find((x) => x.sku === 'YC-' + ctx.mark + '-02')
  assert(p && p.name === products.E.name)
  const batchNo = p.sku + '-QC'
  const batchId =
    info.batches.find((b) => b.batchNo === batchNo && b.productId === p.id)?.id ||
    (
      await u(print + '/batches', {
        productId: p.id,
        batchNo,
        producedOn: date(-10),
        expiresOn: null,
        origin: products.E.origin,
        materials: products.E.materials,
        quality: '充电接口抽检，留样复核',
      })
    ).id
  if ((await u('/v2/flow/recalls')).some((r) => r.batch_id === batchId)) return
  const job = await prepare(ctx, [u])
  const qc = await job(u, 'QUALITY', { batchId, batchNo }, 2, 0, 0)
  const warehouseId = ctx.read('flow').makerB.warehouseId
  const rows = await u('/v2/flow/stock?warehouse=' + warehouseId)
  const codes = qc.items
    .filter((i) => !rows.some((x) => x.item_id === i.itemId))
    .map((i) => i.token)
    .join('\n')
  if (codes) await u('/v2/flow/inbound', { warehouseId, codes, note: ctx.mark + ' 营灯抽检入库' })
  await u('/v2/flow/recalls', {
    batchId,
    notice: ctx.mark + ' 营灯抽检批次暂停使用，请到店更换。',
    contact: '云川体验店服务台',
  })
  ctx.save('quality', qc)
  ctx.log('云川独立抽检批次召回 2 件')
}
