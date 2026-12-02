import { useCallback, useEffect, useRef, useState } from 'react'
import { useApp } from '../state/AppState'
import type { LogPage, ZcodeTaskLog, ZcodeTaskQuery } from '../../shared/types'
import { fmtClock, dayKey } from '../../shared/date'
import { actionText } from '../../shared/action'
import { useColumnWidths } from '../columns'
import { useStoredState } from '../lib/useStoredState'

const PAGE_SIZE = 100

type Preset = '1h' | '24h' | '7d' | 'custom'

function localInput(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000)
  return d.toISOString().slice(0, 16)
}

function rangeOf(preset: Preset, from: string, to: string): { from: number; to: number } | null {
  const now = Date.now()
  if (preset === '1h') return { from: now - 3_600_000, to: now }
  if (preset === '24h') return { from: now - 86_400_000, to: now }
  if (preset === '7d') return { from: now - 7 * 86_400_000, to: now }
  const a = Date.parse(from)
  const b = Date.parse(to)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  return { from: Math.min(a, b), to: Math.max(a, b) }
}

const EVENT_LABEL: Record<string, string> = {
  SessionStart: '会话开始',
  UserPromptSubmit: '提交提示',
  PreToolUse: '工具调用',
  PostToolUseFailure: '工具失败',
  Stop: '回合结束'
}

const STATE_LABEL: Record<string, string> = {
  start: '开始',
  run: '进行中',
  err: '出错',
  done: '结束'
}

/** 会话列：目录尾段为主，没有目录时退回会话号前 8 位 */
function sessionLabel(row: ZcodeTaskLog): string {
  const dir = row.cwd ? row.cwd.replace(/\\/g, '/').split('/').filter(Boolean).pop() : null
  return dir ?? row.sessionId.slice(0, 8)
}

/** 任务列：清单摘要 + 当次工具动作；工具调用行没有清单时只显示动作 */
function taskParts(row: ZcodeTaskLog): { base: string | null; action: string | null } {
  const done = row.todos.filter((t) => t.status === 'done').length
  const now = row.todos.find((t) => t.status === 'now')
  const base = row.todos.length === 0 ? null : `${done}/${row.todos.length}${now ? ` · ${now.text}` : ''}`
  const action = row.event === 'PreToolUse' ? actionText(row.tool, row.detail) : null
  return { base, action }
}

