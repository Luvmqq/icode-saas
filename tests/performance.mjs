// Local benchmark. Run tests/performance.ps1 from the repository root with the application images available.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'

const host = 'http://127.0.0.1:18296'
const site = host
const orders = '/v2/print/orders'
const balances = '/v2/print/balances'
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms))
const report = (name, data) => {
  mkdirSync('../tmp', { recursive: true })
  writeFileSync('../tmp/icode-perf-' + name + '.json', JSON.stringify(data, null, 2))
  console.log(JSON.stringify(data))
}
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const worker = 'icode-perf-worker-1',
  database = 'icode-perf-db-1'
for (const container of [worker, database, 'icode-perf-api-1']) {
  assert.equal(
    docker('inspect', '--format', '{{index .Config.Labels "com.docker.compose.project"}}', container),
    'icode-perf',
  )
}
assert.equal(docker('port', 'icode-perf-api-1', '8080/tcp'), '127.0.0.1:18296')
const sql = (statement) =>
  docker(
    'exec',
    database,
    'sh',
    '-c',
    'MYSQL_PWD="$MYSQL_PASSWORD" mysql -N -uicode icode -e "$1"',
    'sh',
    statement,
  )
async function login(username) {
  let cookie = '',
    token = ''
  async function call(path, body, expected = 200, method = body ? 'POST' : 'GET') {
    const form = body instanceof URLSearchParams
    const headers = { Cookie: cookie, 'X-CSRF-TOKEN': token }
    if (body && !form) headers['Content-Type'] = 'application/json'
    const r = await fetch(host + '/api' + path, {
      method,
      headers,
      body: form ? body : body && JSON.stringify(body),
      signal: AbortSignal.timeout(90000),
      redirect: 'manual',
    })
    if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
    const raw = await r.text()
    if (expected === null) return { status: r.status, value: r.ok && raw ? JSON.parse(raw) : undefined }
    assert.equal(r.status, expected, path + ' ' + raw.slice(0, 120))
    return raw ? JSON.parse(raw) : undefined
  }
  token = (await call('/auth/csrf')).token
  await call(
    '/auth/login',
    new URLSearchParams({ username, password: process.env.DEMO_PASSWORD || 'iCode2026!' }),
    204,
  )
  token = (await call('/auth/csrf')).token
  return call
}
const order = (batchId, units) => ({ batchId, units, cartons: 0, pallets: 0, requestKey: randomUUID(), site })
async function recovery() {
  const user = await login('admin_b')
  const batch = (await user('/v2/print/catalog')).batches.find((b) => b.sku === 'YC-001')
  assert.equal(batch.mode, 'SINGLE')
  const start = Date.now(),
    units = 100000
  assert.equal((await user(balances)).UNIT.available, units)
  const { id } = await user(orders, order(batch.id, units))
  assert(Number.isSafeInteger(id))
  let interrupted = 0,
    resumed = 0,
    checkpoint = 0
  const progress = []
  while (Date.now() - start < 1200000) {
    const job = (await user(orders)).find((r) => r.id === id)
    if (!progress.length || job.generated - progress.at(-1).done >= 10000 || job.status === 'READY') {
      progress.push({ seconds: Math.round((Date.now() - start) / 1000), done: job.generated })
      console.log(job.status, job.generated)
    }
    assert.notEqual(job.status, 'FAILED')
    if (job.status === 'READY') break
    if (job.generated >= 2500 && !interrupted) {
      interrupted = job.generated
      docker('kill', '--signal=KILL', worker)
      try {
        checkpoint = Number(sql('SELECT COUNT(*) FROM print_label WHERE order_id=' + id))
        assert.equal(checkpoint, Number(sql('SELECT `generated` FROM print_order WHERE id=' + id)))
        assert(checkpoint >= interrupted && checkpoint < units)
        await pause(1500)
      } finally {
        docker('start', worker)
      }
      console.log('worker restart at', checkpoint)
    } else if (checkpoint > 0 && !resumed && job.generated > checkpoint) resumed = job.generated
    await pause(checkpoint ? 2500 : 500)
  }
  assert(resumed > checkpoint && interrupted > 0)
  const ready = Date.now()
  assert.equal((await user(orders)).find((r) => r.id === id).status, 'READY')
  const counts = sql(
    'SELECT COUNT(*),COUNT(DISTINCT token),COUNT(DISTINCT seq),COUNT(DISTINCT item_id),MIN(seq),MAX(seq) FROM print_label WHERE order_id=' +
      id,
  )
    .split(/\s+/)
    .map(Number)
  assert.deepEqual(counts, [units, units, units, units, 1, units])
  const csvStart = Date.now()
  let exported = 0,
    chunks = 0
  while (exported < units) {
    const { csv } = await user(orders + '/' + id + '/export', {
      format: 'CSV',
      start: exported + 1,
      count: 250,
    })
    const rows = csv.trimEnd().split(/\r?\n/)
    assert.equal(rows.length, 250)
    for (const line of rows) {
      const columns = line.split(',')
      assert.equal(Number(columns[1]), ++exported)
      assert.equal(columns[2], 'UNIT')
      assert.ok(columns[4].includes('/s/'))
    }
    if (++chunks === 1) await user(orders + '/' + id + '/deliver', { lost: [] }, 409)
  }
  const coverage = await user(orders + '/' + id)
  assert.equal(coverage.issued, units)
  assert.equal(coverage.nextStart, units + 1)
  const exportMs = Date.now() - csvStart
  await user(orders + '/' + id + '/deliver', { lost: [] })
  const balance = (await user(balances)).UNIT
  assert.equal(balance.available, 0)
  assert.equal(balance.spent, units)
  assert.equal(balance.held, 0)
  const active = Number(
    sql(
      "SELECT COUNT(*) FROM item i JOIN print_label l ON i.id=l.item_id AND i.order_id=l.order_id WHERE l.status='ACTIVE' AND i.status='ACTIVE' AND l.order_id=" +
        id,
    ),
  )
  assert.equal(active, units)
  report('recovery', {
    image: docker('inspect', '--format', '{{.Image}}', worker),
    started: new Date(start),
    order: id,
    units,
    interrupted,
    checkpoint,
    resumed,
    progress,
    readyMs: ready - start,
    exported,
    chunks,
    exportMs,
    partialDeliveryStatus: 409,
    totalMs: Date.now() - start,
    counts,
    active,
    balance,
  })
}
if (process.argv[2] === 'recovery') await recovery()
async function contention() {
  const sessions = await Promise.all([login('admin'), login('admin')])
  const [user] = sessions
  const batch = (await user('/v2/print/catalog')).batches.find((b) => b.sku === 'SY-001')
  const before = (await user(balances)).UNIT
  const start = Date.now(),
    { id } = await user(orders, order(batch.id, before.available - 1))
  let wins = 0,
    conflicts = 0,
    excess = 0
  const rounds = 100
  try {
    for (let i = 0; i < rounds; i++) {
      assert.equal((await user(balances)).UNIT.available, 1)
      const results = await Promise.all(sessions.map((s) => s(orders, order(batch.id, 1), null)))
      const winners = results.filter((x) => x.status === 200)
      const losers = results.filter((x) => x.status === 409)
      wins += winners.length
      conflicts += losers.length
      excess += Math.max(0, winners.length - 1)
      assert.equal(winners.length, 1, JSON.stringify(results))
      assert.equal(losers.length, 1, JSON.stringify(results))
      const after = (await user(balances)).UNIT
      assert.equal(after.available, 0)
      assert.equal(after.held, before.held + before.available)
      await user(orders + '/' + winners[0].value.id + '/cancel', {})
    }
  } finally {
    await user(orders + '/' + id + '/cancel', {})
  }
  assert.deepEqual((await user(balances)).UNIT, before)
  report('contention', {
    image: docker('inspect', '--format', '{{.Image}}', 'icode-perf-api-1'),
    started: new Date(start),
    elapsedMs: Date.now() - start,
    rounds,
    simultaneous: sessions.length,
    wins,
    conflicts,
    excess,
    before,
  })
}
if (process.argv[2] === 'contention') await contention()

