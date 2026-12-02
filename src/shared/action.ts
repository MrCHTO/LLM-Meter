/** 工具名转可读动作；Copilot 的 sql 由钩子归类成「更新清单 / 查询」 */
const TOOL_LABEL: Record<string, string> = {
  Edit: '编辑',
  Write: '写入',
  Read: '读取',
  Bash: '命令',
  powershell: '命令',
  Glob: '查找',
  Grep: '搜索',
  web_fetch: '抓取',
  web_search: '搜索',
  tool_search_tool: '查找工具',
  task_complete: '收尾'
}

export function actionText(tool: string | null | undefined, detail: string | null | undefined): string | null {
  if (!tool) return null
  const label = TOOL_LABEL[tool] ?? tool
  if (tool === 'sql') return detail ?? '查询'
  return detail ? `${label} ${detail}` : label
}
