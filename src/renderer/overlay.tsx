import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import type { LiveSnapshot, ZcodeTodo } from '../shared/types'
import { OVERLAY_EFFECT_PAD } from '../shared/overlay'
import { LIMITS } from '../shared/limits'
import { fmtMoney } from '../shared/format'
import { actionText as actionTextOf } from '../shared/action'
import './styles.css'

/** 环几何：外径 24、内嵌居中于左帽圆心（16px），点 8px */
const RING_R = 10.25
const RING_W = 3.5
const RING_BOX = RING_R * 2 + RING_W

/** 一段文字：放不下就头尾相接循环，放得下就静止居中 */
function Marquee(props: { text: string; className: string }): JSX.Element {
  const box = useRef<HTMLSpanElement>(null)
  const track = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const el = box.current
    const line = track.current
    if (!el || !line) return
    const fit = (): void => {
      const over = line.scrollWidth - el.clientWidth
      el.classList.toggle('on', over > 2)
      if (over > 2) el.style.setProperty('--dur', `${(line.scrollWidth / 2 / 32).toFixed(1)}s`)
    }
    // 窗口宽度或内容变化后，等宽度停稳再判，避免中间态误判
    let lastW = -1
    let settle = 0
    const measure = (): void => {
      clearTimeout(settle)
      const w = el.clientWidth
      const stable = lastW >= 0 && Math.abs(w - lastW) <= 1
      lastW = w
      if (stable) {
        fit()
        return
      }
      settle = window.setTimeout(measure, 120)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    observer.observe(line)
    return () => {
      observer.disconnect()
      clearTimeout(settle)
    }
  }, [props.text])
  return (
    <span ref={box} className={`zc-scroll ${props.className}`}>
      <span ref={track} className="zc-track">
        <span className="zc-scroll-text">{props.text}</span>
        <span className="zc-scroll-text" aria-hidden="true">
          {props.text}
        </span>
      </span>
    </span>
  )
}

/** 分段环：外沿充当胶囊左端封口，进度段点亮 */
function Ring(props: { todos: ZcodeTodo[]; doneAll: boolean }): JSX.Element {
  const { todos, doneAll } = props
  const total = todos.length
  const done = todos.filter((t) => t.status === 'done').length
  const gap = Math.min(2.4, 36 / total)
  const seg = total > 0 ? 100 / total - gap : 0
  const dash = (n: number): string =>
    total === 0 ? '100 100' : n > 0 ? `${Array(n).fill(`${seg} ${gap}`).join(' ')} 0 100` : '0 100'
  const c = RING_BOX / 2

  return (
    <span className="zc-ring" data-pick="ring">
      <svg viewBox={`0 0 ${RING_BOX} ${RING_BOX}`} className={doneAll ? 'all-done' : undefined}>
        <circle
          className="zc-seg-bg"
          cx={c}
          cy={c}
          r={RING_R}
          strokeWidth={RING_W}
          pathLength={100}
          strokeDasharray={dash(total)}
        />
        {done > 0 ? (
          <circle
            className="zc-seg-done"
            cx={c}
            cy={c}
            r={RING_R}
            strokeWidth={RING_W}
            pathLength={100}
            strokeDasharray={dash(done)}
          />
        ) : null}
        {done < total ? (
          <circle
            className="zc-seg-now"
            cx={c}
            cy={c}
            r={RING_R}
            strokeWidth={RING_W}
            pathLength={100}
            strokeDasharray={`${seg} 100`}
            strokeDashoffset={-(done * (seg + gap))}
          />
        ) : null}
      </svg>
    </span>
  )
}

