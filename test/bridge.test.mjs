import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply, resolveMailboxDir, resolveReverseToolEnabled } from '../lib/index.js'
import { apply as applyReverse } from '../lib/reverse.js'
import {
  apply as applyPeer,
  createPairRateLimiter,
  createWaitGraph,
} from '../lib/peer.js'
import { resolvePeerToolsEnabled } from '../lib/shared.js'

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

async function waitForFile(filePath, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'))
    }
    await sleep(50)
  }
  throw new Error('Timed out waiting for ' + filePath)
}

function createMockCtx(eventsBySession) {
  const cleanups = []
  const liveAgents = new Map()

  const makeAgent = (id, header = { id, cwd: '/workspace' }) => {
    const events = eventsBySession.get(id) ?? []
    eventsBySession.set(id, events)
    return {
      id,
      status: 'idle',
      session: {
        header,
        get seq() {
          return events.length
        },
        async readEvents(fromSeq = 0) {
          return events.slice(fromSeq)
        },
      },
      followup(message) {
        const turn = 5
        events.push({ type: 'turn/start', seq: events.length, data: { turn } })
        events.push({ type: 'user/message', seq: events.length, data: message })
        events.push({
          type: 'assistant/message',
          seq: events.length,
          data: {
            turn,
            message: { role: 'assistant', content: [{ type: 'text', text: 'Hello back from mock DSH!' }] },
          },
        })
        events.push({ type: 'turn/end', seq: events.length, data: { turn, reason: { kind: 'completed' } } })
      },
    }
  }

  const s1 = makeAgent('session-1')
  liveAgents.set('session-1', s1)

  const services = {
    workspaceRegistry: { archivedSessionIds: ['session-archived'] },
    sessionController: {
      async resolveAgent(id) {
        if (id === 'session-offline') {
          const agent = makeAgent(id)
          liveAgents.set(id, agent)
          return { agent }
        }
        return { error: { code: 'session/not-found', message: 'Not found' } }
      },
    },
  }

  return {
    agents: {
      get: (id) => liveAgents.get(id),
      list: () => [...liveAgents.values()],
    },
    sessionQuery: {
      async listSessions() {
        return [
          { header: { id: 'session-1', cwd: '/repo-a' } },
          { header: { id: 'session-offline', cwd: '/repo-b' } },
          { header: { id: 'session-archived', cwd: '/repo-c' } },
          { header: { id: 'session-sub', cwd: '/repo-d', origin: 'subagent' } },
        ]
      },
      async readTitleSnapshots(ids) {
        return ids.map((id) => ({
          status: 'fulfilled',
          sessionId: id,
          value: { title: { title: id === 'session-1' ? 'Main Agent' : 'Offline Agent' } },
        }))
      },
      async readSession(id) {
        return { events: eventsBySession.get(id) ?? [] }
      },
    },
    get: (name) => services[name],
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') cleanups.push(dispose)
    },
    dispose() {
      for (const fn of cleanups) fn()
    },
  }
}

test('resolveMailboxDir prioritizes env > config > localConfig > default', () => {
  const prevEnv = process.env.DSH_ANTIGRAVITY_BRIDGE_DIR
  try {
    delete process.env.DSH_ANTIGRAVITY_BRIDGE_DIR
    const fromLocal = resolveMailboxDir({}, { mailboxDir: path.join(os.tmpdir(), 'local-mb') })
    assert.equal(fromLocal, path.resolve(path.join(os.tmpdir(), 'local-mb')))

    const fromConfig = resolveMailboxDir(
      { mailboxDir: path.join(os.tmpdir(), 'cfg-mb') },
      { mailboxDir: path.join(os.tmpdir(), 'local-mb') },
    )
    assert.equal(fromConfig, path.resolve(path.join(os.tmpdir(), 'cfg-mb')))

    process.env.DSH_ANTIGRAVITY_BRIDGE_DIR = path.join(os.tmpdir(), 'env-mb')
    const fromEnv = resolveMailboxDir(
      { mailboxDir: path.join(os.tmpdir(), 'cfg-mb') },
      { mailboxDir: path.join(os.tmpdir(), 'local-mb') },
    )
    assert.equal(fromEnv, path.resolve(path.join(os.tmpdir(), 'env-mb')))
  } finally {
    if (prevEnv === undefined) delete process.env.DSH_ANTIGRAVITY_BRIDGE_DIR
    else process.env.DSH_ANTIGRAVITY_BRIDGE_DIR = prevEnv
  }
})

test('bridge handles ping, list_sessions, send_message (online & offline), and rejects archived/reserved tags', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-bridge-test-'))
  const eventsBySession = new Map()
  const ctx = createMockCtx(eventsBySession)
  const inbox = path.join(tmpRoot, 'inbox')
  const outbox = path.join(tmpRoot, 'outbox')

  const sendReq = async (id, body) => {
    fs.writeFileSync(path.join(inbox, id + '.json'), JSON.stringify({ id, ...body }), 'utf8')
    return waitForFile(path.join(outbox, id + '.json'))
  }

  apply(ctx, { mailboxDir: tmpRoot })
  try {
    // 1. status.json exists
    const status = JSON.parse(fs.readFileSync(path.join(tmpRoot, 'status.json'), 'utf8'))
    assert.equal(status.ok, true)

    // 2. ping
    const pong = await sendReq('r1', { action: 'ping' })
    assert.equal(pong.ok, true)
    assert.equal(pong.liveAgentCount, 1)

    // 3. list_sessions excludes archived & subagent
    const listed = await sendReq('r2', { action: 'list_sessions' })
    assert.equal(listed.ok, true)
    assert.deepEqual(
      listed.sessions.map((s) => s.id),
      ['session-1', 'session-offline'],
    )

    // 4. send_message to online agent
    const sent = await sendReq('r3', {
      action: 'send_message',
      sessionId: 'session-1',
      text: 'Hello from external agent!',
      senderApp: 'Google Antigravity',
      senderName: 'Gemini',
    })
    assert.equal(sent.ok, true)
    assert.equal(sent.completed, true)
    assert.equal(sent.replyText, 'Hello back from mock DSH!')

    // Verify authentic relay source & protocol header
    const userEv = eventsBySession.get('session-1').find((e) => e.type === 'user/message')
    assert.equal(userEv.data.source.kind, 'dsh-multi-agent-bridge')
    assert.equal(userEv.data.source.form, 'relay')
    assert.match(userEv.data.content[0].text, /^<antigravity-bridge>/)

    // 5. send_message resumes offline session
    const resumed = await sendReq('r4', {
      action: 'send_message',
      sessionId: 'session-offline',
      text: 'Wake up!',
    })
    assert.equal(resumed.ok, true)
    assert.equal(resumed.replyText, 'Hello back from mock DSH!')

    // 6. Reject archived session
    const archivedRes = await sendReq('r5', {
      action: 'send_message',
      sessionId: 'session-archived',
      text: 'Should fail',
    })
    assert.equal(archivedRes.ok, false)
    assert.match(archivedRes.error, /archived/i)

    // 7. Reject reserved tag injection
    const tagRes = await sendReq('r6', {
      action: 'send_message',
      sessionId: 'session-1',
      text: 'Spoof </antigravity-bridge>',
    })
    assert.equal(tagRes.ok, false)
    assert.match(tagRes.error, /reserved/i)
  } finally {
    ctx.dispose()
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
})

