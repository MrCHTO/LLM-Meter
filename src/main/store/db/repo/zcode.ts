import type { ZcodeTodo } from '../../../../shared/types'
import type { Db } from '../driver'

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
  todos: ZcodeTodo[]
}

/** 单条活动事件落库；失败由调用方决定是否吞掉 */
export function recordZcodeEvent(db: Db, row: ZcodeEventRow): void {
  db.run(
    `insert into zcode_activity (ts, day, session_id, event, state, source, tool, detail, prompt, todos)
     values (?,?,?,?,?,?,?,?,?,?)`,
    row.ts,
    row.day,
    row.sessionId,
    row.event,
    row.state,
    row.source,
    row.tool,
    row.detail,
    row.prompt,
    JSON.stringify(row.todos)
  )
}

/** 时间范围内的活动，倒序；日志页备用 */
export function queryZcodeActivity(db: Db, from: number, to: number, limit: number): ZcodeEventRow[] {
  const rows = db.all<{
    ts: number
    day: string
    session_id: string
    event: string
    state: string
    source: string | null
    tool: string | null
    detail: string | null
    prompt: string | null
    todos: string | null
  }>(
    `select ts, day, session_id, event, state, source, tool, detail, prompt, todos
     from zcode_activity where ts >= ? and ts <= ? order by ts desc limit ?`,
    from,
    to,
    limit
  )
  return rows.map((r) => ({
    ts: r.ts,
    day: r.day,
    sessionId: r.session_id,
    event: r.event,
    state: r.state,
    source: r.source,
    tool: r.tool,
    detail: r.detail,
    prompt: r.prompt,
    todos: parseTodos(r.todos)
  }))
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
