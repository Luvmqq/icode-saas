// Explicitly opt in to changes on a separate demo deployment. See docs/07-演示数据和复验.md.
import assert from 'node:assert/strict'
import { context } from './demo-session.mjs'
import { seedBusiness } from './demo-business.mjs'
import {
  seedMaker,
  seedRefill,
  seedQualityCheck,
  seedStorePrint,
  seedRedemptionPoints,
} from './demo-maker.mjs'
import { seedFlow } from './demo-flow.mjs'
import { seedBoards } from './demo-boards.mjs'

assert(process.argv.includes('--apply'), 'Use --apply only for demo data')
const ctx = context()
const open = ctx.login
const sessions = new Map()
ctx.login = async (name) => {
  if (!sessions.has(name)) sessions.set(name, open(name))
  return sessions.get(name)
}
const op = await ctx.login('owner')
assert.equal((await op('/v2/billing/finance')).sandbox, true, 'Demo sandbox required')
await seedBusiness(ctx)
const goods = await seedMaker(ctx)
ctx.save('goods', goods)
const flow = await seedFlow({ ...ctx, goods })
ctx.save('flow', flow)
const refill = await seedRefill(ctx, goods.A)
await seedFlow({ ...ctx, goods, refill })
await seedQualityCheck(ctx)
await seedStorePrint(ctx)
await seedRedemptionPoints(ctx)
await seedBoards(ctx)
await op('/v2/reports/rebuild', {})
console.log('PASS', ctx.mark, '演示交易、生产、配送、门店与大屏')
