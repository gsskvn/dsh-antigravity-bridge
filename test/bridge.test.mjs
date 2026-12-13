import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply, resolveMailboxDir } from '../lib/index.js'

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
