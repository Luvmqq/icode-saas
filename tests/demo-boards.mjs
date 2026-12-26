// A shared second layout for each demo organization. Every tile is rechecked per viewer.
export async function seedBoards({ login, log, mark }) {
  const settings = {
    owner: ['平台经营', 'tenants orders cash', 'usage/bar plans/pie refund/line seats/bar'],
    admin: ['松屿扫码与履约', 'output coupons redeemed', 'scans/map stock/bar returns/line print/bar'],
    admin_b: ['云川生产与营销', 'print scans redeemed', 'input/line stock/pie coupons/bar output/bar'],
    dealer: ['经销交付', 'input output returns', 'stock/map receiving/number pending/number stock/bar'],
    shop1: ['湖滨门店经营', 'stock sales store', 'input/line stock/pie returns/bar print/bar'],
    shop2: ['云栖门店经营', 'stock sales store', 'input/bar stock/pie returns/bar print/bar'],
  }
  const route = '/v2/reports/boards'
  let added = 0
  for (const [user, [label, totals, charts]] of Object.entries(settings)) {
    const session = await login(user)
    const name = label + ' · ' + mark
    const existing = await session(route)
    if (existing.some((v) => v.name === name)) continue
    const tiles = [...totals.split(' ').map((x) => x + '/number'), ...charts.split(' ')].map((s, i) => {
      const [metric, chart] = s.split('/')
      return { metric, chart, width: i === 3 || i === 6 ? 2 : 1, height: 1 }
    })
    await session(route, { name, shared: true, tiles })
    added++
  }
  log('经营大屏已核对 6 个工作空间，新增 ' + added + ' 个已发布布局')
}
