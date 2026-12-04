import { randomUUID } from 'node:crypto'
import * as cfg from '../store/config'
import * as db from '../store/db'
import * as repo from '../store/db/repo'
import * as token from '../security/token'
import { dirname } from 'node:path'
import { shell } from 'electron'
import { hookScriptPath } from '../store/paths'
import { handle, logQuery, wrap } from './shared'

function cleanRemark(input: string): string {
  const remark = String(input ?? '').trim()
  if (!remark) throw new Error('备注必须填写')
  if (remark.length > 40) throw new Error('备注最长 40 个字')
  return remark
}

/** 钩子专用凭证：与代理 token 分开，重名、改名与删除只影响这一组 */
export function register(): void {
  handle(
    'createZcodeToken',
    wrap((remarkInput: string) => {
      const remark = cleanRemark(remarkInput)
      if (cfg.get().settings.zcodeTokens.some((t) => t.remark === remark)) throw new Error(`备注 ${remark} 已存在`)
      const issued = token.issue('zc-')
      const created = { id: randomUUID(), remark, token: issued.token, createdAt: Date.now() }
      cfg.mutate((c) => {
        c.settings.zcodeTokens.push(created)
      })
      return { ...created, masked: token.masked(created.token) }
    })
  )

  handle(
    'deleteZcodeToken',
    wrap((id: string) => {
      if (!cfg.get().settings.zcodeTokens.some((t) => t.id === id)) throw new Error('token 不存在')
      cfg.mutate((c) => {
        c.settings.zcodeTokens = c.settings.zcodeTokens.filter((t) => t.id !== id)
      })
      return true
    })
  )

  handle(
    'updateZcodeToken',
    wrap((id: string, remarkInput: string) => {
      const remark = cleanRemark(remarkInput)
      const list = cfg.get().settings.zcodeTokens
      const target = list.find((t) => t.id === id)
      if (!target) throw new Error('token 不存在')
      if (list.some((t) => t.id !== id && t.remark === remark)) throw new Error(`备注 ${remark} 已存在`)
      const from = target.remark
      cfg.mutate((c) => {
        const t = c.settings.zcodeTokens.find((x) => x.id === id)
        if (t) t.remark = remark
      })
      // 备注即历史里的来源标签，改名要连带回写
      if (from !== remark) repo.renameZcodeTokenRemark(db.get(), id, remark)
      return true
    })
  )

  handle(
    'logTasks',
    wrap((input: Parameters<typeof logQuery>[0] & { tokenRemark?: string }) =>
      repo.queryZcodeTasks(db.get(), { ...logQuery(input), tokenRemark: input?.tokenRemark || undefined })
    )
  )

  handle(
    'logTaskRemarks',
    wrap(() => repo.zcodeTokenRemarks(db.get()))
  )

  handle(
    'openHookDir',
    wrap(async () => {
      await shell.openPath(dirname(hookScriptPath()))
      return true
    })
  )
}