async function loadTest() {
  const concurrency = 50,
    duration = 900000
  const user = await login('admin_b')
  const job = (await user(orders)).find((r) => r.quantity === 100000 && r.status === 'DELIVERED')
  assert.ok(job, 'Complete the recovery run before starting the timed benchmark')
  assert.ok(Number.isSafeInteger(job.id))
  const context = await user('/v2/flow/context')
  const warehouseId = context.warehouses.find((x) => x.tenant_id === context.tenant.id).id
  const catalog = await user('/v2/print/catalog')
  const product = catalog.products.find((p) => p.sku === 'YC-001')
  const tokens = sql(
    'SELECT token FROM print_label l WHERE l.order_id=' +
      job.id +
      " AND l.status='ACTIVE' AND NOT EXISTS(SELECT 1 FROM flow_stock s WHERE s.item_id=l.item_id) ORDER BY seq LIMIT 2500",
  ).split(/\s+/)
  assert.equal(tokens.length, 2500)
  // Create distinct employee fixtures before timing, under an isolated demo tenant only.
  const prefix = 'perf' + randomUUID().slice(0, 8)
  const users = Array.from({ length: concurrency }, (_, i) => prefix + 'u' + i)
  const accounts = users.map((n) => "SELECT '" + n + "' AS username").join(' UNION ALL ')
  sql(`START TRANSACTION;
 INSERT INTO app_role(tenant_id,name,permissions)
 SELECT tenant_id,'${prefix}','print.read,print.write,flow.read,flow.write,billing.read' FROM app_user WHERE username='admin_b';
 INSERT INTO app_user(username,name,role,tenant_id,password_hash)
 SELECT u.username,u.username,'EDITOR',a.tenant_id,a.password_hash FROM (${accounts}) u CROSS JOIN app_user a WHERE a.username='admin_b';
 INSERT INTO user_role(user_id,role_id)
 SELECT u.id,r.id FROM app_user u JOIN app_role r ON r.tenant_id=u.tenant_id WHERE u.username LIKE '${prefix}u%' AND r.name='${prefix}';
 COMMIT;`)
  const sessions = []
  for (const name of users) sessions.push(await login(name))
  let nextToken = 0
  const stats = {}
  const errors = {}
  const add = (metric, ms, status) => {
    const entry = (stats[metric] ??= { success: [], failed: 0 })
    if (status === 200) entry.success.push(ms)
    else {
      entry.failed++
      const key = metric + ' ' + status
      errors[key] = (errors[key] || 0) + 1
    }
  }
  const summary = (s) => {
    const ok = s.flatMap((e) => e.success).sort((a, b) => a - b)
    const failed = s.reduce((n, e) => n + e.failed, 0)
    const percentile = (q) => Number((ok[Math.ceil(ok.length * q) - 1] || 0).toFixed(2))
    return {
      requests: ok.length + failed,
      failed,
      p50: percentile(0.5),
      p95: percentile(0.95),
      p99: percentile(0.99),
      max: percentile(1),
    }
  }
  const started = new Date(),
    start = performance.now(),
    deadline = start + duration
  const progress = setInterval(
    () => console.log(new Date().toISOString(), JSON.stringify(summary(Object.values(stats)))),
    60000,
  )
  async function client(call, id) {
    await pause(id * 80)
    let turn = id
    while (performance.now() < deadline) {
      const index = turn++ % 10
      let metric,
        path,
        method = 'GET',
        body
      switch (index) {
        case 0:
          metric = 'home'
          path = '/v2/portal/home'
          break
        case 1:
          metric = 'orders'
          path = orders
          break
        case 2:
          metric = 'profile'
          path = '/v2/print/products/' + product.id
          method = 'PUT'
          body = {
            mode: 'SINGLE',
            brand: product.brand,
            spec: product.spec,
            description: 'Load ' + id + '-' + turn,
          }
          break
        case 3:
          metric = 'job'
          path = orders + '/' + job.id + '?offset=' + 50 * (turn % 24)
          break
        case 4:
          metric = 'balance'
          path = balances
          break
        case 5:
          metric = 'trace'
          path = '/v2/flow/trace?q=' + tokens[Math.max(0, nextToken - 1)]
          break
        case 6:
          metric = 'labels'
          path = '/v2/print/labels?offset=' + 50 * (turn % 10)
          break
        case 7:
          metric = 'inbound'
          path = '/v2/flow/inbound'
          method = 'POST'
          body = { warehouseId, codes: tokens[nextToken++] }
          break
        case 8:
          metric = 'stock'
          path = '/v2/flow/stock'
          break
        case 9:
          metric = 'flow'
          path = '/v2/flow/context'
          break
      }
      const t0 = performance.now()
      let status
      try {
        status = (await call(path, body, null, method)).status
      } catch (e) {
        status = e.name
      }
      add(method + ' ' + metric, performance.now() - t0, status)
      await pause(Math.max(0, Math.min(4000 + Math.random() * 2000, deadline - performance.now())))
    }
  }
  await Promise.all(sessions.map(client))
  clearInterval(progress)
  const read = summary(
    Object.entries(stats)
      .filter(([k]) => k.startsWith('GET'))
      .map(([, s]) => s),
  )
  const write = summary(
    Object.entries(stats)
      .filter(([k]) => !k.startsWith('GET'))
      .map(([, s]) => s),
  )
  const total = summary(Object.values(stats))
  const elapsedMs = Math.round(performance.now() - start)
  const unexpectedPercent = (100 * total.failed) / total.requests
  const pass = read.p95 < 500 && write.p95 < 1000 && unexpectedPercent < 0.5
  report('load', {
    image: docker('inspect', '--format', '{{.Image}}', 'icode-perf-api-1'),
    started,
    elapsedMs,
    concurrency,
    thinkTimeMs: [4000, 6000],
    fixture: job.quantity,
    read,
    write,
    total,
    unexpectedPercent,
    errors,
    pass,
    endpoints: Object.fromEntries(Object.entries(stats).map(([k, s]) => [k, summary([s])])),
  })
  assert.ok(pass)
}
if (process.argv[2] === 'load') await loadTest()