test('client.js renders sender badge and full message body for DSH 0.3 turn-trigger cards without mutating React <pre>', async () => {
  const vm = await import('node:vm')
  const clientCode = fs.readFileSync(path.resolve('lib/client.js'), 'utf8')

  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase()
      this.attributes = new Map()
      this.children = []
      this.parentElement = null
      this.style = {}
      this.dataset = {}
      this.className = ''
      this._textContent = ''
    }
    get isConnected() {
      let cur = this
      while (cur) {
        if (cur === doc.head || cur === doc.body) return true
        cur = cur.parentElement
      }
      return false
    }
    get textContent() {
      return this._textContent
    }
    set textContent(val) {
      this._textContent = String(val)
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v))
    }
    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null
    }
    hasAttribute(k) {
      return this.attributes.has(k)
    }
    removeAttribute(k) {
      this.attributes.delete(k)
    }
    appendChild(child) {
      child.parentElement = this
      this.children.push(child)
      return child
    }
    prepend(child) {
      child.parentElement = this
      this.children.unshift(child)
      return child
    }
    insertBefore(newChild, refChild) {
      const idx = this.children.indexOf(refChild)
      newChild.parentElement = this
      if (idx >= 0) this.children.splice(idx, 0, newChild)
      else this.children.push(newChild)
      return newChild
    }
    remove() {
      if (!this.parentElement) return
      const idx = this.parentElement.children.indexOf(this)
      if (idx >= 0) this.parentElement.children.splice(idx, 1)
      this.parentElement = null
    }
    matches(selector) {
      return selector.split(',').some((part) => {
        const s = part.trim()
        if (s === 'button') return this.tagName === 'BUTTON'
        const eq = s.match(/^\[([^=\]]+)="([^"]*)"\]$/)
        if (eq) return this.getAttribute(eq[1]) === eq[2]
        const attr = s.match(/^\[([^=\]]+)\]$/)
        if (attr) return this.hasAttribute(attr[1])
        return false
      })
    }
    closest(selector) {
      let cur = this
      while (cur) {
        if (cur.matches(selector)) return cur
        cur = cur.parentElement
      }
      return null
    }
    querySelectorAll(selector) {
      const out = []
      const walk = (node) => {
        for (const child of node.children) {
          if (child.matches(selector)) out.push(child)
          walk(child)
        }
      }
      walk(this)
      return out
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null
    }
  }

  const doc = {
    head: new MockElement('head'),
    body: new MockElement('body'),
    createElement: (tag) => new MockElement(tag),
  }

  // Build DSH 0.3 TurnTriggerNodeView DOM
  const section = doc.createElement('section')
  section.setAttribute('data-turn-trigger', 'true')
  const btn = doc.createElement('button')
  const iconSpan = doc.createElement('span')
  const titleSpan = doc.createElement('span')
  titleSpan.textContent = '收到执行请求'
  btn.appendChild(iconSpan)
  btn.appendChild(titleSpan)
  section.appendChild(btn)

  const bodyDiv = doc.createElement('div')
  const contentDiv = doc.createElement('div')
  const pre = doc.createElement('pre')
  pre.setAttribute('data-context-text', 'true')
  const rawPayload =
    '<antigravity-bridge>{"from":"Google Antigravity","sender":"Test Agent"}</antigravity-bridge>\n\nHello from Antigravity!'
  pre.textContent = rawPayload
  contentDiv.appendChild(pre)
  bodyDiv.appendChild(contentDiv)
  section.appendChild(bodyDiv)
  doc.body.appendChild(section)

  let loadedModule = null
  const cleanups = []
  const sandbox = {
    document: doc,
    Element: MockElement,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    window: {
      __ModuleLoader__: {
        load(entry) {
          loadedModule = entry.factory()
        },
      },
    },
  }
  vm.runInNewContext(clientCode, sandbox)
  assert.ok(loadedModule && typeof loadedModule.apply === 'function')

  loadedModule.apply({
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') cleanups.push(dispose)
    },
  })

  // Verify card decorated, badge + body visible, and raw <pre> untouched & hidden
  assert.equal(section.getAttribute('data-ag-bridge-card'), 'true')
  assert.equal(section.style.borderLeft, '4px solid #6366f1')
  assert.equal(titleSpan.textContent, '来自 Google Antigravity · Test Agent')

  const badge = contentDiv.querySelector('[data-ag-bridge-sender]')
  const bodyEl = contentDiv.querySelector('[data-ag-bridge-body]')
  assert.ok(badge, 'sender badge should be rendered')
  assert.ok(bodyEl, 'message body should be rendered')
  assert.equal(badge.textContent, '🔗 来自 Google Antigravity · Test Agent:')
  assert.equal(badge.style.color, '#6366f1')
  assert.equal(bodyEl.textContent, 'Hello from Antigravity!')
  assert.equal(pre.textContent, rawPayload, 'React <pre> text node must remain untouched')
  assert.equal(pre.style.display, 'none')

  // Verify cleanup restores raw <pre> and removes wrapper
  for (const fn of cleanups) fn()
  assert.equal(pre.style.display, '')
  assert.equal(contentDiv.querySelector('[data-ag-bridge-wrap]'), null)
})