/** 胶囊：环 | 供应商 · 模型 | tok/s | 今日费用 | 任务 · 动作 */
function Capsule(): JSX.Element {
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null)
  const [dragging, setDragging] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => window.api.onPush(setSnapshot), [])

  const effect = snapshot?.overlay.effect ?? 'rainbow'
  const pad = OVERLAY_EFFECT_PAD[effect] ?? 6
  const speed = (snapshot?.overlay.speed ?? 100) / 100

  // 内容变了就回报尺寸，窗口跟着内容走
  useEffect(() => {
    const node = rootRef.current
    if (!node) return
    const report = (): void => {
      const rect = node.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) void window.api.overlaySetSize(rect.width + pad * 2, rect.height + pad * 2)
    }
    report()
    const observer = new ResizeObserver(report)
    observer.observe(node)
    return () => observer.disconnect()
  }, [pad])

  const onMouseDown = (event: React.MouseEvent): void => {
    if (event.button !== 0) return
    setDragging(true)
    void window.api.overlayDragStart()
  }

  useEffect(() => {
    const up = (): void => {
      setDragging(false)
      void window.api.overlayDragEnd()
    }
    window.addEventListener('mouseup', up)
    return () => window.removeEventListener('mouseup', up)
  }, [])

  const theme = snapshot?.overlay.theme ?? 'dark'
  const locked = snapshot?.overlay.locked === true
  const showProvider = snapshot?.overlay.showProvider !== false
  const showModel = snapshot?.overlay.showModel !== false
  const showCost = snapshot?.overlay.showCost !== false
  const showZcode = snapshot?.overlay.showZcode !== false

  const watched = snapshot?.overlayModelId
    ? snapshot.models.find((m) => m.modelId === snapshot.overlayModelId)
    : undefined
  const isGlobal = snapshot?.overlay.global === true && (snapshot?.models.length ?? 0) > 0
  const models = snapshot?.models ?? []
  const model = isGlobal ? undefined : watched
  const busy = isGlobal ? models.some((m) => m.active) : watched?.active === true || watched?.probing === true

  const [running, setRunning] = useState(false)
  useEffect(() => {
    if (busy) {
      setRunning(true)
      return
    }
    const timer = setTimeout(() => setRunning(false), 320)
    return () => clearTimeout(timer)
  }, [busy])

  const withinLast = (m: { lastTps: number | null; lastTpsAt: number | null }): boolean =>
    m.lastTps !== null && m.lastTpsAt !== null && Date.now() - m.lastTpsAt < 5 * 60_000
  const singleRealtime =
    watched !== undefined && (watched.inflight > 0 || watched.probing) && watched.realtimeTps !== null
  const globalRealtime = models.some((m) => (m.inflight > 0 || m.probing) && m.realtimeTps !== null)
    ? models.reduce((a, m) => a + (m.inflight > 0 || m.probing ? (m.realtimeTps ?? 0) : 0), 0)
    : null
  const rateNow = isGlobal ? globalRealtime : singleRealtime ? (watched?.realtimeTps ?? 0) : null
  const rateLast = isGlobal
    ? rateNow === null && models.some(withinLast)
      ? models.reduce((a, m) => a + (withinLast(m) ? (m.lastTps ?? 0) : 0), 0)
      : null
    : rateNow === null && watched !== undefined && withinLast(watched)
      ? (watched.lastTps ?? 0)
      : null

  const dotClass = isGlobal
    ? models.some((m) => m.lastProbeAt !== null && m.lastProbeOk === false)
      ? 'off'
      : models.every((m) => m.lastProbeAt !== null && m.lastProbeOk)
        ? 'on'
        : 'idle'
    : watched
      ? watched.lastProbeAt !== null
        ? watched.lastProbeOk
          ? 'on'
          : 'off'
        : 'idle'
      : 'idle'
  const dotTitle = isGlobal
    ? '全部启用模型的最近一次探活'
    : watched
      ? watched.lastProbeAt !== null
        ? `上次探针：${new Date(watched.lastProbeAt).toLocaleTimeString()} · ${watched.lastProbeOk ? '成功' : '失败'}`
        : '尚未探测'
      : '未选择模型'

  const providerName = isGlobal ? '全局' : (model?.providerName ?? '')
  const aliasName = isGlobal ? 'Σ' : (model?.alias ?? '')
  const cost = isGlobal ? models.reduce((a, m) => a + m.today.cost, 0) : (model?.today.cost ?? 0)
  const currency = isGlobal ? (models[0]?.currency ?? 'CNY') : (model?.currency ?? 'CNY')
  const hasTarget = isGlobal || model !== undefined
  const fmtRate = (v: number): string => (v < 0.5 ? '<1' : String(Math.round(v)))

  // ZCode 任务；关掉显示时按没有任务处理
  const sessions = snapshot?.zcode?.sessions ?? []
  const activeSession = snapshot?.zcode?.active?.sessionId ?? null
  const todos: ZcodeTodo[] = showZcode ? (snapshot?.zcode?.active?.todos ?? []) : []
  const todoDone = todos.filter((t) => t.status === 'done').length
  const doneAll = todos.length > 0 && todoDone === todos.length
  const currentTodo = todos.find((t) => t.status === 'now') ?? todos[todos.length - 1]
  const taskText = doneAll ? '全部完成' : (currentTodo?.text ?? '')
  // 最近一次工具动作，10 秒过期
  const action = showZcode ? (snapshot?.zcode?.active?.action ?? null) : null
  const actionText = action ? actionTextOf(action.tool, action.detail) : null
  const activeIndex = sessions.findIndex((s) => s.sessionId === activeSession)
  const sessionNo = activeIndex >= 0 ? activeIndex + 1 : 0
  const taskMaxWidth = snapshot?.overlay?.taskMaxWidth ?? LIMITS.overlayTaskMaxWidth.fallback

  const stepSession = (dir: -1 | 1): void => {
    const next = sessions[activeIndex + dir]
    if (!next) return
    void window.api.updateSettings({ overlayFollowSessionId: next.sessionId })
  }

  // 供应商、模型、费用全关时只留速率；速率也停了（5 分钟无流量）且无任务动作才收成圆
  const compact =
    !showProvider &&
    !showModel &&
    !showCost &&
    rateNow === null &&
    rateLast === null &&
    todos.length === 0 &&
    actionText === null

  return (
    <div
      ref={rootRef}
      className={[
        'capsule',
        'zc',
        `theme-${theme}`,
        `effect-${effect}`,
        busy && 'lit',
        running && 'running',
        locked && 'locked',
        dragging && 'dragging',
        compact && 'compact'
      ]
        .filter(Boolean)
        .join(' ')}
      style={
        {
          '--pad': `${pad}px`,
          '--spd': String(speed),
          maxWidth: `${taskMaxWidth}px`
        } as CSSProperties
      }
      title={locked ? '已锁定位置' : undefined}
      onMouseDown={onMouseDown}
      onDoubleClick={() => void window.api.overlayOpenMain()}
      onContextMenu={(event) => {
        event.preventDefault()
        void window.api.overlayMenu()
      }}
      onMouseEnter={() => void window.api.overlayHover(true)}
      onMouseLeave={() => void window.api.overlayHover(false)}
    >
      <span className="zc-left">
        <Ring todos={todos} doneAll={doneAll} />
        <span className={`capsule-dot ${dotClass}`} title={dotTitle} />
      </span>

      {hasTarget ? (
        <>
          {showProvider || showModel ? (
            <span className="capsule-name">
              {showProvider ? <span className="capsule-source">{providerName}</span> : null}
              {showProvider && showModel ? <span className="capsule-sep">·</span> : null}
              {showModel ? <b>{aliasName}</b> : null}
            </span>
          ) : null}
          {rateNow !== null ? (
            <span className="capsule-metric mono">{fmtRate(rateNow)} tok/s</span>
          ) : rateLast !== null ? (
            <span className="capsule-metric mono last">{fmtRate(rateLast)} tok/s</span>
          ) : null}
          {showCost ? <span className="capsule-cost mono">{fmtMoney(cost, currency)}</span> : null}
        </>
      ) : (
        <span className="capsule-empty">未选择模型 · 右键选择</span>
      )}

      {/* 任务优先完整显示，动作只拿剩余空间；都没有时整段不渲染 */}
      {todos.length > 0 || actionText ? <span className="zc-action-sep">·</span> : null}
      {todos.length > 0 ? <Marquee text={taskText} className="zc-task-scroll" /> : null}
      {actionText ? <Marquee text={actionText} className="zc-action-scroll" /> : null}

      {sessions.length > 1 ? (
        <span className="zc-session-nav">
          <button
            type="button"
            title="上一个会话"
            disabled={activeIndex <= 0}
            onMouseDown={(e) => {
              e.stopPropagation()
              stepSession(-1)
            }}
            data-pick="pager"
          >
            ◀
          </button>
          <span className="zc-session-idx mono">
            {sessionNo}/{sessions.length}
          </span>
          <button
            type="button"
            title="下一个会话"
            disabled={activeIndex < 0 || activeIndex >= sessions.length - 1}
            onMouseDown={(e) => {
              e.stopPropagation()
              stepSession(1)
            }}
            data-pick="pager"
          >
            ▶
          </button>
        </span>
      ) : null}
    </div>
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(<Capsule />)
