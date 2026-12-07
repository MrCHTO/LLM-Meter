/**
 * 悬浮窗任务/动作与速率同排的专项检查：
 * 无任务不渲染任务段、任务优先完整、动作只拿剩余并滚动、长度上限按设置生效。
 * 用法：node scripts/check/overlay-inline-check.mjs（先 npm run build）
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = process.cwd()
const PROFILE = mkdtempSync(join(tmpdir(), 'llmmeter-inline-'))
const DATA = join(PROFILE, 'data')
const SHOTS = join(ROOT, 'test', 'shots')
const PORT = Number(process.env.LLM_TEST_PORT ?? 18791)
const CAP = 480
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = []
const check = (name, pass, detail = '') => {
  results.push(pass)
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
}

if (!existsSync(join(ROOT, 'out', 'main', 'index.js'))) {
  console.error('缺少 out/，先跑 npm run build')
  process.exit(2)
}
mkdirSync(SHOTS, { recursive: true })
mkdirSync(DATA, { recursive: true })
writeFileSync(
  join(DATA, 'config.json'),
  JSON.stringify({
    version: 1,
    providers: [
      {
        id: 'p1',
        name: '本地',
        baseUrl: 'http://127.0.0.1:3001/v1',
        format: 'openai',
        keyCipher: `raw:${Buffer.from('sk-inline').toString('base64')}`,
        enabled: true,
        createdAt: 1
      }
    ],
    models: [
      {
        id: 'm1',
        providerId: 'p1',
        upstreamModel: 'model-a',
        alias: '模型A',
        enabled: true,
        watch: true,
        priceIn: 3,
        priceOut: 15,
        priceCacheRead: 0.3,
        priceCacheInput: 3.75,
        currency: 'CNY',
        dailyBudget: null,
        sort: 0,
        createdAt: 1
      }
    ],
    settings: {
      port: PORT,
      localToken: 'cafebabecafebabecafebabecafebabe',
      retentionDays: 30,
      rollupRetentionDays: 365,
      overlay: { x: 160, y: 160, width: 320, visible: true, modelId: 'm1', taskMaxWidth: CAP },
      overlayOpacity: 100,
      pauseProbe: true,
      startMinimized: false,
      zcodeTokens: [{ id: 'z1', remark: 'inline check', token: 'ci-test', createdAt: 1 }]
    }
  }),
  'utf8'
)

const electron = spawn(
  process.env.APP_EXE ?? join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe'),
  process.env.APP_EXE
    ? ['--remote-debugging-port=9334', `--user-data-dir=${PROFILE}`]
    : ['.', '--remote-debugging-port=9334', `--user-data-dir=${PROFILE}`],
  { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }
)
const log = []
electron.stdout.on('data', (d) => log.push(d.toString()))
electron.stderr.on('data', (d) => log.push(d.toString()))

async function targets() {
  return (await fetch('http://127.0.0.1:9334/json/list')).json()
}
async function waitTarget(match, timeout = 25_000) {
  const until = Date.now() + timeout
  while (Date.now() < until) {
    try {
      const found = (await targets()).find((t) => t.type === 'page' && t.url.includes(match))
      if (found) return found
    } catch {
      /* 等 */
    }
    await sleep(400)
  }
  throw new Error(`等不到窗口 ${match}`)
}
async function session(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = reject
  })
  let id = 0
  const pending = new Map()
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data)
    const entry = pending.get(msg.id)
    if (!entry) return
    pending.delete(msg.id)
    if (msg.error) entry.reject(new Error(msg.error.message))
    else entry.resolve(msg.result)
  }
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const msgId = ++id
      pending.set(msgId, { resolve, reject })
      ws.send(JSON.stringify({ id: msgId, method, params }))
    })
  return {
    send,
    async eval(expr, awaitPromise = false) {
      const res = await send('Runtime.evaluate', { expression: expr, awaitPromise, returnByValue: true })
      if (res.exceptionDetails) throw new Error(res.exceptionDetails.text)
      return res.result.value
    },
    async shot(file) {
      const res = await send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(SHOTS, file), Buffer.from(res.data, 'base64'))
    },
    close: () => ws.close()
  }
}

const postHook = (body) =>
  fetch(`http://127.0.0.1:${PORT}/api/zcode/activity`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-zcode-token': 'ci-test' },
    body: JSON.stringify(body)
  })

/** 胶囊、任务、动作的实测宽度与滚动状态 */
const measure = `(() => {
  const cap = document.querySelector('.capsule')
  const task = document.querySelector('.zc-task-scroll')
  const action = document.querySelector('.zc-action-scroll')
  return {
    cap: cap?.offsetWidth ?? -1,
    task: task?.offsetWidth ?? -1,
    taskOver: task ? task.scrollWidth - task.clientWidth : -1,
    taskOn: task?.classList.contains('on') ?? null,
    action: action?.offsetWidth ?? -1,
    actionOn: action?.classList.contains('on') ?? null,
    seps: document.querySelectorAll('.zc-action-sep').length,
    tasks: document.querySelectorAll('.zc-task-scroll').length,
    actions: document.querySelectorAll('.zc-action-scroll').length
  }
})()`

