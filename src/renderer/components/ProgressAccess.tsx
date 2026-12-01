import { useEffect, useState } from 'react'
import { useApp, useConfig } from '../state/AppState'

import { useColumnWidths } from '../columns'
import { Confirm, useConfirm } from './Confirm'

/**
 * 进度接入：每个软件一条专用 zc- token，复制命令即粘到对应客户端的钩子。
 * 与接入页的代理 token 分开，互不影响；备注即任务历史里的来源标签。
 */
export function ProgressAccess(): JSX.Element {
  const config = useConfig()
  const { notify, reload: onChanged } = useApp()
  const [remark, setRemark] = useState('')
  const [modal, setModal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  /** 正在改备注的 token；null 表示新建 */
  const [editing, setEditing] = useState<string | null>(null)
  const { ask, confirmProps } = useConfirm()
  const cols = useColumnWidths('progress-tokens', [140, 170, 110, 180])
  const script = config.hookScript
  const commandOf = (token: string): string => `node "${script}" ${token}`

  useEffect(() => {
    if (!menu) return
    const close = (): void => setMenu(null)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [menu])

  const copy = async (text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      notify('已复制', 'ok')
    } catch {
      notify(`复制失败：${text}`)
    }
  }

  const create = async (): Promise<void> => {
    if (!remark.trim()) {
      notify('备注必须填写')
      return
    }
    setBusy(true)
    const res = editing
      ? await window.api.updateZcodeToken(editing, remark.trim())
      : await window.api.createZcodeToken(remark.trim())
    setBusy(false)
    if (!res.ok) {
      notify(res.error ?? '保存失败')
      return
    }
    setRemark('')
    setEditing(null)
    setModal(false)
    notify(editing ? '备注已修改' : '已生成', 'ok')
    await onChanged()
  }

  const remove = async (id: string, label: string): Promise<void> => {
    const ok = await ask(`删除「${label}」后，对应软件的进度上报会静默失效，确定？`)
    if (!ok) return
    const res = await window.api.deleteZcodeToken(id)
    if (!res.ok) notify(res.error ?? '删除失败')
    else {
      notify(`已删除「${label}」`, 'ok')
      await onChanged()
    }
  }

  return (
    <div className="section">
      <div className="card">
        <h2>钩子接入</h2>
        <p className="muted">
          给每个软件生成一条专用凭证，把「命令」列整行粘进对应软件的钩子配置。凭证与接入页的代理 token
          相互独立，吊销任意一条只影响它自己；任务历史按备注作为来源过滤。
        </p>
        <div className="row nowrap" style={{ gap: 8, marginTop: 4 }}>
          <button className="btn sm" onClick={() => void window.api.openHookDir()}>
            打开脚本目录
          </button>
          <button className="btn sm" onClick={() => void copy(`node "${script}"`)}>
            复制通用命令
          </button>
          <span className="muted">
            通用命令不带凭证，需要时在末尾补上对应软件的 zc- token
          </span>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>进度凭证</h2>
          <button
            className="btn primary"
            onClick={() => {
              setEditing(null)
              setRemark('')
              setModal(true)
            }}
          >
            生成凭证
          </button>
        </div>

        <table className={`tbl tbl-left tbl-access mt${cols.fixed ? ' col-fixed' : ''}`} {...cols.tableProps}>
          {cols.colgroup}
          <thead>
            <tr>
              <th>备注{cols.resizer(0)}</th>
              <th>Token{cols.resizer(1)}</th>
              <th>命令{cols.resizer(2)}</th>
              <th>创建时间{cols.resizer(3)}</th>
            </tr>
          </thead>
          <tbody>
            {config.settings.zcodeTokens.map((t) => (
              <tr
                key={t.id}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setMenu({ id: t.id, x: e.clientX, y: e.clientY })
                }}
              >
                <td>{t.remark}</td>
                <td>
                  <span className="copy-text mono" title="点击复制 Token" onClick={() => void copy(t.token)}>
                    {t.masked}
                  </span>
                </td>
                <td>
                  <button className="btn sm" onClick={() => void copy(commandOf(t.token))}>
                    复制命令
                  </button>
                </td>
                <td className="mono">{new Date(t.createdAt).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {config.settings.zcodeTokens.length === 0 ? (
          <div className="empty">还没有凭证，钩子当前无法上报</div>
        ) : null}

        {cols.menu}

        {menu
          ? (() => {
              const t = config.settings.zcodeTokens.find((x) => x.id === menu.id)
              if (!t) return null
              return (
                <div
                  className="ctxmenu"
                  style={{
                    left: Math.min(menu.x, window.innerWidth - 140),
                    top: Math.min(menu.y, window.innerHeight - 90)
                  }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    onClick={() => {
                      setMenu(null)
                      void copy(commandOf(t.token))
                    }}
                  >
                    复制命令
                  </button>
                  <button
                    onClick={() => {
                      setMenu(null)
                      setEditing(t.id)
                      setRemark(t.remark)
                      setModal(true)
                    }}
                  >
                    修改备注
                  </button>
                  <button
                    onClick={() => {
                      setMenu(null)
                      void remove(t.id, t.remark)
                    }}
                  >
                    删除
                  </button>
                </div>
              )
            })()
          : null}
      </div>

      {modal ? (
        <div
          className="mask"
          onClick={() => {
            setModal(false)
            setEditing(null)
          }}
        >
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>{editing ? '修改备注' : '生成凭证'}</h3>
            <label className="field">
              <span>备注（必填，建议填软件名）</span>
              <input
                type="text"
                value={remark}
                autoFocus
                placeholder="例如：ZCode / Claude Code / Codex"
                onChange={(e) => setRemark(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void create()
                }}
              />
            </label>
            <div className="actions">
              <button className="btn sm" disabled={busy} onClick={() => setModal(false)}>
                取消
              </button>
              <button className="btn sm primary" disabled={busy} onClick={() => void create()}>
                {busy ? '保存中…' : '确定'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <Confirm {...confirmProps} />
    </div>
  )
}
