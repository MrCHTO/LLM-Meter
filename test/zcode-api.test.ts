import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = mkdtempSync(join(tmpdir(), 'llm-zcode-'))
const DATA = join(ROOT, 'data')
const PORT = 19600 + Math.floor(Math.random() * 200)
const TOKEN = 'feedfacefeedfacefeedfacefeedface'

vi.mock('electron', () => ({ app: { getPath: () => ROOT, isPackaged: false } }))

let proxy: typeof import('../src/main/proxy/server')
let db: typeof import('../src/main/store/db')
let zcode: typeof import('../src/main/store/zcode')

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function post(body: unknown, token = TOKEN): Promise<Response> {
  return fetch(`http://127.0.0.1:${PORT}/api/zcode/activity`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  })
}

beforeAll(async () => {
  mkdirSync(DATA, { recursive: true })
  writeFileSync(
    join(DATA, 'config.json'),
    JSON.stringify({
      version: 1,
      providers: [],
      models: [],
      settings: { port: PORT, localToken: TOKEN, tokens: [{ id: 't1', remark: '默认', token: TOKEN, createdAt: 1 }] }
    }),
    'utf8'
  )
  const cfg = await import('../src/main/store/config')
  cfg.get()
  db = await import('../src/main/store/db')
  db.init()
  zcode = await import('../src/main/store/zcode')
  proxy = await import('../src/main/proxy/server')
  await proxy.start(PORT)
})

afterAll(async () => {
  await proxy.stop()
  zcode.reset()
  db.close()
  for (let i = 0; i < 5; i++) {
    try {
      rmSync(ROOT, { recursive: true, force: true })
      break
    } catch {
      await sleep(200)
    }
  }
})

describe('ZCode 活动接口', () => {
  it('缺 token 401', async () => {
    const res = await post({ event: 'SessionStart' }, '')
    expect(res.status).toBe(401)
  })

  it('GET 405', async () => {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/zcode/activity`, {
      headers: { authorization: `Bearer ${TOKEN}` }
    })
    expect(res.status).toBe(405)
  })

  it('坏 JSON 400', async () => {
    const res = await post('{oops')
    expect(res.status).toBe(400)
  })

  it('未知事件 400', async () => {
    const res = await post({ event: 'Notification', sessionId: 'x' })
    expect(res.status).toBe(400)
  })

  it('正常 204，状态进内存且落库', async () => {
    const res = await post({
      event: 'PreToolUse',
      sessionId: 'api-sess',
      tool: 'TodoWrite',
      todos: [{ content: '第一项', status: 'in_progress' }]
    })
    expect(res.status).toBe(204)
    expect(zcode.snapshot()?.todos[0]?.text).toBe('第一项')

    const row = db
      .get()
      .get<{ session_id: string; event: string; todos: string }>(
        'select session_id, event, todos from zcode_activity order by ts desc limit 1'
      )
    expect(row?.session_id).toBe('api-sess')
    expect(row?.event).toBe('PreToolUse')
    expect(JSON.parse(row?.todos ?? '[]')[0].text).toBe('第一项')
  })

  it('兼容蛇形字段', async () => {
    const res = await post({ event: 'PreToolUse', session_id: 'snake', tool_name: 'Bash', detail: 'echo 1' })
    expect(res.status).toBe(204)
    expect(zcode.snapshot()?.sessionId).toBe('snake')
  })
})
