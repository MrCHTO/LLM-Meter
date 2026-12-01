import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as zcode from '../src/main/store/zcode'

const S = 'sess-1'

beforeEach(() => {
  zcode.reset()
  vi.useFakeTimers()
})

afterEach(() => {
  zcode.reset()
  vi.useRealTimers()
})

describe('ZCode 活动状态机', () => {
  it('SessionStart 起步为空清单', () => {
    zcode.apply({ event: 'SessionStart', sessionId: S, source: 'startup' })
    const snap = zcode.snapshot()
    expect(snap?.state).toBe('start')
    expect(snap?.todos).toEqual([])
    expect(snap?.sessionId).toBe(S)
  })

  it('TodoWrite 映射三种状态并截断长文本', () => {
    zcode.apply({ event: 'SessionStart', sessionId: S })
    zcode.apply({
      event: 'PreToolUse',
      sessionId: S,
      tool: 'TodoWrite',
      todos: [
        { content: 'a', status: 'completed' },
        { content: 'b', status: 'in_progress' },
        { content: 'c', status: 'pending' },
        { content: 'x'.repeat(500), status: 'pending' }
      ]
    })
    const snap = zcode.snapshot()
    expect(snap?.todos.map((t) => t.status)).toEqual(['done', 'now', 'todo', 'todo'])
    expect(snap?.todos[3]?.text.length).toBeLessThanOrEqual(201)
    expect(snap?.todos[3]?.text.endsWith('…')).toBe(true)
  })

  it('非 TodoWrite 更新 detail，失败转 err，动作后回到 run', () => {
    zcode.apply({ event: 'SessionStart', sessionId: S })
    zcode.apply({ event: 'PreToolUse', sessionId: S, tool: 'Bash', detail: 'npm test' })
    expect(zcode.snapshot()?.detail).toBe('npm test')
    zcode.apply({ event: 'PostToolUseFailure', sessionId: S, tool: 'Bash' })
    expect(zcode.snapshot()?.state).toBe('err')
    zcode.apply({ event: 'PreToolUse', sessionId: S, tool: 'Bash', detail: 'npm test -- -t x' })
    expect(zcode.snapshot()?.state).toBe('run')
  })

  it('Stop 保留 30 秒结束态再清空', () => {
    zcode.apply({ event: 'SessionStart', sessionId: S })
    zcode.apply({ event: 'Stop', sessionId: S })
    expect(zcode.snapshot()?.state).toBe('done')
    vi.advanceTimersByTime(29_000)
    expect(zcode.snapshot()).not.toBeNull()
    vi.advanceTimersByTime(1_500)
    expect(zcode.snapshot()).toBeNull()
  })

  it('10 分钟无事件判空闲', () => {
    zcode.apply({ event: 'SessionStart', sessionId: S })
    vi.advanceTimersByTime(10 * 60_000 + 1)
    expect(zcode.snapshot()).toBeNull()
  })

  it('会话换了清空旧任务', () => {
    zcode.apply({ event: 'PreToolUse', sessionId: S, tool: 'TodoWrite', todos: [{ content: 'a', status: 'pending' }] })
    zcode.apply({ event: 'SessionStart', sessionId: 'other', source: 'startup' })
    expect(zcode.snapshot()?.todos).toEqual([])
  })

  it('未知事件返回 null 且不改状态', () => {
    expect(zcode.apply({ event: 'Notification' as zcode.ZcodeEventKind })).toBeNull()
  })

  it('onChange 在事件到来时触发', () => {
    const fn = vi.fn()
    const off = zcode.onChange(fn)
    zcode.apply({ event: 'SessionStart', sessionId: S })
    expect(fn).toHaveBeenCalledTimes(1)
    off()
    zcode.apply({ event: 'Stop', sessionId: S })
    expect(fn).toHaveBeenCalledTimes(1)
  })
})