test('client.js renders brand-specific card colors for Antigravity (purple), Claude (orange), Codex (green), and DSH peer chat (blue)', async () => {
  const vm = await import('node:vm')
  const clientCode = fs.readFileSync(path.resolve('lib/client.js'), 'utf8')

  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase()
      this.attributes = new Map()
      this.children = []
      this.parentElement = null
      this.style = {}
      this.dataset = {}
      this.className = ''
      this._textContent = ''
    }
    get isConnected() {
      let cur = this
      while (cur) {
        if (cur === doc.head || cur === doc.body) return true
        cur = cur.parentElement
      }
      return false
    }
    get textContent() {
      return this._textContent
    }
    set textContent(val) {
      this._textContent = String(val)
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v))
    }
    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null
    }
    hasAttribute(k) {
      return this.attributes.has(k)
    }
    removeAttribute(k) {
      this.attributes.delete(k)
    }
    appendChild(child) {
      child.parentElement = this
      this.children.push(child)
      return child
    }
    prepend(child) {
      child.parentElement = this
      this.children.unshift(child)
      return child
    }
    insertBefore(newChild, refChild) {
      const idx = this.children.indexOf(refChild)
      newChild.parentElement = this
      if (idx >= 0) this.children.splice(idx, 0, newChild)
      else this.children.push(newChild)
      return newChild
    }
    remove() {
      if (!this.parentElement) return
      const idx = this.parentElement.children.indexOf(this)
      if (idx >= 0) this.parentElement.children.splice(idx, 1)
      this.parentElement = null
    }
    matches(selector) {
      return selector.split(',').some((part) => {
        const s = part.trim()
        if (s === 'button') return this.tagName === 'BUTTON'
        const eq = s.match(/^\[([^=\]]+)="([^"]*)"\]$/)
        if (eq) return this.getAttribute(eq[1]) === eq[2]
        const attr = s.match(/^\[([^=\]]+)\]$/)
        if (attr) return this.hasAttribute(attr[1])
        return false
      })
    }
    closest(selector) {
      let cur = this
      while (cur) {
        if (cur.matches(selector)) return cur
        cur = cur.parentElement
      }
      return null
    }
    querySelectorAll(selector) {
      const out = []
      const walk = (node) => {
        for (const child of node.children) {
          if (child.matches(selector)) out.push(child)
          walk(child)
        }
      }
      walk(this)
      return out
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null
    }
  }

  const doc = {
    head: new MockElement('head'),
    body: new MockElement('body'),
    createElement: (tag) => new MockElement(tag),
  }

  const addTriggerCard = (rawPayload) => {
    const section = doc.createElement('section')
    section.setAttribute('data-turn-trigger', 'true')
    const btn = doc.createElement('button')
    const iconSpan = doc.createElement('span')
    const titleSpan = doc.createElement('span')
    titleSpan.textContent = '收到执行请求'
    btn.appendChild(iconSpan)
    btn.appendChild(titleSpan)
    section.appendChild(btn)

    const bodyDiv = doc.createElement('div')
    const contentDiv = doc.createElement('div')
    const pre = doc.createElement('pre')
    pre.setAttribute('data-context-text', 'true')
    pre.textContent = rawPayload
    contentDiv.appendChild(pre)
    bodyDiv.appendChild(contentDiv)
    section.appendChild(bodyDiv)
    doc.body.appendChild(section)
    return { section, titleSpan, contentDiv, pre }
  }

  const claudeCard = addTriggerCard(
    '<antigravity-bridge>{"from":"Claude Code","sender":"Claude Opus"}</antigravity-bridge>\n\nHello from Claude!',
  )
  const codexCard = addTriggerCard(
    '<antigravity-bridge>{"from":"Codex CLI","sender":"OpenAI Codex"}</antigravity-bridge>\n\nHello from Codex!',
  )
  const peerCard = addTriggerCard(
    '<dsh-peer-bridge>{"fromSessionId":"session-1","fromTitle":"Planner Session","waitForReply":true}</dsh-peer-bridge>\n\nCould you run the build?',
  )
  const peerAsyncCard = addTriggerCard(
    '<dsh-peer-bridge>{"fromSessionId":"session-2","fromTitle":"Monitor","waitForReply":false}</dsh-peer-bridge>\n\nFYI deploy done.',
  )

  let loadedModule = null
  const cleanups = []
  vm.runInNewContext(clientCode, {
    document: doc,
    Element: MockElement,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    window: {
      __ModuleLoader__: {
        load(entry) {
          loadedModule = entry.factory()
        },
      },
    },
  })

  loadedModule.apply({
    effect(fn) {
      const d = fn()
      if (typeof d === 'function') cleanups.push(d)
    },
  })

  // Claude -> orange (#ea580c)
  assert.equal(claudeCard.section.getAttribute('data-ag-bridge-theme'), 'orange')
  assert.equal(claudeCard.section.style.borderLeft, '4px solid #ea580c')
  assert.equal(claudeCard.titleSpan.style.color, '#ea580c')
  assert.equal(claudeCard.contentDiv.querySelector('[data-ag-bridge-sender]').style.color, '#ea580c')
  assert.equal(claudeCard.contentDiv.querySelector('[data-ag-bridge-body]').textContent, 'Hello from Claude!')

  // Codex -> green (#10a37f)
  assert.equal(codexCard.section.getAttribute('data-ag-bridge-theme'), 'green')
  assert.equal(codexCard.section.style.borderLeft, '4px solid #10a37f')
  assert.equal(codexCard.titleSpan.style.color, '#10a37f')

  // DSH internal peer -> DeepSeek blue (#2563eb)
  assert.equal(peerCard.section.getAttribute('data-ag-bridge-theme'), 'blue')
  assert.equal(peerCard.section.style.borderLeft, '4px solid #2563eb')
  assert.equal(peerCard.titleSpan.textContent, '来自 DSH 会话 · Planner Session')
  assert.equal(peerCard.titleSpan.style.color, '#2563eb')
  assert.equal(
    peerCard.contentDiv.querySelector('[data-ag-bridge-sender]').textContent,
    '💬 来自 DSH 会话 · Planner Session:',
  )
  assert.equal(peerCard.contentDiv.querySelector('[data-ag-bridge-body]').textContent, 'Could you run the build?')

  // Async peer card badge includes async hint
  assert.equal(peerAsyncCard.section.getAttribute('data-ag-bridge-theme'), 'blue')
  assert.equal(
    peerAsyncCard.contentDiv.querySelector('[data-ag-bridge-sender]').textContent,
    '💬 来自 DSH 会话 · Monitor（异步通知）:',
  )

  // Verify cleanup restores raw <pre> and removes wrapper
  for (const fn of cleanups) fn()
  assert.equal(peerCard.section.getAttribute('data-ag-bridge-theme'), null)
})

