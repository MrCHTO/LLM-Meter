import { basename } from 'node:path'
import type { ZcodeActivity, ZcodeSessionBrief, ZcodeState, ZcodeTodo } from '../../shared/types'
import * as cfg from './config'

/**
 * ZCode 钩子推进来的会话活动，按会话分槽：多个 agent 并行时互不覆盖。
 * - 事件进内存，界面 500ms 快照带出被跟随会话与全部会话摘要
 * - 槽位上限 5，超出淘汰最久没动静的；10 分钟无事件判空闲
 * - Stop 后该槽保留 30 秒「结束」态再清
 * 全量事件由调用方写库，这层不碰 DB。
 */

const IDLE_MS = 10 * 60_000
const DONE_LINGER_MS = 30_000
/** 工具动作在界面上保留的时长 */
const ACTION_MS = 10_000
const MAX_SESSIONS = 5
const MAX_TODOS = 12
const MAX_TEXT = 200
const MAX_PROMPT = 60
/** 每秒允许上报次数，防脚本失控刷库 */
const RATE_PER_SEC = 20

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
  /** 会话工作目录，用作会话标识 */
  cwd?: string
  /** 仅 TodoWrite 的 PreToolUse 携带 */
  todos?: { content?: string; status?: string }[]
}

export interface ZcodeMeta {
  tokenId: string
  tokenRemark: string
}

interface Current extends ZcodeActivity {
  /** 钝化判定用 */
  at: number
  /** 最后事件序号，同毫秒时比时间更可靠 */
  seq: number
  /** 工作目录尾段，会话标识 */
  label: string | null
  /** 首条提示词摘要 */
  prompt: string | null
  /** 最近一次工具动作，带时间供过期判断 */
  action: ZcodeActivity['action']
  doneTimer: ReturnType<typeof setTimeout> | null
}

const sessions = new Map<string, Current>()
const listeners = new Set<() => void>()

let rateSeq = 0
let rateSecond = 0
let rateCount = 0

function notify(): void {
  for (const fn of listeners) fn()
}

export function onChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** 上报限流：同一秒内超过上限返回 false */
export function allowHit(now = Date.now()): boolean {
  const second = Math.floor(now / 1000)
  if (second !== rateSecond) {
    rateSecond = second
    rateCount = 0
  }
  rateCount += 1
  return rateCount <= RATE_PER_SEC
}

function clip(v: unknown, max = MAX_TEXT): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (!s) return null
  return s.length > max ? `${s.slice(0, max)}…` : s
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

/** 目录尾段当会话名；Windows 与 POSIX 分隔符都认 */
function labelOf(cwd: string | null): string | null {
  if (!cwd) return null
  const base = basename(cwd.replace(/\\/g, '/'))
  return base ? base.slice(0, 40) : null
}

function clearTimer(cur: Current): void {
  if (cur.doneTimer) clearTimeout(cur.doneTimer)
  cur.doneTimer = null
}

function drop(sessionId: string): void {
  const cur = sessions.get(sessionId)
  if (cur) clearTimer(cur)
  sessions.delete(sessionId)
}

/** 超出槽位上限时淘汰最久没动静的会话 */
function evictIfNeeded(): void {
  if (sessions.size <= MAX_SESSIONS) return
  let oldest: string | null = null
  let oldestAt = Number.POSITIVE_INFINITY
  for (const [id, cur] of sessions) {
    if (cur.at < oldestAt) {
      oldestAt = cur.at
      oldest = id
    }
  }
  if (oldest) drop(oldest)
}

function expireAll(): void {
  for (const id of [...sessions.keys()]) drop(id)
  notify()
}