try {
  const target = await waitTarget('overlay.html')
  const o = await session(target)
  await o.send('Runtime.enable')
  await o.send('Page.enable')
  for (let i = 0; i < 40; i++) {
    if (await o.eval("!!document.querySelector('.capsule')")) break
    await sleep(300)
  }
  await sleep(1500)

  // 无任务无动作：任务段整体不渲染
  let m = await o.eval(measure)
  check('无任务无动作不渲染任务段', m.tasks === 0 && m.actions === 0 && m.seps === 0, JSON.stringify(m))
  check('胶囊按内容收窄、远小于上限', m.cap > 0 && m.cap < CAP, `cap=${m.cap}`)
  await o.shot('overlay-inline-empty.png')

  // 短任务：完整显示、不滚动
  await postHook({ event: 'SessionStart', sessionId: 'in-1', cwd: 'C:/work/inline' })
  await postHook({
    event: 'PreToolUse',
    sessionId: 'in-1',
    tool: 'TodoWrite',
    todos: [{ content: '跑回归', status: 'in_progress' }]
  })
  await sleep(1200)
  m = await o.eval(measure)
  check('有任务时渲染任务段', m.tasks === 1 && m.task > 0, `task=${m.task}`)
  check('短任务完整不滚动', m.taskOn === false && m.taskOver <= 2, `on=${m.taskOn} over=${m.taskOver}`)
  await o.shot('overlay-inline-short.png')

  // 长任务：任务自己滚动，胶囊不超上限
  const longTask = '整理任务历史页签的筛选区，与其余日志页保持一致，并把列宽改成自适应以容纳更长的内容'
  await postHook({
    event: 'PreToolUse',
    sessionId: 'in-1',
    tool: 'TodoWrite',
    todos: [{ content: longTask, status: 'in_progress' }]
  })
  await sleep(1200)
  m = await o.eval(measure)
  check('长任务超限后滚动', m.taskOn === true, `on=${m.taskOn}`)
  check('长任务胶囊不超上限', m.cap <= CAP + 1, `cap=${m.cap}`)
  await o.shot('overlay-inline-long.png')

  // 再叠一个长动作：动作被压到最小并滚动，任务仍有最小宽度
  await postHook({
    event: 'PreToolUse',
    sessionId: 'in-1',
    tool: 'Bash',
    detail: 'node scripts/check/ui-check.mjs --user-data-dir'
  })
  await sleep(1200)
  m = await o.eval(measure)
  check('动作出现且超限滚动', m.actions === 1 && m.actionOn === true, JSON.stringify(m))
  check('动作被压到最小不低于 56', m.action >= 55 && m.action <= 60, `action=${m.action}`)
  check('任务保底不低于 80', m.task >= 79, `task=${m.task}`)
  check('合计仍不超上限', m.cap <= CAP + 1, `cap=${m.cap}`)
  await o.shot('overlay-inline-both.png')

  // 清空任务：任务段消失，只剩动作
  await postHook({ event: 'PreToolUse', sessionId: 'in-1', tool: 'TodoWrite', todos: [] })
  await sleep(1200)
  m = await o.eval(measure)
  check('任务清空后任务段消失', m.tasks === 0, JSON.stringify(m))
  check('只留动作时仍有动作', m.actions === 1, `actions=${m.actions}`)
  await o.shot('overlay-inline-action-only.png')

  // 上限可调：改到 380 后重新上报长任务，胶囊应跟着收
  await o.eval('(async () => await window.api.updateSettings({ overlayTaskMaxWidth: 380 }))()', true)
  await postHook({
    event: 'PreToolUse',
    sessionId: 'in-1',
    tool: 'TodoWrite',
    todos: [{ content: longTask, status: 'in_progress' }]
  })
  await sleep(1500)
  m = await o.eval(measure)
  check('长度上限调整后生效', m.cap <= 381, `cap=${m.cap}`)

  // 上限超过显示器宽时被夹到显示器宽
  await o.eval('(async () => await window.api.updateSettings({ overlayTaskMaxWidth: 5000 }))()', true)
  await sleep(600)
  const stored = await o.eval('(async () => (await window.api.config()).data.settings.overlay.taskMaxWidth)()', true)
  check('上限按显示器宽封顶', stored < 5000 && stored >= 320, `stored=${stored}`)

  o.close()
} catch (error) {
  check('脚本执行', false, error.message)
  console.log(log.slice(-20).join(''))
} finally {
  electron.kill()
  await sleep(900)
  try {
    rmSync(PROFILE, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 })
  } catch {
    console.log(`临时目录未删净：${PROFILE}`)
  }
}

const failed = results.filter((r) => !r).length
console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`)
process.exit(failed === 0 ? 0 : 1)
