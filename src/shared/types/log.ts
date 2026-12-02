/** 日志查询 */

import type { RequestSource } from './request'
import type { ZcodeTodo } from './live'

export type AppLogLevel = 'info' | 'warn' | 'error'

/** 运行日志一行 */
export interface AppLog {
  id: string
  ts: number
  level: AppLogLevel
  scope: string
  message: string
}

export interface LogQuery {
  from: number
  to: number
  /** 请求日志专用 */
  modelId?: string
  source?: RequestSource
  ok?: boolean
  /** 两种日志共用 */
  keyword?: string
  level?: AppLogLevel
  page: number
  pageSize: number
}

export interface LogPage<T> {
  rows: T[]
  total: number
}

/** ZCode 任务历史一行 */
export interface ZcodeTaskLog {
  id: number
  ts: number
  /** 上报软件，来自钩子 token 的备注；token 已删时为 null */
  tokenRemark: string | null
  sessionId: string
  /** 会话工作目录，展示取尾段 */
  cwd: string | null
  event: string
  state: string
  tool: string | null
  detail: string | null
  todos: ZcodeTodo[]
}

export interface ZcodeTaskQuery extends LogQuery {
  tokenRemark?: string
}
