import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {
  DEFAULT_TIMEOUT_MS,
  PLUGIN_VERSION,
  POLL_INTERVAL_MS,
  REPLY_POLL_MS,
  ensureDirs,
  readListenerStatus,
  readLocalConfig,
  resolveMailboxDir,
  resolveReverseToolEnabled,
  sleep,
  writeJsonAtomic,
} from './shared.js'

export { readLocalConfig, resolveMailboxDir, resolveReverseToolEnabled }

export const name = 'dsh-antigravity-bridge'
export const inject = ['agents', 'sessionQuery']

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value
  Object.freeze(value)
  for (const key of Object.keys(value)) {
    deepFreeze(value[key])
  }
  return value
}

function createFrozenUserMessage(content, source) {
  return deepFreeze(
    structuredClone({
      role: 'user',
      id: crypto.randomUUID(),
      content,
      source,
    }),
  )
}

function extractTextFromContent(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim()
}

function collectTurnAssistantText(events, turn) {
  if (turn === null || turn === undefined || !Array.isArray(events)) return ''
  const texts = []
  for (const ev of events) {
    if (ev.type === 'assistant/message' && ev.data?.turn === turn) {
      const t = extractTextFromContent(ev.data?.message?.content)
      if (t) texts.push(t)
    }
  }
  return texts.join('\n\n')
}