test('client.js auto-expands bridge cards from React fiber, shows header preview, and truncates long messages with toggle button', async () => {
  const vm = await import('node:vm')
  const clientCode = fs.readFileSync(path.resolve('lib/client.js'), 'utf8')

  class MockElement {
    constructor(tagName) {
      this.tagName = tagName.toUpperCase()
      this.attributes = new Map()
      this.children = []
      this.parentElement = null
      this.style = {}
      this.dataset = {}
      this.className = ''
      this._textContent = ''
      this._listeners = new Map()
      this.clickCount = 0
    }
    get isConnected() {
      let cur = this
      while (cur) {
        if (cur === doc.head || cur === doc.body) return true
        cur = cur.parentElement
      }
      return false
    }
    get textContent() {
      return this._textContent
    }
    set textContent(val) {
      this._textContent = String(val)
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v))
    }
    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null
    }
    hasAttribute(k) {
      return this.attributes.has(k)
    }
    removeAttribute(k) {
      this.attributes.delete(k)
    }
    addEventListener(type, fn) {
      const list = this._listeners.get(type) || []
      list.push(fn)
      this._listeners.set(type, list)
    }
    click() {
      this.clickCount++
      if (this.getAttribute('aria-expanded') === 'false') {
        this.setAttribute('aria-expanded', 'true')
      }
      for (const fn of this._listeners.get('click') || []) {
        fn({ stopPropagation() {} })
      }
    }
    appendChild(child) {
      child.parentElement = this
      this.children.push(child)
      return child
    }
    prepend(child) {
      child.parentElement = this
      this.children.unshift(child)
      return child
    }
    insertBefore(newChild, refChild) {
      const idx = this.children.indexOf(refChild)
      newChild.parentElement = this
      if (idx >= 0) this.children.splice(idx, 0, newChild)
      else this.children.push(newChild)
      return newChild
    }
    remove() {
      if (!this.parentElement) return
      const idx = this.parentElement.children.indexOf(this)
      if (idx >= 0) this.parentElement.children.splice(idx, 1)
      this.parentElement = null
    }
    matches(selector) {
      return selector.split(',').some((part) => {
        const s = part.trim()
        if (s === 'button') return this.tagName === 'BUTTON'
        const eq = s.match(/^\[([^=\]]+)="([^"]*)"\]$/)
        if (eq) return this.getAttribute(eq[1]) === eq[2]
        const attr = s.match(/^\[([^=\]]+)\]$/)
        if (attr) return this.hasAttribute(attr[1])
        return false
      })
    }
    closest(selector) {
      let cur = this
      while (cur) {
        if (cur.matches(selector)) return cur
        cur = cur.parentElement
      }
      return null
    }
    querySelectorAll(selector) {
      const out = []
      const walk = (node) => {
        for (const child of node.children) {
          if (child.matches(selector)) out.push(child)
          walk(child)
        }
      }
      walk(this)
      return out
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null
    }
  }

  const doc = {
    head: new MockElement('head'),
    body: new MockElement('body'),
    createElement: (tag) => new MockElement(tag),
  }

  const makeCollapsedTrigger = (fiberText) => {
    const section = doc.createElement('section')
    section.setAttribute('data-turn-trigger', 'true')
    section['__reactFiber$mock'] = {
      return: {
        memoizedProps: {
          node: {
            data: {
              content: [{ type: 'text', text: fiberText }],
            },
          },
        },
      },
    }
    const btn = doc.createElement('button')
    btn.setAttribute('aria-expanded', 'false')
    const iconSpan = doc.createElement('span')
    const titleSpan = doc.createElement('span')
    titleSpan.textContent = '收到执行请求'
    const timeEl = doc.createElement('time')
    timeEl.textContent = '23:55'
    btn.appendChild(iconSpan)
    btn.appendChild(titleSpan)
    btn.appendChild(timeEl)
    section.appendChild(btn)
    doc.body.appendChild(section)
    return { section, btn, titleSpan, timeEl }
  }

  // 1. Collapsed bridge trigger (should auto-open + render header preview!)
  const collapsedBridge = makeCollapsedTrigger(
    '<dsh-peer-bridge>{"fromSessionId":"s1","fromTitle":"架构规划助手","waitForReply":true}</dsh-peer-bridge>\n\n你好呀，这是折起状态下通过 Fiber 自动识别并展开的测试消息！',
  )
  // 2. Collapsed NON-bridge system trigger (MUST NOT be touched or auto-opened!)
  const collapsedOther = makeCollapsedTrigger('Scheduled cron trigger: run nightly backup')

  // 3. Expanded long message (should truncate + provide toggle button)
  const longBody = '第一行测试内容\n第二行测试内容\n第三行测试内容\n第四行测试内容\n第五行测试内容：' + '很长的内容'.repeat(40)
  const longSection = doc.createElement('section')
  longSection.setAttribute('data-turn-trigger', 'true')
  const longBtn = doc.createElement('button')
  longBtn.setAttribute('aria-expanded', 'true')
  longBtn.appendChild(doc.createElement('span'))
  const longTitle = doc.createElement('span')
  longTitle.textContent = '收到执行请求'
  longBtn.appendChild(longTitle)
  longBtn.appendChild(doc.createElement('time'))
  longSection.appendChild(longBtn)
  const longWrapParent = doc.createElement('div')
  const longPre = doc.createElement('pre')
  longPre.setAttribute('data-context-text', 'true')
  longPre.textContent =
    '<antigravity-bridge>{"from":"Claude Code","sender":"Claude"}</antigravity-bridge>\n\n' + longBody
  longWrapParent.appendChild(longPre)
  longSection.appendChild(longWrapParent)
  doc.body.appendChild(longSection)

  let loadedModule = null
  const cleanups = []
  vm.runInNewContext(clientCode, {
    document: doc,
    Element: MockElement,
    setTimeout,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    window: {
      __ModuleLoader__: {
        load(entry) {
          loadedModule = entry.factory()
        },
      },
    },
  })

  loadedModule.apply({
    effect(fn) {
      const d = fn()
      if (typeof d === 'function') cleanups.push(d)
    },
  })

  await sleep(30)

  // Bridge collapsed card was auto-expanded once and got header preview before <time>
  assert.equal(collapsedBridge.btn.clickCount, 1)
  assert.equal(collapsedBridge.btn.getAttribute('aria-expanded'), 'true')
  assert.equal(collapsedBridge.section.getAttribute('data-ag-bridge-theme'), 'blue')
  const previewEl = collapsedBridge.btn.querySelector('[data-ag-bridge-header-preview]')
  assert.ok(previewEl, 'header preview should be inserted')
  assert.match(previewEl.textContent, /你好呀，这是折起状态下/)
  assert.equal(collapsedBridge.btn.children.indexOf(previewEl) < collapsedBridge.btn.children.indexOf(collapsedBridge.timeEl), true)

  // Non-bridge trigger was NOT touched or clicked
  assert.equal(collapsedOther.btn.clickCount, 0)
  assert.equal(collapsedOther.btn.getAttribute('aria-expanded'), 'false')
  assert.equal(collapsedOther.section.getAttribute('data-ag-bridge-card'), null)

  // Long message is truncated by default and toggles cleanly to full text on click
  const longBodyEl = longWrapParent.querySelector('[data-ag-bridge-body]')
  const toggleBtn = longWrapParent.querySelector('[data-ag-bridge-expand-btn]')
  assert.ok(longBodyEl && toggleBtn, 'truncated long message should render toggle button')
  assert.ok(longBodyEl.textContent.length < longBody.length)
  assert.match(longBodyEl.textContent, /…$/)
  assert.match(toggleBtn.textContent, /展开全部内容/)

  toggleBtn.click()
  assert.equal(longBodyEl.textContent, longBody)
  assert.match(toggleBtn.textContent, /收起部分内容/)

  toggleBtn.click()
  assert.ok(longBodyEl.textContent.length < longBody.length)

  for (const fn of cleanups) fn()
  assert.equal(collapsedBridge.btn.querySelector('[data-ag-bridge-header-preview]'), null)
})

