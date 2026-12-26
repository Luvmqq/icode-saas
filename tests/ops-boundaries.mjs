// Isolated local authorization regression. Only the test-created records may change.
import assert from 'node:assert/strict'
import { context } from './demo-session.mjs'
import { writeFileSync } from 'node:fs'
const ctx = context()
assert.equal(new URL(ctx.site).hostname, '127.0.0.1')
const log = []
const record = (user, path, action) => log.push({ user, path, action, result: 'PASS', method: 'API' })
const unique = 'PERM-' + Date.now()
const [a, b, editor, viewer, printer, deal, warehouse] = await Promise.all(
  ['admin', 'admin_b', 'editor', 'viewer', 'printer', 'dealer', 'keeper'].map((u) => ctx.login(u)),
)
const item = { name: '授权检查', sku: unique }
const { id } = await a('/products', item)
const path = '/products/' + id
for (const [user, client] of [
  ['viewer', viewer],
  ['printer', printer],
]) {
  await client('/products/import', { rows: [item] }, 403)
  await client(path, item, 403, 'PUT')
  await client(path, undefined, 403, 'DELETE')
  await client(path + '/codes', {}, 403)
  record(user, 'products', '拒绝产品导入、编辑、删除和发码')
}
await b(path, undefined, 404)
await b(path, item, 404, 'PUT')
await b(path, undefined, 404, 'DELETE')
await b(path + '/codes', undefined, 404)
record('admin_b', 'products', '不可查看、修改、删除或获取其他厂家同编号档案的码')
const duplicate = await b('/products', item)
await b('/products/' + duplicate.id, undefined, 200, 'DELETE')
assert.equal((await a(path)).sku, unique)
record('admin_b', 'products', '不同企业可使用同一编号，互不覆盖')
await editor(path, undefined, 403, 'DELETE')
await editor(path, { ...item, name: '授权更改' }, 200, 'PUT')
assert.equal((await a(path)).name, '授权更改')
record('editor', 'products', '允许编辑但禁止删除产品')
await a(
  '/products/import',
  {
    rows: [
      { ...item, sku: unique + '-tmp' },
      { name: ' ', sku: unique + '-empty' },
    ],
  },
  400,
)
await a('/products/import', { rows: Array(501).fill(item) }, 400)
assert(!(await a('/products')).some((r) => r.sku === unique + '-tmp'))
record('admin', 'products', '拒绝空白产品名和超过 500 行的导入，未写入首行')
await a(path, undefined, 200, 'DELETE')
await a(path, undefined, 404)
record('admin', 'products', '删除未使用产品后查询返回不存在')
const boards = '/v2/reports/boards'
const sample = {
  name: unique,
  shared: false,
  tiles: [{ metric: 'stock', chart: 'bar', width: 1, height: 1 }],
}
const board = await deal(boards, sample)
const entity = (await deal(boards)).find((row) => row.id === board.id)
assert(!(await warehouse(boards)).some((row) => row.id === board.id))
assert(!(await a(boards)).some((row) => row.id === board.id))
record('keeper', 'dashboard', '同企业其他账号不可见私人布局')
record('admin', 'dashboard', '其他企业不可见私人布局')
await deal(boards, { ...sample, id: board.id, version: entity.version, shared: true })
await deal(boards, { ...sample, id: board.id, version: entity.version }, 409)
assert((await warehouse(boards)).some((row) => row.id === board.id))
assert(!(await a(boards)).some((row) => row.id === board.id))
record('dealer', 'dashboard', '共享仅限本企业，旧版本提交冲突')
await warehouse(boards + '/' + board.id, undefined, 403, 'DELETE')
await a(boards + '/' + board.id, undefined, [403, 404, 409], 'DELETE')
assert((await deal(boards)).some((row) => row.id === board.id))
record('keeper', 'dashboard', '只读仓管不可删除共享布局')
record('admin', 'dashboard', '其他企业不可删除共享布局')
await deal(boards + '/' + board.id, undefined, 200, 'DELETE')
if (process.env.OPS_OUT) writeFileSync(process.env.OPS_OUT, JSON.stringify(log, null, 2))
console.log('PASS', log.length, 'local data boundaries')
