import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = mkdtempSync(join(tmpdir(), 'llm-zcode-'))
const DATA = join(ROOT, 'data')
const PORT = 19800 + Math.floor(Math.random() * 150)
const PROXY_TOKEN = 'feedfacefeedfacefeedfacefeedface'
const ZC_TOKEN = 'zc-00112233445566778899aabbccddeeff'
const ZC_TOKEN_2 = 'zc-ffeeddccbbaa99887766554433221100'

vi.mock('electron', () => ({ app: { getPath: () => ROOT, isPackaged: false } }))

let proxy: typeof import('../src/main/proxy/server')
let db: typeof import('../src/main/store/db')
let zcode: typeof import('../src/main/store/zcode')

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function post(body: unknown, token = ZC_TOKEN): Promise<Response> {
  return fetch(`http://127.0.0.1:${PORT}/api/zcode/activity`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { 'x-zcode-token': token } : {}) },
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
      settings: {
        port: PORT,
        localToken: PROXY_TOKEN,
        tokens: [{ id: 't1', remark: '默认', token: PROXY_TOKEN, createdAt: 1 }],
        zcodeTokens: [
          { id: 'z1', remark: 'ZCode', token: ZC_TOKEN, createdAt: 1 },
          { id: 'z2', remark: 'Claude Code', token: ZC_TOKEN_2, createdAt: 2 }
        ]
      }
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

  it('代理 token 不再能写活动', async () => {
    const res = await post({ event: 'SessionStart' }, PROXY_TOKEN)
    expect(res.status).toBe(401)
  })

  it('GET 405', async () => {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/zcode/activity`, {
      headers: { 'x-zcode-token': ZC_TOKEN }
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

  it('正常 204，状态进内存且带来源落库', async () => {
    const res = await post({
      event: 'PreToolUse',
      sessionId: 'api-sess',
      cwd: 'C:\\work\\LLM Meter',
      tool: 'TodoWrite',
      todos: [{ content: '第一项', status: 'in_progress' }]
    })
    expect(res.status).toBe(204)
    expect(zcode.snapshot().active?.todos[0]?.text).toBe('第一项')

    const row = db
      .get()
      .get<{ session_id: string; token_remark: string; cwd: string }>(
        'select session_id, token_remark, cwd from zcode_activity order by ts desc limit 1'
      )
    expect(row?.session_id).toBe('api-sess')
    expect(row?.token_remark).toBe('ZCode')
    expect(row?.cwd).toBe('C:\\work\\LLM Meter')
    expect(zcode.snapshot().sessions[0]?.label).toBe('LLM Meter')
  })

  it('第二种凭证归到自己的备注', async () => {
    const res = await post({ event: 'PreToolUse', session_id: 'snake', tool_name: 'Bash', detail: 'echo 1' }, ZC_TOKEN_2)
    expect(res.status).toBe(204)
    const row = db
      .get()
      .get<{ token_remark: string }>('select token_remark from zcode_activity order by ts desc limit 1')
    expect(row?.token_remark).toBe('Claude Code')
  })

  it('超过每秒上限返回 429', async () => {
    let limited = false
    for (let i = 0; i < 30; i++) {
      const res = await post({ event: 'PreToolUse', sessionId: 'burst', tool: 'Bash' })
      if (res.status === 429) {
        limited = true
        break
      }
    }
    expect(limited).toBe(true)
  })

  it('活动体超过 64KB 返回 413', async () => {
    await sleep(1100) // 避开上一条用例打满的每秒额度
    const big = { event: 'UserPromptSubmit', sessionId: 'big', prompt: 'x'.repeat(70 * 1024) }
    const res = await post(big)
    expect(res.status).toBe(413)
  })

  it('按备注查历史与去重来源', async () => {
    const repo = await import('../src/main/store/db/repo')
    const page = repo.queryZcodeTasks(db.get(), {
      from: 0,
      to: Date.now() + 1000,
      tokenRemark: 'Claude Code',
      page: 1,
      pageSize: 10
    })
    expect(page.total).toBe(1)
    expect(page.rows[0]?.sessionId).toBe('snake')
    expect(repo.zcodeTokenRemarks(db.get())).toEqual(['Claude Code', 'ZCode'])
  })
})
