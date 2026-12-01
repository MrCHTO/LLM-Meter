import type { ZcodeActivity, ZcodeTodo } from '../../shared/types'

/**
 * ZCode 钩子推进来的当前活动。只保留最近一个会话的即时状态：
 * - 事件进内存，界面 500ms 快照顺带带出，不单独建推送通道
 * - 10 分钟无事件自动判空闲，快照回到 null
 * - Stop 后保留 30 秒「结束」态再清
 * 全量事件由调用方写库，这层不碰 DB。
 */

const IDLE_MS = 10 * 60_000
const DONE_LINGER_MS = 30_000
const MAX_TODOS = 12
const MAX_TEXT = 200

export type ZcodeEventKind = 'SessionStart' | 'UserPromptSubmit' | 'PreToolUse' | 'PostToolUseFailure' | 'Stop'
const EVENTS: ReadonlySet<string> = new Set([
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUseFailure',
  'Stop'
])

export interface ZcodeIncoming {
  event: ZcodeEventKind
  sessionId?: string
  source?: string
  tool?: string
  detail?: string
  prompt?: string
  /** 仅 TodoWrite 的 PreToolUse 携带 */
  todos?: { content?: string; status?: string }[]
}

interface Current extends ZcodeActivity {
  /** 钝化判定用 */
  at: number
}

let current: Current | null = null
let doneTimer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()

function notify(): void {
  for (const fn of listeners) fn()
}

export function onChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function clip(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (!s) return null
  return s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}…` : s
}

function normStatus(v: unknown): ZcodeTodo['status'] {
  if (v === 'completed' || v === 'done') return 'done'
  if (v === 'in_progress' || v === 'now') return 'now'
  return 'todo'
}

function normTodos(raw: ZcodeIncoming['todos']): ZcodeTodo[] | null {
  if (!Array.isArray(raw)) return null
  const out: ZcodeTodo[] = []
  for (const item of raw.slice(0, MAX_TODOS)) {
    if (!item || typeof item !== 'object') continue
    const text = clip(item.content)
    if (!text) continue
    out.push({ text, status: normStatus(item.status) })
  }
  return out
}

function clearDoneTimer(): void {
  if (doneTimer) clearTimeout(doneTimer)
  doneTimer = null
}

function expire(): void {
  clearDoneTimer()
  current = null
  notify()
}

/** 应用一条钩子事件；返回落库需要的规范行，事件名不认识时返回 null */
export function apply(input: ZcodeIncoming): ZcodeEventRowLike | null {
  if (!EVENTS.has(input.event)) return null
  const now = Date.now()
  const sessionId = clip(input.sessionId) ?? 'unknown'
  clearDoneTimer()

  // 会话换人就重置，旧会话的 todo 不带到新会话
  if (!current || current.sessionId !== sessionId) {
    current = { sessionId, state: 'start', tool: null, detail: null, todos: [], at: now }
  }

  const cur = current
  cur.at = now

  switch (input.event) {
    case 'SessionStart':
      cur.state = 'start'
      cur.tool = null
      cur.todos = []
      if (input.source) cur.detail = clip(input.source)
      break
    case 'UserPromptSubmit': {
      cur.state = 'run'
      const p = clip(input.prompt)
      if (p) cur.detail = p
      break
    }
    case 'PreToolUse': {
      cur.state = 'run'
      const tool = clip(input.tool)
      if (input.tool === 'TodoWrite') {
        const todos = normTodos(input.todos)
        if (todos) cur.todos = todos
      }
      cur.tool = tool
      const d = clip(input.detail)
      if (d) cur.detail = d
      break
    }
    case 'PostToolUseFailure':
      cur.state = 'err'
      cur.tool = clip(input.tool) ?? cur.tool
      break
    case 'Stop':
      cur.state = 'done'
      doneTimer = setTimeout(() => {
        if (current && Date.now() - current.at >= DONE_LINGER_MS) expire()
      }, DONE_LINGER_MS)
      break
  }

  notify()
  return {
    ts: now,
    sessionId,
    event: input.event,
    state: cur.state,
    source: input.source ?? null,
    tool: cur.tool,
    detail: cur.detail,
    prompt: clip(input.prompt),
    todos: cur.todos
  }
}

export interface ZcodeEventRowLike {
  ts: number
  sessionId: string
  event: string
  state: string
  source: string | null
  tool: string | null
  detail: string | null
  prompt: string | null
  todos: ZcodeTodo[]
}

/** 当前活动；超过空闲阈值视为没有，顺带清掉 */
export function snapshot(): ZcodeActivity | null {
  if (!current) return null
  if (Date.now() - current.at > IDLE_MS) {
    expire()
    return null
  }
  return {
    sessionId: current.sessionId,
    state: current.state,
    tool: current.tool,
    detail: current.detail,
    todos: current.todos,
    at: current.at
  }
}

/** 空闲扫描：跨过阈值的活动主动清，不依赖下一次快照 */
export function startSweep(): void {
  const timer = setInterval(() => {
    if (current && Date.now() - current.at > IDLE_MS) expire()
  }, 30_000)
  timer.unref?.()
}

export function reset(): void {
  clearDoneTimer()
  current = null
}
