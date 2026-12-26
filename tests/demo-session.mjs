// Populate an explicitly selected demo installation, using only its existing accounts.
import { readFileSync, mkdirSync, writeFileSync, existsSync, renameSync } from 'node:fs'
import { join, resolve, relative, isAbsolute } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))

export function context() {
  const url = new URL(process.env.DEMO_ORIGIN || 'http://127.0.0.1:18191')
  const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
  if (
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    (!local && (url.protocol !== 'https:' || process.env.DEMO_CONFIRM !== url.origin))
  )
    throw Error('Set DEMO_CONFIRM to the exact HTTPS demo origin')
  const site = url.origin
  const mark = process.env.DEMO_MARK || 'D26'
  if (!/^[A-Z][A-Z0-9]{2,8}$/.test(mark)) throw Error('Invalid demo reference')
  const outside = (path) => {
    const rel = relative(root, resolve(path))
    if (!rel.startsWith('..') && !isAbsolute(rel)) throw Error('Use a private location outside of Git')
    return resolve(path)
  }
  const dir = outside(process.env.DEMO_PRIVATE || (local ? join(tmpdir(), 'icode-fixture-' + url.port) : ''))
  const passwords = new Map()
  if (!local || process.env.DEMO_ACCOUNTS) {
    const file = readFileSync(outside(process.env.DEMO_ACCOUNTS || ''), 'utf8')
    for (const line of file.split(/\r?\n/)) {
      const fields = line.trim().split(/\s+/)
      if (fields.length >= 2 && /^[a-z0-9_]{3,32}$/.test(fields.at(-2)) && fields.at(-1).length >= 16)
        passwords.set(fields.at(-2), fields.at(-1))
    }
    if (!passwords.has('owner')) throw Error('Demo account file required')
  }
  const password = (name) => {
    const value =
      passwords.get(name) || (!passwords.size && local && (process.env.DEMO_PASSWORD || 'iCode2026!'))
    if (!value) throw Error('Missing demo account ' + name)
    return value
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const path = (key) => {
    if (!/^[a-zA-Z0-9._-]+$/.test(key)) throw Error('Invalid state key')
    return join(dir, url.host.replaceAll(':', '-') + '-' + mark + '-' + key + '.json')
  }
  const save = (key, data) => {
    const file = path(key)
    writeFileSync(file + '.tmp', JSON.stringify(data), { mode: 0o600 })
    renameSync(file + '.tmp', file)
  }
  const read = (key) => (existsSync(path(key)) ? JSON.parse(readFileSync(path(key), 'utf8')) : null)
  async function login(username) {
    let cookie = '',
      csrf = ''
    async function call(path, body, expected = 200, method = body == null ? 'GET' : 'POST') {
      if (!path.startsWith('/')) throw Error('Use a relative API path')
      const headers = { Cookie: cookie, 'X-CSRF-TOKEN': csrf }
      if (body != null && !(body instanceof URLSearchParams) && !(body instanceof FormData)) {
        headers['Content-Type'] = 'application/json'
        body = JSON.stringify(body)
      }
      const r = await fetch(site + '/api' + path, {
        headers,
        method,
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(25000),
      })
      if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
      const raw = await r.text()
      let data = null
      if (raw) {
        try {
          data = JSON.parse(raw)
        } catch {
          data = raw
        }
      }
      if (!(Array.isArray(expected) ? expected : [expected]).includes(r.status))
        throw Object.assign(
          Error([username || 'visitor', method, path.split('?')[0], r.status, data?.message || ''].join(' ')),
          { status: r.status },
        )
      return data
    }
    csrf = (await call('/auth/csrf')).token
    if (username) {
      const credentials = new URLSearchParams({ username, password: password(username) })
      try {
        await call('/auth/login', credentials, 204)
      } catch (e) {
        if (e.status !== 429) throw e
        await new Promise((resolve) => setTimeout(resolve, 7500))
        await call('/auth/login', credentials, 204)
      }
      csrf = (await call('/auth/csrf')).token
    }
    return call
  }
  return { login, mark, log: console.log, site, read, save, password }
}
