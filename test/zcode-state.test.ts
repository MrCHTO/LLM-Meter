import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const cfgState = { follow: null as string | null }

vi.mock('../src/main/store/config', () => ({
  get: () => ({ settings: { overlay: { followSessionId: cfgState.follow } } })
}))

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
    const snap = zcode.snapshot().active
    expect(snap?.state).toBe('start')
    expect(snap?.todos).toEqual([])
    expect(snap?.sessionId).toBe(S)
  })

  it('PreToolUse 记录动作且 10 秒后过期', () => {
    zcode.apply({ event: 'SessionStart', sessionId: S })
    zcode.apply({ event: 'PreToolUse', sessionId: S, tool: 'Edit', detail: 'a.ts' })
    expect(zcode.snapshot().active?.action).toMatchObject({ tool: 'Edit', detail: 'a.ts' })
    vi.advanceTimersByTime(10_001)
    expect(zcode.snapshot().active?.action).toBeNull()
  })

  it('新的 SessionStart 清掉上一个动作', () => {
    zcode.apply({ event: 'PreToolUse', sessionId: S, tool: 'Edit', detail: 'a.ts' })
    zcode.apply({ event: 'SessionStart', sessionId: S })
    expect(zcode.snapshot().active?.action).toBeNull()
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
    const snap = zcode.snapshot().active
    expect(snap?.todos.map((t) => t.status)).toEqual(['done', 'now', 'todo', 'todo'])
    expect(snap?.todos[3]?.text.length).toBeLessThanOrEqual(201)
    expect(snap?.todos[3]?.text.endsWith('…')).toBe(true)
  })

  it('非 TodoWrite 更新 detail，失败转 err，动作后回到 run', () => {
    zcode.apply({ event: 'SessionStart', sessionId: S })
    zcode.apply({ event: 'PreToolUse', sessionId: S, tool: 'Bash', detail: 'npm test' })
    expect(zcode.snapshot().active?.detail).toBe('npm test')
    zcode.apply({ event: 'PostToolUseFailure', sessionId: S, tool: 'Bash' })
    expect(zcode.snapshot().active?.state).toBe('err')
    zcode.apply({ event: 'PreToolUse', sessionId: S, tool: 'Bash', detail: 'npm test -- -t x' })
    expect(zcode.snapshot().active?.state).toBe('run')
  })

  it('Stop 保留 30 秒结束态再清空', () => {
    zcode.apply({ event: 'SessionStart', sessionId: S })
    zcode.apply({ event: 'Stop', sessionId: S })
    expect(zcode.snapshot().active?.state).toBe('done')
    vi.advanceTimersByTime(29_000)
    expect(zcode.snapshot().active).not.toBeNull()
    vi.advanceTimersByTime(1_500)
    expect(zcode.snapshot().active).toBeNull()
  })

  it('10 分钟无事件判空闲', () => {
    zcode.apply({ event: 'SessionStart', sessionId: S })
    vi.advanceTimersByTime(10 * 60_000 + 1)
    expect(zcode.snapshot().active).toBeNull()
  })

  it('新会话自带空清单，旧会话的槽保留', () => {
    zcode.apply({ event: 'PreToolUse', sessionId: S, tool: 'TodoWrite', todos: [{ content: 'a', status: 'pending' }] })
    zcode.apply({ event: 'SessionStart', sessionId: 'other', source: 'startup' })
    expect(zcode.snapshot().active?.todos).toEqual([])
    expect(
      zcode
        .snapshot()
        .sessions.map((x) => x.sessionId)
        .sort()
    ).toEqual([S, 'other'].sort())
  })

  it('两个会话的清单互不覆盖', () => {
    zcode.apply({
      event: 'PreToolUse',
      sessionId: 'a',
      tool: 'TodoWrite',
      todos: [{ content: 'A 项', status: 'in_progress' }]
    })
    zcode.apply({
      event: 'PreToolUse',
      sessionId: 'b',
      tool: 'TodoWrite',
      todos: [{ content: 'B 项', status: 'in_progress' }]
    })
    // 最近事件是 b，active 跟 b；a 的清单不被清掉
    expect(zcode.snapshot().active?.todos[0]?.text).toBe('B 项')
    zcode.apply({ event: 'PreToolUse', sessionId: 'a', tool: 'Bash', detail: 'ls' })
    expect(zcode.snapshot().active?.todos[0]?.text).toBe('A 项')
  })

  it('超过五个会话淘汰最久没动静的', () => {
    for (let i = 1; i <= 6; i++) {
      vi.advanceTimersByTime(1000)
      zcode.apply({ event: 'PreToolUse', sessionId: `s${i}`, tool: 'Bash', detail: 'x' })
    }
    const ids = zcode.snapshot().sessions.map((x) => x.sessionId)
    expect(ids).toHaveLength(5)
    expect(ids).not.toContain('s1')
  })

  it('跟随的会话失效后回落最近事件', () => {
    zcode.apply({ event: 'PreToolUse', sessionId: 'a', tool: 'Bash' })
    vi.advanceTimersByTime(1000)
    zcode.apply({ event: 'PreToolUse', sessionId: 'b', tool: 'Bash' })
    cfgState.follow = 'a'
    expect(zcode.snapshot().active?.sessionId).toBe('a')
    cfgState.follow = 'gone'
    expect(zcode.snapshot().active?.sessionId).toBe('b')
    cfgState.follow = null
  })

  it('Stop 只清自己那一槽', () => {
    zcode.apply({ event: 'PreToolUse', sessionId: 'a', tool: 'Bash' })
    zcode.apply({ event: 'PreToolUse', sessionId: 'b', tool: 'Bash' })
    zcode.apply({ event: 'Stop', sessionId: 'a' })
    vi.advanceTimersByTime(31_000)
    expect(zcode.snapshot().sessions.map((x) => x.sessionId)).toEqual(['b'])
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
