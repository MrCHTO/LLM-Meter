/**
 * 悬浮窗切换视图专项：无任务时从用量视图点到任务视图，
 * 逐帧采样任务文案的可见份数，回归「展开动画中误判溢出、两份『暂无任务』并排闪一下」。
 * 用法：node scripts/check/overlay-swap-check.mjs（先 npm run build）
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = process.cwd()
const PROFILE = mkdtempSync(join(tmpdir(), 'llmmeter-swap-'))
const DATA = join(PROFILE, 'data')
const SHOTS = join(ROOT, 'test', 'shots')
const PORT = Number(process.env.LLM_TEST_PORT ?? 18791)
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
        keyCipher: `raw:${Buffer.from('sk-swap').toString('base64')}`,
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
      overlay: { x: 160, y: 160, width: 320, visible: true, modelId: 'm1' },
      overlayOpacity: 100,
      pauseProbe: true,
      startMinimized: false,
      zcodeTokens: [{ id: 'z1', remark: 'swap check', token: 'cw-test', createdAt: 1 }]
    }
  }),
  'utf8'
)

const electron = spawn(
  process.env.APP_EXE ?? join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe'),
  process.env.APP_EXE
    ? ['--remote-debugging-port=9334', `--user-data-dir=${PROFILE}`]
    : ['.', '--remote-debugging-port=9334', `--user-data-dir=${PROFILE}`],
  {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe']
  }
)
const log = []
electron.stdout.on('data', (d) => log.push(d.toString()))
electron.stderr.on('data', (d) => log.push(d.toString()))

async function targets() {
  const res = await fetch('http://127.0.0.1:9334/json/list')
  return res.json()
}
async function waitTarget(match, timeout = 25_000) {
  const until = Date.now() + timeout
  while (Date.now() < until) {
    try {
      const list = await targets()
      const found = list.find((t) => t.type === 'page' && t.url.includes(match))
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

/** 逐帧采样：窗口内某容器里可见文案的份数序列 */
const sampler = (selector, ms) => `(async () => {
  const rows = []
  return await new Promise((done) => {
    const t0 = performance.now()
    const tick = () => {
      const host = document.querySelector('${selector}')
      rows.push(host ? [...host.querySelectorAll('.zc-scroll-text')].filter((n) => n.checkVisibility()).length : -1)
      if (performance.now() - t0 < ${ms}) requestAnimationFrame(tick)
      else done(rows)
    }
    requestAnimationFrame(tick)
  })
})()`

const clickRing = `(() => {
  const ring = document.querySelector('[data-pick="ring"]')
  if (!ring) return false
  ring.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
  return true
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
  await sleep(1200)
  check(
    '胶囊已出现且为用量视图',
    (await o.eval("document.querySelector('.capsule')?.classList.contains('taskview')")) === false
  )

  // 切到任务视图：采样在触发前开始，覆盖整个展开动画
  const p1 = o.eval(sampler('.zc-task', 1100), true)
  await sleep(40)
  check('环上按下触发切换', (await o.eval(clickRing)) === true)
  const rows1 = await p1
  const max1 = Math.max(...rows1)
  check('切到任务视图每帧最多一份文案', max1 <= 1, `峰值 ${max1}，序列 ${rows1.join('')}`)
  await sleep(600)
  check('任务视图稳定', (await o.eval("document.querySelector('.capsule')?.classList.contains('taskview')")) === true)
  check(
    '无任务提示只有一份',
    (await o.eval(
      "[...document.querySelectorAll('.zc-task .zc-scroll-text')].filter((n) => n.checkVisibility()).length"
    )) === 1
  )
  check(
    '提示文案为暂无任务',
    (await o.eval("document.querySelector('.zc-task')?.innerText ?? ''")).includes('暂无任务')
  )
  await o.shot('overlay-swap-task.png')

  // 切回用量视图，同样逐帧采样
  const p2 = o.eval(sampler('.zc-usage', 1100), true)
  await sleep(40)
  await o.eval(clickRing)
  const rows2 = await p2
  check('切回用量视图每帧视图唯一', !rows2.includes(-1) && Math.max(...rows2) <= 1, `序列 ${rows2.join('')}`)
  await sleep(600)
  check('回到用量视图', (await o.eval("document.querySelector('.capsule')?.classList.contains('taskview')")) === false)
  await o.shot('overlay-swap-usage.png')

  // 再切一次任务视图，确认重复进出无残留
  await o.eval(clickRing)
  await sleep(900)
  check(
    '再次进入仍然只有一份',
    (await o.eval(
      "[...document.querySelectorAll('.zc-task .zc-scroll-text')].filter((n) => n.checkVisibility()).length"
    )) === 1
  )

  // 长文案：上报溢出任务后切回再进入，动画期间仍单份，稳定后才开启循环
  const postHook = (body) =>
    fetch(`http://127.0.0.1:${PORT}/api/zcode/activity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-zcode-token': 'cw-test' },
      body: JSON.stringify(body)
    })
  await postHook({ event: 'SessionStart', sessionId: 'swap-s1', cwd: 'C:/work/swap' })
  await postHook({
    event: 'PreToolUse',
    sessionId: 'swap-s1',
    tool: 'TodoWrite',
    todos: [
      { content: '整理任务历史页签的筛选区与其余日志页保持一致，并把列宽改成自适应以容纳更长的内容', status: 'now' }
    ]
  })
  await o.eval(clickRing)
  await sleep(1500)
  const p3 = o.eval(sampler('.zc-task', 1000), true)
  await sleep(40)
  await o.eval(clickRing)
  const rows3 = await p3
  check(
    '长文案切换动画期间任务段不重复',
    Math.max(...rows3.slice(0, 40)) <= 2,
    `序列 ${rows3.join('')}（任务与动作各一份为 2）`
  )
  await sleep(500)
  check(
    '长文案稳定后开启循环',
    (await o.eval("document.querySelector('.zc-task-scroll')?.classList.contains('on')")) === true
  )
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
