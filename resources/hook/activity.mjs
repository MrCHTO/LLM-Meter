import { readFileSync, appendFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * 活动钩子：把收到的钩子事件 POST 给 LLM Meter。
 * 随应用安装，路径由「进度接入」页按安装目录给出；任何支持钩子的客户端都能调。
 * - 事件可来自 argv 或 stdin 的 hook_event_name
 * - token 取 argv 或配置里的第一条 zc- 凭证
 * - 端口与 token 现读 LLM Meter 的 config.json，读不到就静默退出；超时 600ms
 */

const ARG_EVENT = process.argv[2] ?? ''
const ARG_TOKEN = process.argv[3] ?? ''
const HOME = homedir()
const LOG = join(tmpdir(), 'llm-meter-hook.log')
const DATA_CANDIDATES = [
  'C:/Program Files/llm meter/data/config.json',
  join(HOME, 'AppData', 'Roaming', 'llm-meter', 'data', 'config.json')
]

let raw = ''
try {
  for await (const chunk of process.stdin) raw += chunk
} catch {
  /* 读不到按空处理 */
}

// 调试留痕，联调稳定后可删
try {
  appendFileSync(LOG, `=== ${new Date().toISOString()} ${ARG_EVENT}\n${raw}\n`)
} catch {
  /* 日志失败不影响主流程 */
}

function clip(v) {
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  if (!s) return undefined
  return s.length > 200 ? `${s.slice(0, 200)}…` : s
}

function firstString(obj, keys) {
  for (const key of keys) {
    const v = clip(obj?.[key])
    if (v) return v
  }
  return undefined
}

function parse() {
  let payload = {}
  try {
    const parsed = JSON.parse(raw || '{}')
    if (parsed && typeof parsed === 'object') payload = parsed
  } catch {
    /* 非 JSON 就当空 */
  }
  const ev = ARG_EVENT || firstString(payload, ['hook_event_name', 'hookEventName', 'event']) || ''
  // ZCode/Claude 用 tool_input，Copilot 用 toolArgs
  const toolInput = payload.tool_input ?? payload.toolInput ?? payload.toolArgs ?? payload.tool_args ?? {}

  const body = {
    event: ev,
    sessionId: firstString(payload, ['session_id', 'sessionId']),
    source: firstString(payload, ['source']),
    tool: firstString(payload, ['tool_name', 'toolName', 'tool']),
    prompt: firstString(payload, ['prompt']),
    cwd: firstString(payload, ['cwd'])
  }

  if (ev === 'PreToolUse') {
    body.detail = firstString(toolInput, ['file_path', 'path', 'command', 'pattern', 'url', 'description', 'summary'])
    // Copilot 用 sql 工具直接写会话库的 todos 表，归类成「更新清单」
    if (body.tool === 'sql' && typeof toolInput.query === 'string') {
      body.detail = /\btodos\b/i.test(toolInput.query) ? '更新清单' : '查询'
    }
    if (body.tool === 'TodoWrite' && Array.isArray(toolInput.todos)) {
      body.todos = toolInput.todos.slice(0, 12).map((t) => ({
        content: clip(t?.content),
        status: t?.status
      }))
    }
  }

  return { event: ev, body }
}

function readTarget() {
  for (const file of DATA_CANDIDATES) {
    try {
      const cfg = JSON.parse(readFileSync(file, 'utf8'))
      const port = cfg?.settings?.port
      const list = Array.isArray(cfg?.settings?.zcodeTokens) ? cfg.settings.zcodeTokens : []
      const token = ARG_TOKEN || (typeof list[0]?.token === 'string' ? list[0].token : '')
      if (typeof port === 'number' && token) return { port, token }
    } catch {
      /* 换下一个 */
    }
  }
  return null
}

async function main() {
  const parsed = parse()
  if (!parsed.event) return
  const target = readTarget()
  if (!target) return
  await fetch(`http://127.0.0.1:${target.port}/api/zcode/activity`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-zcode-token': target.token },
    body: JSON.stringify(parsed.body),
    signal: AbortSignal.timeout(600)
  })
}

main()
  .catch(() => {})
  .finally(() => process.exit(0))