export function apply(ctx, config) {
  const localConfig = readLocalConfig()
  const mailboxRoot = resolveMailboxDir(config, localConfig)
  const dirs = ensureDirs(mailboxRoot)
  const statusPath = path.join(dirs.root, 'status.json')
  const inFlight = new Set()
  let disposed = false

  function isReverseToolActive() {
    try {
      const tools = ctx.get?.('tools')
      if (tools && typeof tools.get === 'function') {
        return tools.get('send_to_antigravity') !== undefined
      }
    } catch (_) {}
    return resolveReverseToolEnabled(config, localConfig)
  }

  const statusPayload = {
    ok: true,
    plugin: name,
    version: PLUGIN_VERSION,
    pid: process.pid,
    mailboxDir: dirs.root,
    startedAt: new Date().toISOString(),
  }
  try {
    writeJsonAtomic(statusPath, statusPayload)
  } catch (_) {}

  function archivedIds() {
    const workspace = ctx.get?.('workspaceRegistry')
    return new Set((workspace?.archivedSessionIds ?? []).map((id) => String(id)))
  }

  function isSubagentSession(header) {
    return header?.origin === 'subagent'
  }

  async function handleListSessions() {
    const archived = archivedIds()
    const live = new Map()
    for (const agent of ctx.agents.list()) live.set(String(agent.id), agent)

    const rows = []
    const records = await ctx.sessionQuery.listSessions()
    for (const record of records) {
      const header = record.header
      const id = String(header.id)
      if (archived.has(id)) continue
      if (isSubagentSession(header)) continue
      const agent = live.get(id)
      rows.push({
        id,
        title: '',
        cwd: header.cwd ?? '',
        status: agent !== undefined ? agent.status : 'offline',
      })
    }

    const snapshots = await ctx.sessionQuery.readTitleSnapshots(rows.map((r) => r.id))
    const titleMap = new Map()
    for (const snap of snapshots) {
      if (snap.status === 'fulfilled' && typeof snap.value?.title?.title === 'string') {
        titleMap.set(String(snap.sessionId), snap.value.title.title)
      }
    }
    for (const row of rows) {
      row.title = titleMap.get(row.id) || '(Untitled · ' + row.id.replace(/^session-/, '').slice(0, 8) + ')'
    }
    return { ok: true, sessions: rows }
  }

  async function resolveTargetAgent(sessionId) {
    const existing = ctx.agents.get(sessionId)
    if (existing !== undefined) return existing
    const controller = ctx.get?.('sessionController')
    if (controller === undefined || typeof controller.resolveAgent !== 'function') {
      throw new Error('sessionController is unavailable; cannot resume offline session: ' + sessionId)
    }
    const found = await controller.resolveAgent(sessionId)
    if (!found || typeof found !== 'object') {
      throw new Error('Failed to resume session: ' + sessionId)
    }
    if ('error' in found) {
      throw new Error('Failed to resume session: ' + (found.error?.message || found.error?.code || String(found.error)))
    }
    return found.agent
  }

  async function waitForTurnReply(target, messageId, startSeq, timeoutMs) {
    const deadline = Date.now() + timeoutMs
    let matchedTurn = null
    let latestPartialText = ''
    while (!disposed && Date.now() < deadline) {
      await sleep(REPLY_POLL_MS)
      let events
      try {
        events = await target.session.readEvents(startSeq)
      } catch (_) {
        continue
      }
      if (!Array.isArray(events) || events.length === 0) continue

      if (matchedTurn === null) {
        let lastTurnStart = null
        for (const ev of events) {
          if (ev.type === 'turn/start' && typeof ev.data?.turn === 'number') {
            lastTurnStart = ev.data.turn
          }
          if (ev.type === 'user/message' && ev.data?.id === messageId) {
            matchedTurn = lastTurnStart
            break
          }
        }
      }

      if (matchedTurn !== null) {
        latestPartialText = collectTurnAssistantText(events, matchedTurn)
        const turnEnd = events.find(
          (ev) => ev.type === 'turn/end' && ev.data?.turn === matchedTurn,
        )
        if (turnEnd !== undefined) {
          return {
            completed: true,
            turn: matchedTurn,
            turnReason: turnEnd.data?.reason ?? null,
            replyText: latestPartialText,
          }
        }
      }
    }
    return {
      completed: false,
      turn: matchedTurn,
      turnReason: { kind: 'timeout' },
      replyText: latestPartialText,
      ...(latestPartialText ? { partial: true } : {}),
    }
  }

  async function handleWaitTurn(req) {
    const sessionId = String(req.sessionId || '').trim()
    const hasTurn = req.turn !== undefined && req.turn !== null && req.turn !== ''
    const requestedTurn = hasTurn ? Number(req.turn) : null
    const messageId = typeof req.messageId === 'string' && req.messageId.trim() ? req.messageId.trim() : ''
    const timeoutMs = Number.isFinite(req.timeoutMs) && req.timeoutMs > 0 ? req.timeoutMs : DEFAULT_TIMEOUT_MS

    if (!sessionId) throw new Error('Missing sessionId')
    if (archivedIds().has(sessionId)) throw new Error('Target session is archived: ' + sessionId)
    if (hasTurn && (!Number.isSafeInteger(requestedTurn) || requestedTurn < 0)) {
      throw new Error('Invalid turn number: ' + String(req.turn))
    }
    if (!hasTurn && !messageId) {
      throw new Error('Missing turn or messageId')
    }

    const inspectEvents = (events, currentTurn) => {
      let matchedTurn = currentTurn
      let matchedTurnStartSeq = null
      let lastTurnStart = null
      let lastTurnStartSeq = null

      for (const ev of events) {
        if (ev.type === 'turn/start' && typeof ev.data?.turn === 'number') {
          lastTurnStart = ev.data.turn
          if (Number.isSafeInteger(ev.seq)) lastTurnStartSeq = ev.seq
          if (matchedTurn !== null && ev.data.turn === matchedTurn && Number.isSafeInteger(ev.seq)) {
            matchedTurnStartSeq = ev.seq
          }
        }
        if (matchedTurn === null && messageId && ev.type === 'user/message' && ev.data?.id === messageId) {
          matchedTurn = lastTurnStart
          if (lastTurnStartSeq !== null) matchedTurnStartSeq = lastTurnStartSeq
        }
      }

      if (matchedTurn !== null && matchedTurnStartSeq === null) {
        const startEv = events.find(
          (ev) => ev.type === 'turn/start' && ev.data?.turn === matchedTurn && Number.isSafeInteger(ev.seq),
        )
        if (startEv) matchedTurnStartSeq = startEv.seq
      }

      const replyText = matchedTurn !== null ? collectTurnAssistantText(events, matchedTurn) : ''
      const turnEnd =
        matchedTurn !== null
          ? events.find((ev) => ev.type === 'turn/end' && ev.data?.turn === matchedTurn)
          : undefined

      return { matchedTurn, matchedTurnStartSeq, lastTurnStartSeq, replyText, turnEnd }
    }

    let matchedTurn = requestedTurn
    let latestPartialText = ''
    let pollFromSeq = 0
    const deadline = Date.now() + timeoutMs
    let firstCheck = true

    while (!disposed && (firstCheck || Date.now() < deadline)) {
      if (!firstCheck) await sleep(REPLY_POLL_MS)
      firstCheck = false

      const live = ctx.agents.get(sessionId)
      if (!live?.session || typeof live.session.readEvents !== 'function') {
        const snap = await ctx.sessionQuery.readSession(sessionId)
        const events = snap?.events ?? []
        const state = inspectEvents(events, matchedTurn)
        matchedTurn = state.matchedTurn
        if (state.replyText) latestPartialText = state.replyText
        if (state.turnEnd !== undefined) {
          return {
            ok: true,
            sessionId,
            completed: true,
            turn: matchedTurn,
            turnReason: state.turnEnd.data?.reason ?? null,
            replyText: latestPartialText,
            completedAt: new Date().toISOString(),
          }
        }
        return {
          ok: true,
          sessionId,
          completed: false,
          turn: matchedTurn,
          turnReason: { kind: 'offline' },
          replyText: latestPartialText,
          ...(latestPartialText ? { partial: true } : {}),
        }
      }

      let events
      try {
        events = await live.session.readEvents(pollFromSeq)
      } catch (_) {
        continue
      }
      if (!Array.isArray(events) || events.length === 0) continue

      const state = inspectEvents(events, matchedTurn)
      matchedTurn = state.matchedTurn
      if (state.matchedTurnStartSeq !== null) {
        const nextSeq = Math.max(0, state.matchedTurnStartSeq - 1)
        if (nextSeq > pollFromSeq) pollFromSeq = nextSeq
      } else if (matchedTurn === null && state.lastTurnStartSeq !== null) {
        const nextSeq = Math.max(0, state.lastTurnStartSeq - 1)
        if (nextSeq > pollFromSeq) pollFromSeq = nextSeq
      }
      if (state.replyText) latestPartialText = state.replyText

      if (state.turnEnd !== undefined) {
        return {
          ok: true,
          sessionId,
          completed: true,
          turn: matchedTurn,
          turnReason: state.turnEnd.data?.reason ?? null,
          replyText: latestPartialText,
          completedAt: new Date().toISOString(),
        }
      }
    }

    return {
      ok: true,
      sessionId,
      completed: false,
      turn: matchedTurn,
      turnReason: { kind: 'timeout' },
      replyText: latestPartialText,
      ...(latestPartialText ? { partial: true } : {}),
    }
  }

  async function handleReadRecent(req) {
    const sessionId = String(req.sessionId || '').trim()
    const limit = Number.isSafeInteger(req.limit) && req.limit > 0 ? Math.min(req.limit, 50) : 10
    if (!sessionId) throw new Error('Missing sessionId')
    if (archivedIds().has(sessionId)) throw new Error('Target session is archived: ' + sessionId)

    let events
    const live = ctx.agents.get(sessionId)
    if (live?.session && typeof live.session.readEvents === 'function') {
      events = await live.session.readEvents(0)
    } else {
      const snap = await ctx.sessionQuery.readSession(sessionId)
      events = snap?.events ?? []
    }

    const messages = []
    for (const ev of events) {
      if (ev.type === 'user/message') {
        const text = extractTextFromContent(ev.data?.content)
        if (text && !text.startsWith('<system-reminder>')) {
          messages.push({ role: 'user', seq: ev.seq, source: ev.data?.source?.kind ?? 'user', text })
        }
      } else if (ev.type === 'assistant/message') {
        const text = extractTextFromContent(ev.data?.message?.content)
        if (text) {
          messages.push({ role: 'assistant', seq: ev.seq, turn: ev.data?.turn, text })
        }
      }
    }
    return { ok: true, sessionId, messages: messages.slice(-limit) }
  }

  async function handleSendMessage(req) {
    const sessionId = String(req.sessionId || '').trim()
    const text = String(req.text || '')
    const senderApp = String(req.senderApp || localConfig.senderApp || 'Google Antigravity').trim()
    const senderName = String(req.senderName || localConfig.senderName || 'Antigravity Agent').trim()
    const mode = req.mode || 'followup'
    const waitForReply = req.waitForReply !== false
    const timeoutMs = Number.isFinite(req.timeoutMs) && req.timeoutMs > 0 ? req.timeoutMs : DEFAULT_TIMEOUT_MS

    if (!sessionId) throw new Error('Missing sessionId')
    if (!text.trim()) throw new Error('Message text must not be empty')
    if (text.includes('<antigravity-bridge>') || text.includes('</antigravity-bridge>')) {
      throw new Error('Message text must not contain reserved <antigravity-bridge> tags')
    }
    if (archivedIds().has(sessionId)) throw new Error('Target session is archived: ' + sessionId)

    const target = await resolveTargetAgent(sessionId)
    if (!target || typeof target.followup !== 'function') {
      throw new Error('Target session cannot accept messages: ' + sessionId)
    }
    if (isSubagentSession(target.session?.header)) {
      throw new Error('Refused to deliver message to a subagent session')
    }
    if (mode !== 'followup' && target.status !== 'running') {
      throw new Error(mode + ' requires a running session; current status: ' + target.status)
    }

    const startSeq = Number.isSafeInteger(target.session?.seq) ? target.session.seq : 0
    const source = {
      kind: name,
      form: 'relay',
      protocolVersion: 1,
      senderApp,
      senderName,
      requestId: String(req.id || ''),
      targetSessionId: sessionId,
    }
    const header = JSON.stringify({
      from: senderApp,
      sender: senderName,
      requestId: String(req.id || ''),
      verifiedBridge: name,
      note: `This message was delivered directly from an external agent (${senderApp}) via ${name}, NOT typed by the human user. Your normal reply in this turn will be forwarded back automatically.`,
    })

    const message = createFrozenUserMessage(
      [{ type: 'text', text: '<antigravity-bridge>' + header + '</antigravity-bridge>\n\n' + text }],
      source,
    )

    if (mode === 'inject') target.inject(message)
    else if (mode === 'steer') target.steer(message)
    else target.followup(message)

    const deliveredAt = new Date().toISOString()
    if (!waitForReply) {
      return {
        ok: true,
        sessionId,
        messageId: message.id,
        mode,
        deliveredAt,
        waited: false,
      }
    }

    const reply = await waitForTurnReply(target, message.id, startSeq, timeoutMs)
    return {
      ok: true,
      sessionId,
      messageId: message.id,
      mode,
      deliveredAt,
      completedAt: new Date().toISOString(),
      waited: true,
      ...reply,
    }
  }

  async function processRequestFile(filename) {
    if (inFlight.has(filename)) return
    inFlight.add(filename)
    const inPath = path.join(dirs.inbox, filename)
    const reqId = filename.replace(/\.json$/i, '')
    const outPath = path.join(dirs.outbox, reqId + '.json')

    let req
    try {
      const raw = fs.readFileSync(inPath, 'utf8')
      req = JSON.parse(raw)
      fs.unlinkSync(inPath)
    } catch (_) {
      inFlight.delete(filename)
      return
    }

    try {
      let result
      if (req.action === 'ping') {
        const listenerState = readListenerStatus(dirs.root)
        result = {
          ok: true,
          plugin: name,
          version: PLUGIN_VERSION,
          pid: process.pid,
          liveAgentCount: [...ctx.agents.list()].length,
          reverseToolEnabled: isReverseToolActive(),
          listenerOnline: listenerState.online,
          time: new Date().toISOString(),
        }
      } else if (req.action === 'list_sessions') {
        result = await handleListSessions()
      } else if (req.action === 'read_recent') {
        result = await handleReadRecent(req)
      } else if (req.action === 'send_message') {
        result = await handleSendMessage({ ...req, id: req.id || reqId })
      } else if (req.action === 'wait_turn' || req.action === 'wait') {
        result = await handleWaitTurn(req)
      } else {
        result = { ok: false, error: 'Unknown action: ' + String(req.action) }
      }
      writeJsonAtomic(outPath, { id: req.id || reqId, ...result })
    } catch (err) {
      try {
        writeJsonAtomic(outPath, {
          id: req.id || reqId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      } catch (_) {}
    } finally {
      inFlight.delete(filename)
    }
  }

  function scanInbox() {
    if (disposed) return
    let files
    try {
      files = fs.readdirSync(dirs.inbox)
    } catch (_) {
      return
    }
    for (const f of files) {
      if (!f.endsWith('.json') || f.includes('.tmp')) continue
      void processRequestFile(f)
    }
  }

  const timer = setInterval(scanInbox, POLL_INTERVAL_MS)
  timer.unref?.()
  scanInbox()

  ctx.effect(() => () => {
    disposed = true
    clearInterval(timer)
    try {
      writeJsonAtomic(statusPath, {
        ...statusPayload,
        ok: false,
        stoppedAt: new Date().toISOString(),
      })
    } catch (_) {}
  })
}
