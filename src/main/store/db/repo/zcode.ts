import type { ZcodeTodo, ZcodeTaskLog, ZcodeTaskQuery } from '../../../../shared/types'
import type { Db, SqlValue } from '../driver'

export interface ZcodeEventRow {
  ts: number
  day: string
  sessionId: string
  event: string
  state: string
  source: string | null
  tool: string | null
  detail: string | null
  prompt: string | null
  cwd: string | null
  todos: ZcodeTodo[]
  tokenId: string | null
  tokenRemark: string | null
}

/** 单条活动事件落库；失败由调用方决定是否吞掉 */
export function recordZcodeEvent(db: Db, row: ZcodeEventRow): void {
  db.run(
    `insert into zcode_activity (ts, day, session_id, event, state, source, tool, detail, prompt, cwd, todos, token_id, token_remark)
     values (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    row.ts,
    row.day,
    row.sessionId,
    row.event,
    row.state,
    row.source,
    row.tool,
    row.detail,
    row.prompt,
    row.cwd,
    JSON.stringify(row.todos),
    row.tokenId,
    row.tokenRemark
  )
}

interface TaskRow {
  id: number
  ts: number
  token_remark: string | null
  session_id: string
  cwd: string | null
  event: string
  state: string
  tool: string | null
  detail: string | null
  todos: string | null
}

/** 任务历史：时间窗必填，来源与关键字可选，倒序分页 */
export function queryZcodeTasks(db: Db, q: ZcodeTaskQuery): { rows: ZcodeTaskLog[]; total: number } {
  const where = ['ts >= ?', 'ts <= ?']
  const args: SqlValue[] = [q.from, q.to]
  if (q.tokenRemark) {
    where.push('token_remark = ?')
    args.push(q.tokenRemark)
  }
  if (q.keyword && q.keyword.trim()) {
    const like = `%${q.keyword.trim()}%`
    where.push('(session_id like ? or cwd like ? or detail like ? or prompt like ? or todos like ?)')
    args.push(like, like, like, like, like)
  }
  const clause = where.join(' and ')
  const total = db.get<{ n: number }>(`select count(*) as n from zcode_activity where ${clause}`, ...args)?.n ?? 0
  const rows = db.all<TaskRow>(
    `select id, ts, token_remark, session_id, cwd, event, state, tool, detail, todos
     from zcode_activity where ${clause} order by ts desc limit ? offset ?`,
    ...args,
    q.pageSize,
    (q.page - 1) * q.pageSize
  )
  return {
    total,
    rows: rows.map((r) => ({
      id: r.id,
      ts: r.ts,
      tokenRemark: r.token_remark,
      sessionId: r.session_id,
      cwd: r.cwd,
      event: r.event,
      state: r.state,
      tool: r.tool,
      detail: r.detail,
      todos: parseTodos(r.todos)
    }))
  }
}

/** 历史里出现过的来源软件，给过滤下拉用 */
export function zcodeTokenRemarks(db: Db): string[] {
  const rows = db.all<{ token_remark: string }>(
    `select distinct token_remark from zcode_activity
     where token_remark is not null and token_remark <> '' order by token_remark`
  )
  return rows.map((r) => r.token_remark)
}

/** 备注即来源标签，改名后回写历史 */
export function renameZcodeTokenRemark(db: Db, tokenId: string, to: string): void {
  db.run('update zcode_activity set token_remark = ? where token_id = ?', to, tokenId)
}

function parseTodos(raw: string | null): ZcodeTodo[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const out: ZcodeTodo[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const r = item as Record<string, unknown>
      if (typeof r.text !== 'string') continue
      const status = r.status === 'now' || r.status === 'done' ? r.status : 'todo'
      out.push({ text: r.text, status })
    }
    return out
  } catch {
    return []
  }
}
