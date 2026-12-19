import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply, resolveMailboxDir, resolveReverseToolEnabled } from '../lib/index.js'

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
    assert.equal(userEv.data.source.kind, 'dsh-antigravity-bridge')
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
  apply(disabledCtx, { mailboxDir: tmpRoot, enableReverseTool: false })
  assert.equal(disabledTools.length, 0)

  // Now mount with reverse tool enabled via ctx.inject(['tools'], ...)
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
    inject(deps, fn) {
      if (deps.includes('tools')) {
        fn({
          tools: {
            register(tool) {
              registeredTools.set(tool.name, tool)
              return () => registeredTools.delete(tool.name)
            },
          },
          effect(cb) {
            const d = cb()
            if (typeof d === 'function') cleanups.push(d)
          },
        })
      }
    },
    get: () => undefined,
    effect(cb) {
      const d = cb()
      if (typeof d === 'function') cleanups.push(d)
    },
    dispose() {
      for (const fn of cleanups) fn()
    },
  }

  apply(ctx, { mailboxDir: tmpRoot, enableReverseTool: true })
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

    // Verify render and presentResult
    const rendered = tool.output.render({}, toolResult)
    assert.match(rendered[0].text, /Fixed src\/app\.ts/)
    const card = tool.presentResult({}, { isError: false, meta: toolResult })
    assert.equal(card.card, 'generic')
    assert.match(card.title, /Google Antigravity/)
  } finally {
    ctx.dispose()
    assert.equal(registeredTools.size, 0, 'dispose should unregister send_to_antigravity')
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
})
