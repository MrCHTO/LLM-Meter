import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let root = ''
let conn: import('../src/main/store/db/driver').Db | null = null

vi.mock('electron', () => ({ app: { getPath: () => root } }))

async function load(): Promise<{
  driver: typeof import('../src/main/store/db/driver')
  repo: typeof import('../src/main/store/db/repo')
  schema: typeof import('../src/main/store/db/schema')
  db: import('../src/main/store/db/driver').Db
}> {
  vi.resetModules()
  const driver = await import('../src/main/store/db/driver')
  const repo = await import('../src/main/store/db/repo')
  const schema = await import('../src/main/store/db/schema')
  const opened = driver.open(join(root, 'test.db'))
  schema.ensureMeta(opened)
  schema.migrate(opened)
  conn = opened
  return { driver, repo, schema, db: opened }
}

const DAY = 86_400_000

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'llm-task-'))
})

afterEach(() => {
  conn?.close()
  conn = null
  rmSync(root, { recursive: true, force: true })
})

describe('任务历史', () => {
  it('按时间窗倒序分页并给出 total', async () => {
    const { repo, db } = await load()
    const now = Date.now()
    for (let i = 0; i < 3; i++) {
      repo.recordZcodeEvent(db, {
        ts: now - i * 1000,
        day: '2026-12-01',
        sessionId: `s${i}`,
        event: 'PreToolUse',
        state: 'run',
        source: null,
        tool: 'Bash',
        detail: null,
        prompt: null,
        cwd: null,
        todos: [],
        tokenId: 'z1',
        tokenRemark: 'ZCode'
      })
    }
    const page = repo.queryZcodeTasks(db, { from: now - DAY, to: now + 1000, page: 1, pageSize: 2 })
    expect(page.total).toBe(3)
    expect(page.rows).toHaveLength(2)
    expect(page.rows[0]?.sessionId).toBe('s0')
    const second = repo.queryZcodeTasks(db, { from: now - DAY, to: now + 1000, page: 2, pageSize: 2 })
    expect(second.rows[0]?.sessionId).toBe('s2')
  })

  it('按来源与关键字过滤', async () => {
    const { repo, db } = await load()
    const now = Date.now()
    const base = {
      day: '2026-12-01',
      event: 'PreToolUse',
      state: 'run',
      source: null,
      tool: 'Bash',
      prompt: null,
      todos: [],
      tokenId: null
    }
    repo.recordZcodeEvent(db, {
      ...base,
      ts: now,
      sessionId: 'a',
      detail: 'npm test',
      cwd: 'C:/x/alpha',
      tokenRemark: 'ZCode'
    })
    repo.recordZcodeEvent(db, {
      ...base,
      ts: now,
      sessionId: 'b',
      detail: 'vitest',
      cwd: 'C:/x/beta',
      tokenRemark: 'Claude Code'
    })

    const byRemark = repo.queryZcodeTasks(db, {
      from: now - DAY,
      to: now + 1000,
      tokenRemark: 'ZCode',
      page: 1,
      pageSize: 10
    })
    expect(byRemark.rows.map((r) => r.sessionId)).toEqual(['a'])

    const byKeyword = repo.queryZcodeTasks(db, {
      from: now - DAY,
      to: now + 1000,
      keyword: 'beta',
      page: 1,
      pageSize: 10
    })
    expect(byKeyword.rows.map((r) => r.sessionId)).toEqual(['b'])
  })

  it('改名回写历史来源', async () => {
    const { repo, db } = await load()
    repo.recordZcodeEvent(db, {
      ts: Date.now(),
      day: '2026-12-01',
      sessionId: 'a',
      event: 'Stop',
      state: 'done',
      source: null,
      tool: null,
      detail: null,
      prompt: null,
      cwd: null,
      todos: [],
      tokenId: 'z1',
      tokenRemark: '旧名'
    })
    repo.renameZcodeTokenRemark(db, 'z1', '新名')
    expect(repo.zcodeTokenRemarks(db)).toEqual(['新名'])
  })

  it('prune 按明细保留天数删活动', async () => {
    const { repo, db } = await load()
    const now = Date.now()
    const base = {
      day: '2026-12-01',
      sessionId: 'a',
      event: 'Stop',
      state: 'done',
      source: null,
      tool: null,
      detail: null,
      prompt: null,
      cwd: null,
      todos: [],
      tokenId: null,
      tokenRemark: null
    }
    repo.recordZcodeEvent(db, { ...base, ts: now - 3 * DAY })
    repo.recordZcodeEvent(db, { ...base, ts: now })
    repo.prune(db, now, 1, 365)
    const left = repo.queryZcodeTasks(db, { from: 0, to: now + 1000, page: 1, pageSize: 10 })
    expect(left.total).toBe(1)
  })
})