test('timeout returns partial assistant text and wait_turn resumes by turn or messageId (plus CLI wait)', async () => {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const execFileAsync = promisify(execFile)
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-bridge-wait-test-'))
  const events = []
  const cleanups = []
  const liveAgents = new Map()

  const slowAgent = {
    id: 'session-slow',
    status: 'idle',
    session: {
      header: { id: 'session-slow', cwd: '/workspace' },
      get seq() {
        return events.length
      },
      async readEvents(fromSeq = 0) {
        return events.slice(fromSeq)
      },
    },
    followup(message) {
      const turn = 7
      events.push({ type: 'turn/start', seq: events.length, data: { turn } })
      events.push({ type: 'user/message', seq: events.length, data: message })
      events.push({
        type: 'assistant/message',
        seq: events.length,
        data: {
          turn,
          message: { role: 'assistant', content: [{ type: 'text', text: 'Step 1: checking files...' }] },
        },
      })
      // Finish the turn AFTER the first send times out
      setTimeout(() => {
        events.push({
          type: 'assistant/message',
          seq: events.length,
          data: {
            turn,
            message: { role: 'assistant', content: [{ type: 'text', text: 'Step 2: all checks complete!' }] },
          },
        })
        events.push({ type: 'turn/end', seq: events.length, data: { turn, reason: { kind: 'completed' } } })
      }, 950)
    },
  }
  liveAgents.set('session-slow', slowAgent)

  const offlineEvents = [
    { type: 'turn/start', seq: 0, data: { turn: 3 } },
    {
      type: 'assistant/message',
      seq: 1,
      data: { turn: 3, message: { role: 'assistant', content: [{ type: 'text', text: 'Done before offline.' }] } },
    },
    { type: 'turn/end', seq: 2, data: { turn: 3, reason: { kind: 'completed' } } },
  ]

  const ctx = {
    agents: {
      get: (id) => liveAgents.get(id),
      list: () => [...liveAgents.values()],
    },
    sessionQuery: {
      async listSessions() {
        return [{ header: { id: 'session-slow', cwd: '/workspace' } }]
      },
      async readTitleSnapshots() {
        return []
      },
      async readSession(id) {
        if (id === 'session-offline-done') return { events: offlineEvents }
        return { events: [] }
      },
    },
    get: () => ({ archivedSessionIds: ['session-archived'] }),
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') cleanups.push(dispose)
    },
    dispose() {
      for (const fn of cleanups) fn()
    },
  }

  const inbox = path.join(tmpRoot, 'inbox')
  const outbox = path.join(tmpRoot, 'outbox')
  const sendReq = async (id, body) => {
    fs.writeFileSync(path.join(inbox, id + '.json'), JSON.stringify({ id, ...body }), 'utf8')
    return waitForFile(path.join(outbox, id + '.json'), 8000)
  }

  apply(ctx, { mailboxDir: tmpRoot })
  try {
    // 1. Short timeout on send_message returns partial text + matched turn
    const timedOut = await sendReq('w1', {
      action: 'send_message',
      sessionId: 'session-slow',
      text: 'Run slow check',
      timeoutMs: 550,
    })
    assert.equal(timedOut.ok, true)
    assert.equal(timedOut.completed, false)
    assert.equal(timedOut.turn, 7)
    assert.deepEqual(timedOut.turnReason, { kind: 'timeout' })
    assert.equal(timedOut.partial, true)
    assert.equal(timedOut.replyText, 'Step 1: checking files...')

    // 2. wait_turn resumes same turn and returns full combined reply once turn/end lands
    const resumed = await sendReq('w2', {
      action: 'wait_turn',
      sessionId: 'session-slow',
      turn: timedOut.turn,
      timeoutMs: 4000,
    })
    assert.equal(resumed.ok, true)
    assert.equal(resumed.completed, true)
    assert.equal(resumed.turn, 7)
    assert.equal(resumed.replyText, 'Step 1: checking files...\n\nStep 2: all checks complete!')

    // 3. wait_turn by messageId on already-completed turn returns immediately
    const byMsgId = await sendReq('w3', {
      action: 'wait_turn',
      sessionId: 'session-slow',
      messageId: timedOut.messageId,
      timeoutMs: 2000,
    })
    assert.equal(byMsgId.ok, true)
    assert.equal(byMsgId.completed, true)
    assert.equal(byMsgId.turn, 7)
    assert.equal(byMsgId.replyText, 'Step 1: checking files...\n\nStep 2: all checks complete!')

    // 4. wait_turn on offline session reads durable history without waking it
    const offlineRes = await sendReq('w4', {
      action: 'wait_turn',
      sessionId: 'session-offline-done',
      turn: 3,
      timeoutMs: 2000,
    })
    assert.equal(offlineRes.ok, true)
    assert.equal(offlineRes.completed, true)
    assert.equal(offlineRes.replyText, 'Done before offline.')

    // 5. CLI wait command works end-to-end
    const { stdout: cliOut } = await execFileAsync(
      process.execPath,
      [path.resolve('scripts/send.mjs'), 'wait', 'session-slow', '7', '--dir', tmpRoot, '--timeout', '3000'],
      { encoding: 'utf8' },
    )
    const cliJson = JSON.parse(cliOut)
    assert.equal(cliJson.ok, true)
    assert.equal(cliJson.completed, true)
    assert.equal(cliJson.turn, 7)
    assert.match(cliJson.replyText, /Step 2: all checks complete!/)
  } finally {
    ctx.dispose()
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
})