export function TaskLogs(): JSX.Element {
  const { notify } = useApp()
  const [preset, setPreset] = useStoredState<Preset>('tasks-preset', '24h')
  const [customFrom, setCustomFrom] = useStoredState('tasks-from', localInput(Date.now() - 86_400_000))
  const [customTo, setCustomTo] = useStoredState('tasks-to', localInput(Date.now()))
  const [applied, setApplied] = useState(0)
  const [source, setSource] = useStoredState('tasks-source', 'all')
  const [sources, setSources] = useState<string[]>([])
  const [keywordInput, setKeywordInput] = useState('')
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<LogPage<ZcodeTaskLog> | null>(null)
  const [loading, setLoading] = useState(false)
  const seq = useRef(0)
  const cols = useColumnWidths('tasks-log', [150, 130, 150, 110, 90, 320])

  const resetPage = useCallback(() => setPage(1), [])

  useEffect(() => {
    void window.api.logTaskRemarks().then((res) => {
      if (res.ok && res.data) setSources(res.data)
    })
  }, [applied])

  useEffect(() => {
    void resetPage()
  }, [preset, customFrom, customTo, applied, source, keyword, resetPage])

  useEffect(() => {
    const range = rangeOf(preset, customFrom, customTo)
    if (!range) return
    const mine = ++seq.current
    setLoading(true)
    void (async () => {
      const query: ZcodeTaskQuery = {
        from: range.from,
        to: range.to,
        tokenRemark: source === 'all' ? undefined : source,
        keyword: keyword.trim() || undefined,
        page,
        pageSize: PAGE_SIZE
      }
      const res = await window.api.logTasks(query)
      if (mine !== seq.current) return
      setLoading(false)
      if (!res.ok) {
        notify(res.error ?? '读取失败')
        setResult({ rows: [], total: 0 })
        return
      }
      setResult(res.data ?? { rows: [], total: 0 })
    })()
    const timer = setInterval(() => setApplied((n) => n + 1), 10_000)
    return () => clearInterval(timer)
  }, [preset, customFrom, customTo, applied, source, keyword, page, notify])

  const total = result?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <>
      <div className="row log-filters">
        <label className="field w-sm">
          <select
            value={preset}
            onChange={(e) => {
              setPreset(e.target.value as Preset)
              setPage(1)
            }}
          >
            <option value="1h">最近 1 小时</option>
            <option value="24h">最近 24 小时</option>
            <option value="7d">最近 7 天</option>
            <option value="custom">自定义</option>
          </select>
        </label>
        {preset === 'custom' ? (
          <>
            <label className="field">
              <span>从</span>
              <input type="datetime-local" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
            </label>
            <label className="field">
              <span>到</span>
              <input type="datetime-local" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
            </label>
          </>
        ) : null}
        <label className="field w-sm">
          <select
            value={source}
            onChange={(e) => {
              setSource(e.target.value)
              setPage(1)
            }}
          >
            <option value="all">全部</option>
            {sources.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="field grow">
          <div className="row nowrap">
            <input
              type="text"
              className="grow"
              placeholder="会话、目录、任务"
              value={keywordInput}
              onChange={(e) => setKeywordInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                setKeyword(keywordInput)
                setApplied((n) => n + 1)
              }}
            />
            <button
              className="btn"
              onClick={() => {
                setKeyword(keywordInput)
                setApplied((n) => n + 1)
              }}
            >
              查询
            </button>
          </div>
        </label>
      </div>

      {loading && !result ? <div className="empty">读取中…</div> : null}
      {result && result.rows.length === 0 ? <div className="empty">没有符合条件的任务记录</div> : null}

      {result && result.rows.length > 0 ? (
        <table className={`tbl tbl-flush tbl-log tbl-task${cols.fixed ? ' col-fixed' : ''}`} {...cols.tableProps}>
          {cols.colgroup}
          <thead>
            <tr>
              <th>时间{cols.resizer(0)}</th>
              <th>来源软件{cols.resizer(1)}</th>
              <th>会话{cols.resizer(2)}</th>
              <th>事件{cols.resizer(3)}</th>
              <th>状态{cols.resizer(4)}</th>
              <th>任务</th>
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row) => {
              const task = taskParts(row)
              const title = [task.base, task.action].filter(Boolean).join(' · ')
              return (
                <tr key={row.id}>
                  <td className="mono">
                    {dayKey(row.ts).slice(5)} {fmtClock(row.ts)}
                  </td>
                  <td>{row.tokenRemark ?? '（凭证已删）'}</td>
                  <td title={row.cwd ?? row.sessionId}>{sessionLabel(row)}</td>
                  <td>{EVENT_LABEL[row.event] ?? row.event}</td>
                  <td>
                    <span className={`pill ${row.state === 'err' ? 'bad' : row.state === 'done' ? 'ok' : ''}`}>
                      {STATE_LABEL[row.state] ?? row.state}
                    </span>
                  </td>
                  <td className="task-cell selectable" title={title || '—'}>
                    {task.base ? <span>{task.base}</span> : null}
                    {task.action ? (
                      <span className="task-action">
                        {task.base ? ' · ' : ''}
                        {task.action}
                      </span>
                    ) : null}
                    {!task.base && !task.action ? '—' : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : null}

      {cols.menu}

      <div className="row log-pager">
        <span className="muted">
          共 {total} 条 · 第 {page} / {pages} 页
        </span>
        <div className="row nowrap">
          <button className="btn sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>
            上一页
          </button>
          <button
            className="btn sm"
            disabled={page >= pages || loading}
            onClick={() => setPage((p) => Math.min(pages, p + 1))}
          >
            下一页
          </button>
        </div>
      </div>
    </>
  )
}
