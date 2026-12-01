import { Menu } from 'electron'
import * as cfg from '../../store/config'
import * as settingsService from '../../settings/service'
import { getOverlay } from '../registry'
import { OVERLAY_EFFECTS } from '../../../shared/types'
import * as zcode from '../../store/zcode'

/** 菜单里换胶囊盯的模型 */
function modelSubmenu(): Electron.MenuItemConstructorOptions[] {
  const current = cfg.get().settings.overlay.modelId
  const models = cfg.listModels().filter((m) => m.enabled)
  const all: Electron.MenuItemConstructorOptions = {
    label: '全局（全部模型）',
    type: 'radio',
    checked: cfg.get().settings.overlay.global === true,
    click: () => settingsService.update({ overlayGlobal: true })
  }
  if (models.length === 0) return [all, { label: '没有启用的模型', enabled: false }]
  return [
    all,
    ...models.map((m) => ({
      label: m.alias,
      type: 'radio' as const,
      checked: cfg.get().settings.overlay.global !== true && current === m.id,
      click: () => settingsService.update({ overlayGlobal: false, overlayModelId: m.id })
    }))
  ]
}

/** 菜单里切换跟随的会话；只有一个会话时不出子菜单 */
function sessionSubmenu(): Electron.MenuItemConstructorOptions[] | null {
  const state = zcode.snapshot()
  if (state.sessionCount < 2) return null
  const follow = cfg.get().settings.overlay.followSessionId
  const latest: Electron.MenuItemConstructorOptions = {
    label: '跟随最近',
    type: 'radio',
    checked: !follow,
    click: () => settingsService.update({ overlayFollowSessionId: '' })
  }
  return [
    latest,
    { type: 'separator' },
    ...state.sessions.map((s) => ({
      label: s.label ? `${s.label} · ${s.prompt ?? '无提示'}` : (s.prompt ?? s.sessionId.slice(0, 12)),
      type: 'radio' as const,
      checked: follow === s.sessionId,
      click: () => settingsService.update({ overlayFollowSessionId: s.sessionId })
    }))
  ]
}

export function showMenu(): void {
  const win = getOverlay()
  if (!win) return
  const settings = cfg.get().settings
  const unlock: Electron.MenuItemConstructorOptions = {
    label: '解锁位置',
    click: () => settingsService.update({ overlayLocked: false })
  }
  // 锁定时只给「解锁位置」，其余项都收起来
  const template: Electron.MenuItemConstructorOptions[] = settings.overlay.locked
    ? [unlock]
    : [
        ...(() => {
          const sub = sessionSubmenu()
          return sub ? [{ label: '会话', submenu: sub }] : []
        })(),
        { label: '选择模型', submenu: modelSubmenu() },
        {
          label: '锁定位置',
          click: () => settingsService.update({ overlayLocked: true })
        },
        {
          label: '外观',
          submenu: [
            {
              label: '黑色',
              type: 'radio',
              checked: settings.overlay.theme !== 'light',
              click: () => {
                settingsService.update({ overlayTheme: 'dark' })
              }
            },
            {
              label: '白色',
              type: 'radio',
              checked: settings.overlay.theme === 'light',
              click: () => {
                settingsService.update({ overlayTheme: 'light' })
              }
            },
            { type: 'separator' },
            ...OVERLAY_EFFECTS.map((effect) => ({
              label: effect.label,
              type: 'radio' as const,
              checked: settings.overlay.effect === effect.id,
              click: () => settingsService.update({ overlayEffect: effect.id })
            }))
          ]
        },
        {
          label: '显示内容',
          submenu: [
            {
              label: '供应商名称',
              type: 'checkbox',
              checked: settings.overlay.showProvider !== false,
              click: () => {
                settingsService.update({ overlayShowProvider: !settings.overlay.showProvider })
              }
            },
            {
              label: '模型名称',
              type: 'checkbox',
              checked: settings.overlay.showModel !== false,
              click: () => {
                settingsService.update({ overlayShowModel: !settings.overlay.showModel })
              }
            },
            {
              label: '费用',
              type: 'checkbox',
              checked: settings.overlay.showCost !== false,
              click: () => {
                settingsService.update({ overlayShowCost: !settings.overlay.showCost })
              }
            },
            {
              label: 'ZCode 任务进度',
              type: 'checkbox',
              checked: settings.overlay.showZcode !== false,
              click: () => {
                settingsService.update({ overlayShowZcode: !settings.overlay.showZcode })
              }
            }
          ]
        }
      ]
  const menu = Menu.buildFromTemplate(template)
  menu.popup({ window: win })
}
