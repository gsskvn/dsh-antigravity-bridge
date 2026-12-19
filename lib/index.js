import fs from 'node:fs'
import path from 'node:path'
import {
  DEFAULT_TIMEOUT_MS,
  PLUGIN_VERSION,
  POLL_INTERVAL_MS,
  ensureDirs,
  readListenerStatus,
  readLocalConfig,
  resolveMailboxDir,
  resolveReverseToolEnabled,
  writeJsonAtomic,
} from './shared.js'
import {
  createFrozenUserMessage,
  findActiveTurnNumber,
  getArchivedIds,
  isSubagentSession,
  listIndependentSessions,
  readRecentSessionMessages,
  resolveTargetAgent,
  waitForSessionTurn,
  waitForTurnReply,
} from './dsh-core.js'

export { readLocalConfig, resolveMailboxDir, resolveReverseToolEnabled }

export const name = 'dsh-multi-agent-bridge'
export const inject = ['agents', 'sessionQuery']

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

  function isPeerToolsActive() {
    try {
      const tools = ctx.get?.('tools')
      if (tools && typeof tools.get === 'function') {
        return tools.get('dsh_message_session') !== undefined
      }
    } catch (_) {}
    return false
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

  async function handleListSessions() {
    const sessions = await listIndependentSessions(ctx)
    return { ok: true, sessions }
  }

  async function handleWaitTurn(req) {
    return waitForSessionTurn({
      ctx,
      sessionId: req.sessionId,
      turn: req.turn,
      messageId: req.messageId,
      timeoutMs: req.timeoutMs,
      isDisposed: () => disposed,
    })
  }

  async function handleReadRecent(req) {
    return readRecentSessionMessages(ctx, req.sessionId, {
      limit: req.limit,
      defaultLimit: 10,
      maxLimit: 50,
    })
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
    if (
      text.includes('<antigravity-bridge>') ||
      text.includes('</antigravity-bridge>') ||
      text.includes('<dsh-peer-bridge>') ||
      text.includes('</dsh-peer-bridge>')
    ) {
      throw new Error('Message text must not contain reserved bridge protocol tags')
    }
    if (getArchivedIds(ctx).has(sessionId)) throw new Error('Target session is archived: ' + sessionId)

    const target = await resolveTargetAgent(ctx, sessionId)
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
    const fallbackActiveTurn = mode !== 'followup' && waitForReply ? await findActiveTurnNumber(target) : null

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

    const reply = await waitForTurnReply({
      target,
      messageId: message.id,
      startSeq,
      timeoutMs,
      isDisposed: () => disposed,
      fallbackActiveTurn,
    })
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
          peerToolsEnabled: isPeerToolsActive(),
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