/** 应用一条钩子事件；返回落库需要的规范行，事件名不认识时返回 null */
export function apply(input: ZcodeIncoming, meta?: ZcodeMeta): ZcodeEventRowLike | null {
  if (!EVENTS.has(input.event)) return null
  const now = Date.now()
  const sessionId = clip(input.sessionId) ?? 'unknown'
  const cwd = clip(input.cwd)

  let cur = sessions.get(sessionId)
  if (!cur) {
    const created: Current = {
      sessionId,
      state: 'start',
      tool: null,
      detail: null,
      action: null,
      todos: [],
      label: labelOf(cwd),
      prompt: null,
      at: now,
      seq: ++rateSeq,
      doneTimer: null
    }
    sessions.set(sessionId, created)
    evictIfNeeded()
    cur = created
  }

  clearTimer(cur)
  cur.at = now
  cur.seq = ++rateSeq
  if (cwd && !cur.label) cur.label = labelOf(cwd)

  switch (input.event) {
    case 'SessionStart':
      cur.state = 'start'
      cur.tool = null
      cur.action = null
      cur.todos = []
      if (input.source) cur.detail = clip(input.source)
      break
    case 'UserPromptSubmit': {
      cur.state = 'run'
      const p = clip(input.prompt)
      if (p) {
        cur.detail = p
        if (!cur.prompt) cur.prompt = clip(input.prompt, MAX_PROMPT)
      }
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
      if (tool) cur.action = { tool, detail: d ?? null, at: now }
      break
    }
    case 'PostToolUseFailure':
      cur.state = 'err'
      cur.tool = clip(input.tool) ?? cur.tool
      break
    case 'Stop':
      cur.state = 'done'
      cur.doneTimer = setTimeout(() => {
        const slot = sessions.get(sessionId)
        if (slot && Date.now() - slot.at >= DONE_LINGER_MS) {
          drop(sessionId)
          notify()
        }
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
    cwd,
    todos: cur.todos,
    tokenId: meta?.tokenId ?? null,
    tokenRemark: meta?.tokenRemark ?? null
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
  cwd: string | null
  todos: ZcodeTodo[]
  tokenId: string | null
  tokenRemark: string | null
}

function briefOf(cur: Current): ZcodeSessionBrief {
  return {
    sessionId: cur.sessionId,
    label: cur.label,
    prompt: cur.prompt,
    state: cur.state,
    at: cur.at
  }
}

function activeOf(cur: Current, now: number): ZcodeActivity {
  return {
    sessionId: cur.sessionId,
    state: cur.state,
    tool: cur.tool,
    detail: cur.detail,
    action: cur.action && now - cur.action.at <= ACTION_MS ? cur.action : null,
    todos: cur.todos,
    at: cur.at
  }
}

/** 当前状态：按设置里的跟随会话取 active，失效就回落最近事件；没有活会话时两者皆空 */
export function snapshot(now = Date.now()): ZcodeState {
  for (const [id, cur] of sessions) {
    if (now - cur.at > IDLE_MS) drop(id)
  }
  if (sessions.size === 0) return { active: null, sessions: [], sessionCount: 0 }

  const follow = cfg.get().settings.overlay.followSessionId
  let target = follow ? sessions.get(follow) : undefined
  if (!target) {
    let latestSeq = -1
    for (const cur of sessions.values()) {
      if (cur.seq >= latestSeq) {
        latestSeq = cur.seq
        target = cur
      }
    }
  }

  const briefs = [...sessions.values()].sort((a, b) => b.at - a.at).map(briefOf)
  return {
    active: target ? activeOf(target, now) : null,
    sessions: briefs,
    sessionCount: sessions.size
  }
}

/** 空闲扫描：跨过阈值的会话主动清，不依赖下一次快照 */
export function startSweep(): void {
  const timer = setInterval(() => {
    const now = Date.now()
    let changed = false
    for (const [id, cur] of sessions) {
      if (now - cur.at > IDLE_MS) {
        drop(id)
        changed = true
      }
    }
    if (changed) notify()
  }, 30_000)
  timer.unref?.()
}

export function reset(): void {
  expireAll()
}
