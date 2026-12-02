/** 实时快照（主进程推给界面） */

import type { ApiFormat, OverlayState } from './config'
import type { TodayTotals } from './request'

export interface ModelLive {
  modelId: string
  alias: string
  providerName: string
  /** 上游根地址，界面直接展示 */
  baseUrl: string
  /** 真正发给上游的模型名 */
  upstreamModel: string
  format: ApiFormat
  currency: string
  watch: boolean
  showRate: boolean
  buckets: number[]
  /** 每秒增量估算 token，供多模型实时曲线；估算值，不参与统计与计费 */
  deltaBuckets: number[]
  tps: number
  /** 首字后按增量估算的实时速率；首字前为 null */
  realtimeTps: number | null
  /** 今日缓存命中率，无输入 token 时为 null */
  hitRate: number | null
  today: TodayTotals
  lastError: string | null
  lastErrorAt: number | null
  lastTtftMs: number | null
  /** 最近一次成功请求的生成速率（tok/s）与时间 */
  lastTps: number | null
  lastTpsAt: number | null
  /** 今天的 TTFT 分位数（毫秒），无样本为 null */
  ttftP50: number | null
  ttftP95: number | null
  ttftP99: number | null
  /** 正在进行的请求数 */
  inflight: number
  /** 是否该显示流光：进行中，或开始后不足 1.5 秒 */
  active: boolean
  probing: boolean
  /** 自动探活开关与最近结果 */
  autoProbe: boolean
  lastProbeAt: number | null
  lastProbeOk: boolean | null
  probeFails: number
}

export interface SnapshotTotals {
  tps: number
  hitRate: number | null
  todayCost: number
  requests: number
  errors: number
  currency: string
  /** 各模型桶按秒相加，给汇总曲线用 */
  buckets: number[]
  /** 每秒请求数 */
  reqBuckets: number[]
}

/** ZCode 钩子推进来的任务项 */
export interface ZcodeTodo {
  text: string
  status: 'todo' | 'now' | 'done'
}

/** ZCode 当前活动。会话空闲或从未来过事件时为 null */
export interface ZcodeActivity {
  sessionId: string
  /** start 刚开工 / run 有动作 / err 最近一步失败 / done 本轮结束 */
  state: 'start' | 'run' | 'err' | 'done'
  tool: string | null
  detail: string | null
  /** 最近一次工具动作，10 秒后不再带出 */
  action: { tool: string; detail: string | null; at: number } | null
  /** 任务清单；空数组表示没有任务 */
  todos: ZcodeTodo[]
  /** 最近一次事件时间 */
  at: number
}

export interface ZcodeSessionBrief {
  sessionId: string
  /** 工作目录尾段，取不到为 null */
  label: string | null
  /** 首条提示词摘要 */
  prompt: string | null
  state: ZcodeActivity['state']
  at: number
}

export interface ZcodeState {
  /** 被跟随的会话；没有活动会话时为 null */
  active: ZcodeActivity | null
  /** 全部活动会话，按最近事件倒序 */
  sessions: ZcodeSessionBrief[]
  sessionCount: number
}

export interface LiveSnapshot {
  ts: number
  proxyRunning: boolean
  proxyError: string | null
  baseUrl: string
  models: ModelLive[]
  totals: SnapshotTotals
  /** 胶囊盯住的模型，随每次推送带下去 */
  overlayModelId: string | null
  /** 悬浮窗外观与交互状态 */
  overlay: OverlayState
  /** ZCode 活动：被跟随会话 + 全部会话摘要 */
  zcode: ZcodeState
}