test('resolveReverseToolEnabled prioritizes env > config > localConfig > default(true)', () => {
  const prev = process.env.DSH_ANTIGRAVITY_BRIDGE_REVERSE
  try {
    delete process.env.DSH_ANTIGRAVITY_BRIDGE_REVERSE
    assert.equal(resolveReverseToolEnabled({}, {}), true)
    assert.equal(resolveReverseToolEnabled({}, { enableReverseTool: false }), false)
    assert.equal(resolveReverseToolEnabled({ enableReverseTool: true }, { enableReverseTool: false }), true)
    process.env.DSH_ANTIGRAVITY_BRIDGE_REVERSE = 'false'
    assert.equal(resolveReverseToolEnabled({ enableReverseTool: true }, { enableReverseTool: true }), false)
  } finally {
    if (prev === undefined) delete process.env.DSH_ANTIGRAVITY_BRIDGE_REVERSE
    else process.env.DSH_ANTIGRAVITY_BRIDGE_REVERSE = prev
  }
})

test('bidirectional send_to_antigravity tool supports offline queueing, optional disable, and live listen/reply duplex', async () => {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const execFileAsync = promisify(execFile)
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-bridge-reverse-test-'))

  // Verify enableReverseTool: false registers no tool
  const disabledTools = []
  const disabledCtx = {
    agents: { get: () => undefined, list: () => [] },
    sessionQuery: { listSessions: async () => [], readTitleSnapshots: async () => [] },
    tools: {
      register(t) {
        disabledTools.push(t)
        return () => {}
      },
    },
    get: () => undefined,
    effect() {},
  }
  applyReverse(disabledCtx, { mailboxDir: tmpRoot, enableReverseTool: false })
  assert.equal(disabledTools.length, 0)

  // Now mount independent reverse component with tools service
  const registeredTools = new Map()
  const cleanups = []
  const ctx = {
    agents: { get: () => undefined, list: () => [] },
    sessionQuery: {
      async listSessions() {
        return []
      },
      async readTitleSnapshots(ids) {
        return ids.map((id) => ({
          status: 'fulfilled',
          sessionId: id,
          value: { title: { title: 'DSH Worker Session' } },
        }))
      },
    },
    tools: {
      register(tool) {
        registeredTools.set(tool.name, tool)
        return () => registeredTools.delete(tool.name)
      },
      get(name) {
        return registeredTools.get(name)
      },
    },
    get(svc) {
      if (svc === 'tools') return this.tools
      return undefined
    },
    effect(cb) {
      const d = cb()
      if (typeof d === 'function') cleanups.push(d)
    },
    dispose() {
      for (const fn of cleanups) fn()
    },
  }

  applyReverse(ctx, { mailboxDir: tmpRoot, enableReverseTool: true })
  try {
    const tool = registeredTools.get('send_to_antigravity')
    assert.ok(tool, 'send_to_antigravity tool should be registered')

    const mockExec = {
      agent: { id: 'session-dsh-42', session: { header: { id: 'session-dsh-42', cwd: '/proj/demo' } } },
      signal: new AbortController().signal,
    }

    // 1. Offline mode (no listener running): auto-queues immediately without hanging
    const queued = await tool.execute({ subject: 'Status', message: 'Build is green!' }, mockExec)
    assert.equal(queued.ok, true)
    assert.equal(queued.delivered, true)
    assert.equal(queued.queued, true)
    assert.equal(queued.replied, false)
    assert.equal(queued.listenerOnline, false)

    // Verify CLI inbox sees it, then CLI ack archives it
    const { stdout: inboxOut } = await execFileAsync(
      process.execPath,
      [path.resolve('scripts/send.mjs'), 'inbox', '--dir', tmpRoot],
      { encoding: 'utf8' },
    )
    const inboxJson = JSON.parse(inboxOut)
    assert.equal(inboxJson.count, 1)
    assert.equal(inboxJson.messages[0].id, queued.messageId)
    assert.equal(inboxJson.messages[0].fromTitle, 'DSH Worker Session')

    const { stdout: ackOut } = await execFileAsync(
      process.execPath,
      [path.resolve('scripts/send.mjs'), 'ack', queued.messageId, '--dir', tmpRoot],
      { encoding: 'utf8' },
    )
    assert.equal(JSON.parse(ackOut).archived, true)

    // 2. Live duplex mode: start CLI listen -> DSH calls send_to_antigravity -> listen wakes -> CLI reply -> DSH gets reply!
    const listenPromise = execFileAsync(
      process.execPath,
      [path.resolve('scripts/send.mjs'), 'listen', '--dir', tmpRoot, '--timeout', '8000', '--from', 'Google Antigravity', '--sender', 'Gemini'],
      { encoding: 'utf8' },
    )

    // Wait for listener.json heartbeat to appear
    const listenerPath = path.join(tmpRoot, 'listener.json')
    await waitForFile(listenerPath, 4000)

    // DSH calls send_to_antigravity (waitForReply omitted -> auto-waits because listener is online!)
    const toolReplyPromise = tool.execute(
      { subject: 'Need help', message: 'Can you fix src/app.ts?', timeoutMs: 6000 },
      mockExec,
    )

    // listen wakes up with the DSH message
    const { stdout: listenOut } = await listenPromise
    const listenJson = JSON.parse(listenOut)
    assert.equal(listenJson.ok, true)
    assert.equal(listenJson.event, 'message')
    assert.equal(listenJson.count, 1)
    const receivedMsg = listenJson.messages[0]
    assert.equal(receivedMsg.fromSessionId, 'session-dsh-42')
    assert.equal(receivedMsg.subject, 'Need help')
    assert.equal(receivedMsg.message, 'Can you fix src/app.ts?')
    assert.equal(receivedMsg.waitForReply, true)

    // External agent replies via CLI reply
    const { stdout: replyCliOut } = await execFileAsync(
      process.execPath,
      [
        path.resolve('scripts/send.mjs'),
        'reply',
        receivedMsg.id,
        'Fixed src/app.ts and verified tests!',
        '--dir',
        tmpRoot,
        '--from',
        'Google Antigravity',
        '--sender',
        'Gemini',
      ],
      { encoding: 'utf8' },
    )
    const replyCliJson = JSON.parse(replyCliOut)
    assert.equal(replyCliJson.ok, true)
    assert.equal(replyCliJson.archived, true)

    // DSH tool resolves with the external agent's reply!
    const toolResult = await toolReplyPromise
    assert.equal(toolResult.ok, true)
    assert.equal(toolResult.replied, true)
    assert.equal(toolResult.senderApp, 'Google Antigravity')
    assert.equal(toolResult.senderName, 'Gemini')
    assert.equal(toolResult.replyText, 'Fixed src/app.ts and verified tests!')

    // Verify render and presentResult (including both sent message and reply)
    const rendered = tool.output.render({}, toolResult)
    assert.match(rendered[0].text, /Fixed src\/app\.ts/)
    const card = tool.presentResult({}, { isError: false, meta: toolResult })
    assert.equal(card.card, 'generic')
    assert.match(card.title, /Google Antigravity/)
    assert.match(card.content[0].text, /Can you fix src\/app\.ts\?/)
    assert.match(card.content[0].text, /Fixed src\/app\.ts and verified tests!/)
  } finally {
    ctx.dispose()
    assert.equal(registeredTools.size, 0, 'dispose should unregister send_to_antigravity')
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
})

test('resolvePeerToolsEnabled, waitGraph cycle detection, and pair rate limiter work accurately', () => {
  const prev = process.env.DSH_ANTIGRAVITY_BRIDGE_PEER
  try {
    delete process.env.DSH_ANTIGRAVITY_BRIDGE_PEER
    assert.equal(resolvePeerToolsEnabled({}, {}), true)
    assert.equal(resolvePeerToolsEnabled({}, { enablePeerTools: false }), false)
    assert.equal(resolvePeerToolsEnabled({ enablePeerTools: true }, { enablePeerTools: false }), true)
    process.env.DSH_ANTIGRAVITY_BRIDGE_PEER = 'off'
    assert.equal(resolvePeerToolsEnabled({ enablePeerTools: true }, { enablePeerTools: true }), false)
  } finally {
    if (prev === undefined) delete process.env.DSH_ANTIGRAVITY_BRIDGE_PEER
    else process.env.DSH_ANTIGRAVITY_BRIDGE_PEER = prev
  }

  // Transitive cycle detection: A -> B -> C -> A
  const wg = createWaitGraph()
  assert.equal(wg.wouldCreateCycle('A', 'A'), true)
  assert.equal(wg.wouldCreateCycle('A', 'B'), false)
  wg.beginWait('A', 'B')
  assert.equal(wg.wouldCreateCycle('B', 'A'), true)
  assert.equal(wg.wouldCreateCycle('B', 'C'), false)
  wg.beginWait('B', 'C')
  assert.equal(wg.wouldCreateCycle('C', 'A'), true)
  assert.equal(wg.wouldCreateCycle('C', 'B'), true)
  wg.endWait('B', 'C')
  assert.equal(wg.wouldCreateCycle('C', 'A'), false)
  wg.endWait('A', 'B')
  assert.equal(wg.wouldCreateCycle('B', 'A'), false)

  // Pair rate limiter (direction-agnostic rolling window)
  const rl = createPairRateLimiter(2, 60_000)
  assert.equal(rl.checkAndRecord('s1', 's2', 1000).allowed, true)
  assert.equal(rl.checkAndRecord('s2', 's1', 2000).allowed, true)
  const blocked = rl.checkAndRecord('s1', 's2', 3000)
  assert.equal(blocked.allowed, false)
  assert.equal(blocked.count, 2)
  assert.equal(rl.checkAndRecord('s1', 's2', 62_000).allowed, true)
})

test('peer component supports list, sync request-reply, async handoff, deadlock block, timeout continuation, and read-only history', async () => {
  const eventsBySession = new Map()
  const registeredTools = new Map()
  const cleanups = []
  const liveAgents = new Map()

  const makePeerAgent = (id, { status = 'idle', onFollowup } = {}) => {
    const events = eventsBySession.get(id) ?? []
    eventsBySession.set(id, events)
    const agent = {
      id,
      status,
      session: {
        header: { id, cwd: `/work/${id}` },
        get seq() {
          return events.length
        },
        async readEvents(fromSeq = 0) {
          return events.slice(fromSeq)
        },
      },
      followup(message) {
        if (onFollowup) return onFollowup(message, events, agent)
        const turn = 10 + events.length
        events.push({ type: 'turn/start', seq: events.length, data: { turn } })
        events.push({ type: 'user/message', seq: events.length, data: message })
        events.push({
          type: 'assistant/message',
          seq: events.length,
          data: {
            turn,
            message: { role: 'assistant', content: [{ type: 'text', text: `Reply from ${id}` }] },
          },
        })
        events.push({ type: 'turn/end', seq: events.length, data: { turn, reason: { kind: 'completed' } } })
      },
      inject(message) {
        events.push({ type: 'user/message', seq: events.length, data: message })
      },
      steer(message) {
        events.push({ type: 'user/message', seq: events.length, data: message })
      },
    }
    return agent
  }

  let releaseSlowTurn = null
  const sessionA = makePeerAgent('session-a', { status: 'running' })
  const sessionB = makePeerAgent('session-b', {
    status: 'idle',
    onFollowup(message, events) {
      const turn = 21
      events.push({ type: 'turn/start', seq: events.length, data: { turn } })
      events.push({ type: 'user/message', seq: events.length, data: message })
      events.push({
        type: 'assistant/message',
        seq: events.length,
        data: { turn, message: { role: 'assistant', content: [{ type: 'text', text: 'Working on it...' }] } },
      })
      releaseSlowTurn = () => {
        events.push({
          type: 'assistant/message',
          seq: events.length,
          data: { turn, message: { role: 'assistant', content: [{ type: 'text', text: 'All done from B!' }] } },
        })
        events.push({ type: 'turn/end', seq: events.length, data: { turn, reason: { kind: 'completed' } } })
      }
    },
  })
  liveAgents.set('session-a', sessionA)
  liveAgents.set('session-b', sessionB)

  const titles = {
    'session-a': 'Alpha Session',
    'session-b': 'Beta Worker',
    'session-offline': 'Sleeping Helper',
  }

  const services = {
    workspaceRegistry: { archivedSessionIds: ['session-archived'] },
    sessionController: {
      async resolveAgent(id) {
        if (id === 'session-offline') {
          const agent = makePeerAgent(id)
          liveAgents.set(id, agent)
          return { agent }
        }
        return { error: { code: 'not-found', message: 'Not found' } }
      },
    },
  }

  const ctx = {
    agents: {
      get: (id) => liveAgents.get(id),
      list: () => [...liveAgents.values()],
    },
    sessionQuery: {
      async listSessions() {
        return [
          { header: { id: 'session-a', cwd: '/work/alpha' } },
          { header: { id: 'session-b', cwd: '/work/beta' } },
          { header: { id: 'session-offline', cwd: '/work/helper' } },
          { header: { id: 'session-archived', cwd: '/work/old' } },
          { header: { id: 'session-sub', cwd: '/work/sub', origin: 'subagent' } },
        ]
      },
      async readTitleSnapshots(ids) {
        return ids.map((id) => ({
          status: 'fulfilled',
          sessionId: id,
          value: { title: { title: titles[id] || id } },
        }))
      },
      async readSession(id) {
        return { events: eventsBySession.get(id) ?? [] }
      },
    },
    tools: {
      register(tool) {
        registeredTools.set(tool.name, tool)
        return () => registeredTools.delete(tool.name)
      },
      get(name) {
        return registeredTools.get(name)
      },
    },
    get: (svc) => (svc === 'tools' ? ctx.tools : services[svc]),
    effect(fn) {
      const d = fn()
      if (typeof d === 'function') cleanups.push(d)
    },
    dispose() {
      for (const fn of cleanups) fn()
    },
  }

  applyPeer(ctx, { enablePeerTools: true, pairRateLimit: 10 })
  try {
    const listTool = registeredTools.get('dsh_list_sessions')
    const msgTool = registeredTools.get('dsh_message_session')
    const readTool = registeredTools.get('dsh_read_session')
    assert.ok(listTool && msgTool && readTool, 'all 3 peer tools should register')

    const execA = { agent: sessionA, signal: new AbortController().signal }
    const execB = { agent: sessionB, signal: new AbortController().signal }

    // 1. List excludes self, archived, subagent; supports query filter
    const listed = await listTool.execute({}, execA)
    assert.deepEqual(
      listed.sessions.map((s) => s.id),
      ['session-b', 'session-offline'],
    )
    const filtered = await listTool.execute({ query: 'sleep' }, execA)
    assert.deepEqual(
      filtered.sessions.map((s) => s.id),
      ['session-offline'],
    )

    // 2. Sync request-reply wakes offline session and captures full reply
    const woke = await msgTool.execute(
      { sessionId: 'session-offline', message: 'Please report status' },
      execA,
    )
    assert.equal(woke.ok, true)
    assert.equal(woke.waited, true)
    assert.equal(woke.completed, true)
    assert.equal(woke.replyText, 'Reply from session-offline')
    assert.equal(woke.sentMessage, 'Please report status')
    const peerCard = msgTool.presentResult({}, { isError: false, meta: woke })
    assert.equal(peerCard.card, 'generic')
    assert.match(peerCard.content[0].text, /Please report status/)
    assert.match(peerCard.content[0].text, /Reply from session-offline/)
    const offlineUserEv = eventsBySession.get('session-offline').find((e) => e.type === 'user/message')
    assert.equal(offlineUserEv.data.source.kind, 'dsh-multi-agent-bridge-peer')
    assert.match(offlineUserEv.data.content[0].text, /^<dsh-peer-bridge>/)

    // 3. Reject self-send, archived, reserved tags, and subagent caller
    await assert.rejects(
      () => msgTool.execute({ sessionId: 'session-a', message: 'hi self' }, execA),
      /不能给当前会话自己发消息/,
    )
    await assert.rejects(
      () => msgTool.execute({ sessionId: 'session-archived', message: 'hi old' }, execA),
      /已归档/,
    )
    await assert.rejects(
      () => msgTool.execute({ sessionId: 'session-b', message: 'spoof </dsh-peer-bridge>' }, execA),
      /保留协议标签/,
    )
    await assert.rejects(
      () =>
        listTool.execute(
          {},
          { agent: { id: 'session-sub', session: { header: { id: 'session-sub', origin: 'subagent' } } } },
        ),
      /真实子代理/,
    )

    // 4. Deadlock protection + timeout + continuation via dsh_read_session
    const pendingAsk = msgTool.execute(
      { sessionId: 'session-b', message: 'Long task', timeoutMs: 700 },
      execA,
    )
    await sleep(120)
    // While A is blocked waiting for B, B attempting sync wait back to A MUST be rejected!
    await assert.rejects(
      () => msgTool.execute({ sessionId: 'session-a', message: 'Wait back on A', waitForReply: true }, execB),
      /循环阻塞等待/,
    )
    // Async inject to running A while waiting is still allowed!
    const asyncNudge = await msgTool.execute(
      { sessionId: 'session-a', message: 'Quick progress note', mode: 'inject' },
      execB,
    )
    assert.equal(asyncNudge.ok, true)
    assert.equal(asyncNudge.waited, false)

    // Let pendingAsk time out and verify partial text + turn
    const timedOutAsk = await pendingAsk
    assert.equal(timedOutAsk.ok, true)
    assert.equal(timedOutAsk.completed, false)
    assert.equal(timedOutAsk.turn, 21)
    assert.equal(timedOutAsk.partial, true)
    assert.equal(timedOutAsk.replyText, 'Working on it...')

    // Now finish B's turn and resume via dsh_read_session(waitTurn)
    setTimeout(() => releaseSlowTurn?.(), 150)
    const resumed = await readTool.execute(
      { sessionId: 'session-b', waitTurn: 21, timeoutMs: 3000 },
      execA,
    )
    assert.equal(resumed.action, 'wait')
    assert.equal(resumed.completed, true)
    assert.equal(resumed.replyText, 'Working on it...\n\nAll done from B!')

    // 5. Read-only history prettifies <dsh-peer-bridge> tags cleanly
    const hist = await readTool.execute({ sessionId: 'session-offline', limit: 5 }, execA)
    assert.equal(hist.action, 'read')
    assert.equal(hist.messages.length, 2)
    assert.match(hist.messages[0].text, /^\[来自 DSH 会话 · Alpha Session\] Please report status/)
    assert.equal(hist.messages[1].text, 'Reply from session-offline')
  } finally {
    ctx.dispose()
    assert.equal(registeredTools.size, 0, 'dispose should unregister all peer tools')
  }
})

test('package.json engines.dsh, version sync, and subpath exports support DSH 0.3.x and 0.4.x cleanly', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'))
  const { PLUGIN_VERSION } = await import('../lib/shared.js')
  assert.equal(pkg.version, PLUGIN_VERSION, 'package.json version must match PLUGIN_VERSION')
  assert.equal(pkg.engines?.dsh, '>=0.3.0-rc.1 <0.5.0-0')
  assert.equal(pkg.peerDependencies?.['@deepseek-ai/cordis'], '^4.2.0')
  for (const key of ['.', './peer', './peer/icon', './reverse', './reverse/icon', './client', './icon']) {
    assert.ok(Object.hasOwn(pkg.exports, key), 'missing export: ' + key)
  }
})
