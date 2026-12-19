import crypto from 'node:crypto'
import { DEFAULT_TIMEOUT_MS, REPLY_POLL_MS, sleep } from './shared.js'

export function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value
  Object.freeze(value)
  for (const key of Object.keys(value)) {
    deepFreeze(value[key])
  }
  return value
}

export function createFrozenUserMessage(content, source) {
  return deepFreeze(
    structuredClone({
      role: 'user',
      id: crypto.randomUUID(),
      content,
      source,
    }),
  )
}

export function extractTextFromContent(content) {
  if (!Array.isArray(content)) return ''
  return content
    .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim()
}

export function collectTurnAssistantText(events, turn) {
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

export function formatStoredBridgeText(rawText) {
  const text = String(rawText || '')
  for (const [openTag, closeTag, kind] of [
    ['<antigravity-bridge>', '</antigravity-bridge>', 'external'],
    ['<dsh-peer-bridge>', '</dsh-peer-bridge>', 'peer'],
  ]) {
    const end = text.indexOf(closeTag)
    if (text.startsWith(openTag) && end >= 0) {
      let label = kind === 'peer' ? 'DSH Session' : 'External Agent'
      try {
        const meta = JSON.parse(text.slice(openTag.length, end))
        if (kind === 'peer') {
          const title = typeof meta?.fromTitle === 'string' && meta.fromTitle.trim() ? meta.fromTitle.trim() : meta?.fromSessionId
          if (title) label = `DSH 会话 · ${title}`
        } else {
          const parts = [meta?.from, meta?.sender].filter((v) => typeof v === 'string' && v.trim())
          if (parts.length > 0) label = parts.join(' · ')
        }
      } catch (_) {}
      const body = text.slice(end + closeTag.length).trimStart()
      return `[来自 ${label}] ${body}`
    }
  }
  return text
}

export function getArchivedIds(ctx) {
  const workspace = ctx.get?.('workspaceRegistry')
  return new Set((workspace?.archivedSessionIds ?? []).map((id) => String(id)))
}

export function isSubagentSession(header) {
  return header?.origin === 'subagent'
}

export function fallbackSessionTitle(sessionId) {
  return '(Untitled · ' + String(sessionId || '').replace(/^session-/, '').slice(0, 8) + ')'
}

export async function resolveSessionTitle(ctx, sessionId) {
  const id = String(sessionId || '').trim()
  if (!id) return ''
  if (typeof ctx.sessionQuery?.readTitleSnapshots === 'function') {
    try {
      const snaps = await ctx.sessionQuery.readTitleSnapshots([id])
      const first = Array.isArray(snaps) ? snaps[0] : null
      if (first?.status === 'fulfilled' && typeof first.value?.title?.title === 'string' && first.value.title.title.trim()) {
        return first.value.title.title.trim()
      }
    } catch (_) {}
  }
  return fallbackSessionTitle(id)
}

export async function listIndependentSessions(ctx, options = {}) {
  const query = typeof options.query === 'string' ? options.query.trim().toLowerCase() : ''
  const excludeSessionId = typeof options.excludeSessionId === 'string' ? options.excludeSessionId.trim() : ''
  const archived = getArchivedIds(ctx)
  const live = new Map()
  for (const agent of ctx.agents.list()) live.set(String(agent.id), agent)

  const rows = []
  const records = await ctx.sessionQuery.listSessions()
  for (const record of records) {
    const header = record.header
    const id = String(header.id)
    if (archived.has(id)) continue
    if (isSubagentSession(header)) continue
    if (excludeSessionId && id === excludeSessionId) continue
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
    row.title = titleMap.get(row.id) || fallbackSessionTitle(row.id)
  }

  if (!query) return rows
  return rows.filter(
    (row) =>
      row.title.toLowerCase().includes(query) ||
      row.cwd.toLowerCase().includes(query) ||
      row.id.toLowerCase().includes(query),
  )
}

export async function resolveTargetAgent(ctx, sessionId) {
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

export async function findActiveTurnNumber(target) {
  if (!target?.session || typeof target.session.readEvents !== 'function') return null
  try {
    const events = await target.session.readEvents(0)
    if (!Array.isArray(events) || events.length === 0) return null
    let lastStart = null
    const ended = new Set()
    for (const ev of events) {
      if (ev.type === 'turn/start' && typeof ev.data?.turn === 'number') {
        lastStart = ev.data.turn
      } else if (ev.type === 'turn/end' && typeof ev.data?.turn === 'number') {
        ended.add(ev.data.turn)
      }
    }
    if (lastStart !== null && !ended.has(lastStart)) return lastStart
  } catch (_) {}
  return null
}

export async function waitForTurnReply({
  target,
  messageId,
  startSeq,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  isDisposed = () => false,
  signal = null,
  fallbackActiveTurn = null,
}) {
  const deadline = Date.now() + timeoutMs
  let matchedTurn = fallbackActiveTurn
  let latestPartialText = ''

  while (!isDisposed() && Date.now() < deadline) {
    if (signal?.aborted) {
      return {
        completed: false,
        cancelled: true,
        turn: matchedTurn,
        turnReason: { kind: 'cancelled' },
        replyText: latestPartialText,
        ...(latestPartialText ? { partial: true } : {}),
      }
    }
    await sleep(REPLY_POLL_MS)
    if (signal?.aborted) {
      return {
        completed: false,
        cancelled: true,
        turn: matchedTurn,
        turnReason: { kind: 'cancelled' },
        replyText: latestPartialText,
        ...(latestPartialText ? { partial: true } : {}),
      }
    }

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
      const turnEnd = events.find((ev) => ev.type === 'turn/end' && ev.data?.turn === matchedTurn)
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

export async function waitForSessionTurn({
  ctx,
  sessionId,
  turn = null,
  messageId = '',
  timeoutMs = DEFAULT_TIMEOUT_MS,
  isDisposed = () => false,
  signal = null,
}) {
  const cleanId = String(sessionId || '').trim()
  const hasTurn = turn !== undefined && turn !== null && turn !== ''
  const requestedTurn = hasTurn ? Number(turn) : null
  const cleanMsgId = typeof messageId === 'string' && messageId.trim() ? messageId.trim() : ''
  const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS

  if (!cleanId) throw new Error('Missing sessionId')
  if (getArchivedIds(ctx).has(cleanId)) throw new Error('Target session is archived: ' + cleanId)
  if (hasTurn && (!Number.isSafeInteger(requestedTurn) || requestedTurn < 0)) {
    throw new Error('Invalid turn number: ' + String(turn))
  }
  if (!hasTurn && !cleanMsgId) {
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
      if (matchedTurn === null && cleanMsgId && ev.type === 'user/message' && ev.data?.id === cleanMsgId) {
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
  const deadline = Date.now() + effectiveTimeout
  let firstCheck = true

  while (!isDisposed() && (firstCheck || Date.now() < deadline)) {
    if (signal?.aborted) {
      return {
        ok: true,
        sessionId: cleanId,
        completed: false,
        cancelled: true,
        turn: matchedTurn,
        turnReason: { kind: 'cancelled' },
        replyText: latestPartialText,
        ...(latestPartialText ? { partial: true } : {}),
      }
    }
    if (!firstCheck) await sleep(REPLY_POLL_MS)
    firstCheck = false

    const live = ctx.agents.get(cleanId)
    if (!live?.session || typeof live.session.readEvents !== 'function') {
      const snap = await ctx.sessionQuery.readSession(cleanId)
      const events = snap?.events ?? []
      const state = inspectEvents(events, matchedTurn)
      matchedTurn = state.matchedTurn
      if (state.replyText) latestPartialText = state.replyText
      if (state.turnEnd !== undefined) {
        return {
          ok: true,
          sessionId: cleanId,
          completed: true,
          turn: matchedTurn,
          turnReason: state.turnEnd.data?.reason ?? null,
          replyText: latestPartialText,
          completedAt: new Date().toISOString(),
        }
      }
      return {
        ok: true,
        sessionId: cleanId,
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
        sessionId: cleanId,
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
    sessionId: cleanId,
    completed: false,
    turn: matchedTurn,
    turnReason: { kind: 'timeout' },
    replyText: latestPartialText,
    ...(latestPartialText ? { partial: true } : {}),
  }
}

export async function readRecentSessionMessages(ctx, sessionId, options = {}) {
  const cleanId = String(sessionId || '').trim()
  const maxLimit = Number.isSafeInteger(options.maxLimit) ? options.maxLimit : 50
  const defaultLimit = Number.isSafeInteger(options.defaultLimit) ? options.defaultLimit : 10
  const limit = Number.isSafeInteger(options.limit) && options.limit > 0 ? Math.min(options.limit, maxLimit) : defaultLimit
  const prettifyBridgeHeaders = options.prettifyBridgeHeaders === true

  if (!cleanId) throw new Error('Missing sessionId')
  if (getArchivedIds(ctx).has(cleanId)) throw new Error('Target session is archived: ' + cleanId)

  let events
  const live = ctx.agents.get(cleanId)
  if (live?.session && typeof live.session.readEvents === 'function') {
    if (isSubagentSession(live.session.header)) {
      throw new Error('Refused to read a subagent session: ' + cleanId)
    }
    events = await live.session.readEvents(0)
  } else {
    const snap = await ctx.sessionQuery.readSession(cleanId)
    if (snap?.header && isSubagentSession(snap.header)) {
      throw new Error('Refused to read a subagent session: ' + cleanId)
    }
    events = snap?.events ?? []
  }

  const messages = []
  for (const ev of events) {
    if (ev.type === 'user/message') {
      const raw = extractTextFromContent(ev.data?.content)
      if (raw && !raw.startsWith('<system-reminder>')) {
        messages.push({
          role: 'user',
          seq: ev.seq,
          source: ev.data?.source?.kind ?? 'user',
          text: prettifyBridgeHeaders ? formatStoredBridgeText(raw) : raw,
        })
      }
    } else if (ev.type === 'assistant/message') {
      const text = extractTextFromContent(ev.data?.message?.content)
      if (text) {
        messages.push({ role: 'assistant', seq: ev.seq, turn: ev.data?.turn, text })
      }
    }
  }
  return { ok: true, sessionId: cleanId, messages: messages.slice(-limit) }
}
