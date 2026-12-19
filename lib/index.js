import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-antigravity-bridge'
export const inject = ['agents', 'sessionQuery']

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LOCAL_CONFIG_PATH = path.join(PLUGIN_ROOT, 'bridge.local.json')
const PLUGIN_VERSION = '2.0.0'
const POLL_INTERVAL_MS = 250
const REPLY_POLL_MS = 400
const DEFAULT_TIMEOUT_MS = 300_000
const LISTENER_STALE_MS = 20_000
const LISTENER_PROCESSING_STALE_MS = 90_000

export function readLocalConfig(configPath = LOCAL_CONFIG_PATH) {
  try {
    if (!fs.existsSync(configPath)) return {}
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

export function resolveMailboxDir(config, localConfig = readLocalConfig()) {
  if (typeof process.env.DSH_ANTIGRAVITY_BRIDGE_DIR === 'string' && process.env.DSH_ANTIGRAVITY_BRIDGE_DIR.trim()) {
    return path.resolve(process.env.DSH_ANTIGRAVITY_BRIDGE_DIR.trim())
  }
  if (typeof config?.mailboxDir === 'string' && config.mailboxDir.trim()) {
    return path.resolve(config.mailboxDir.trim())
  }
  if (typeof localConfig?.mailboxDir === 'string' && localConfig.mailboxDir.trim()) {
    return path.resolve(localConfig.mailboxDir.trim())
  }
  const dshHome =
    typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim()
      ? path.resolve(process.env.DSH_HOME.trim())
      : path.join(os.homedir(), '.dsh')
  return path.join(dshHome, 'antigravity-bridge')
}

export function resolveReverseToolEnabled(config, localConfig = readLocalConfig()) {
  const envVal = process.env.DSH_ANTIGRAVITY_BRIDGE_REVERSE
  if (typeof envVal === 'string' && envVal.trim()) {
    const normalized = envVal.trim().toLowerCase()
    if (normalized === '0' || normalized === 'false' || normalized === 'off') return false
    if (normalized === '1' || normalized === 'true' || normalized === 'on') return true
  }
  if (typeof config?.enableReverseTool === 'boolean') return config.enableReverseTool
  if (typeof localConfig?.enableReverseTool === 'boolean') return localConfig.enableReverseTool
  return true
}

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

function ensureDirs(root) {
  const inbox = path.join(root, 'inbox')
  const outbox = path.join(root, 'outbox')
  const fromDsh = path.join(root, 'from-dsh')
  const fromDshArchive = path.join(root, 'from-dsh-archive')
  const fromDshReplies = path.join(root, 'from-dsh-replies')
  fs.mkdirSync(inbox, { recursive: true })
  fs.mkdirSync(outbox, { recursive: true })
  fs.mkdirSync(fromDsh, { recursive: true })
  fs.mkdirSync(fromDshArchive, { recursive: true })
  fs.mkdirSync(fromDshReplies, { recursive: true })
  return { root, inbox, outbox, fromDsh, fromDshArchive, fromDshReplies }
}

function readListenerStatus(root) {
  const listenerPath = path.join(root, 'listener.json')
  try {
    if (!fs.existsSync(listenerPath)) return { online: false, listener: null }
    const parsed = JSON.parse(fs.readFileSync(listenerPath, 'utf8'))
    if (!parsed || typeof parsed !== 'object') return { online: false, listener: null }
    const updatedMs = Date.parse(parsed.updatedAt || parsed.startedAt || '')
    if (!Number.isFinite(updatedMs)) return { online: false, listener: parsed }
    const maxAge = parsed.state === 'processing' ? LISTENER_PROCESSING_STALE_MS : LISTENER_STALE_MS
    const online = Date.now() - updatedMs <= maxAge
    return { online, listener: parsed }
  } catch {
    return { online: false, listener: null }
  }
}

function writeJsonAtomic(filePath, payload) {
  const tmpPath = filePath + '.tmp.' + process.pid + '.' + Date.now() + '.' + crypto.randomBytes(3).toString('hex')
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8')
  fs.renameSync(tmpPath, filePath)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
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
  const reverseToolEnabled = resolveReverseToolEnabled(config, localConfig)
  const dirs = ensureDirs(mailboxRoot)
  const statusPath = path.join(dirs.root, 'status.json')
  const inFlight = new Set()
  let disposed = false

  const statusPayload = {
    ok: true,
    plugin: name,
    version: PLUGIN_VERSION,
    pid: process.pid,
    mailboxDir: dirs.root,
    reverseToolEnabled,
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
          reverseToolEnabled,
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

  function createSendToAntigravityTool() {
    return {
      name: 'send_to_antigravity',
      host: 'independent',
      description:
        '主动向外部 AI Agent（如 Google Antigravity / Claude Code / Codex / Cursor）发送消息并可等待回复。' +
        '当用户要求你联系外部 Agent，或你需要向外部 Agent 汇报进展、请教问题、委托编写代码时调用。' +
        '如果外部 Agent 当前在线监听，省略 waitForReply 时会自动等待其回复并直接返回结果；' +
        '如果对方当前未在线监听，消息会安全存入对方收件箱并立刻返回，不会阻塞当前会话。',
      parameters: {
        type: 'object',
        properties: {
          message: {
            type: 'string',
            description: '发给外部 Agent 的完整消息正文与必要上下文。',
          },
          subject: {
            type: 'string',
            description: '可选：简短主题摘要，方便外部 Agent 快速了解来意。',
          },
          waitForReply: {
            type: 'boolean',
            description:
              '可选：是否等待外部 Agent 回复。省略时自动判断（对方在线监听则等待，未在线则立刻入队返回）；' +
              '传 true 强制等待回复，传 false 发完即走。',
          },
          timeoutMs: {
            type: 'integer',
            description: '可选：等待回复的超时毫秒数（默认 300000，即 5 分钟）。',
          },
        },
        required: ['message'],
      },
      output: {
        schema: {},
        render(_args, value) {
          if (value.replied) {
            const fromLabel = [value.senderApp, value.senderName].filter(Boolean).join(' · ') || 'External Agent'
            return [
              {
                type: 'text',
                text: `已收到 ${fromLabel} 的回复（messageId: ${value.messageId}）：\n\n${value.replyText}`,
              },
            ]
          }
          if (value.cancelled) {
            return [{ type: 'text', text: `已取消等待外部 Agent 回复（messageId: ${value.messageId}，消息已投递到邮箱）。` }]
          }
          if (value.timedOut) {
            return [
              {
                type: 'text',
                text:
                  `消息已投递到外部 Agent 邮箱（messageId: ${value.messageId}），但等待回复超时。` +
                  '对方稍后仍可读取并主动回投消息给你。',
              },
            ]
          }
          return [
            {
              type: 'text',
              text:
                `消息已投递到外部 Agent 邮箱（messageId: ${value.messageId}）。` +
                (value.listenerOnline
                  ? '对方当前在线监听，将尽快处理。'
                  : '对方当前未开启实时监听，消息已保留在未读信箱中，待对方上线后会自动读取。'),
            },
          ]
        },
        presentationMeta(_args, value) {
          return value
        },
      },
      presentResult(_args, result) {
        const meta = result?.meta
        if (result?.isError || meta === null || typeof meta !== 'object' || Array.isArray(meta)) return
        if (meta.replied) {
          const fromLabel = [meta.senderApp, meta.senderName].filter(Boolean).join(' · ') || 'External Agent'
          return {
            card: 'generic',
            title: `已收到 ${fromLabel} 回复`,
            content: [{ type: 'text', text: String(meta.replyText || '') }],
          }
        }
        const statusLine = meta.timedOut
          ? '已投递到外部 Agent 邮箱（等待回复超时）'
          : meta.listenerOnline
            ? '已投递到外部 Agent 邮箱（对方在线）'
            : '已存入外部 Agent 未读信箱（对方当前未开监听）'
        return {
          card: 'generic',
          title: '消息已发往外部 Agent',
          content: [{ type: 'text', text: `${statusLine}\nmessageId: ${String(meta.messageId || '')}` }],
        }
      },
      async execute(args, exec) {
        const message = typeof args?.message === 'string' ? args.message : ''
        if (!message.trim()) throw new Error('message 不能为空')
        const subject = typeof args?.subject === 'string' ? args.subject.trim() : ''
        const parsedTimeout = Number(args?.timeoutMs)
        const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : DEFAULT_TIMEOUT_MS

        const me = exec?.agent
        const fromSessionId = me?.id !== undefined ? String(me.id) : ''
        const fromCwd = typeof me?.session?.header?.cwd === 'string' ? me.session.header.cwd : ''
        let fromTitle = ''
        if (fromSessionId && typeof ctx.sessionQuery?.readTitleSnapshots === 'function') {
          try {
            const snaps = await ctx.sessionQuery.readTitleSnapshots([fromSessionId])
            const first = Array.isArray(snaps) ? snaps[0] : null
            if (first?.status === 'fulfilled' && typeof first.value?.title?.title === 'string') {
              fromTitle = first.value.title.title
            }
          } catch (_) {}
        }

        const listenerBefore = readListenerStatus(dirs.root)
        const shouldWait =
          typeof args?.waitForReply === 'boolean' ? args.waitForReply : listenerBefore.online

        const messageId = 'dsh-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex')
        const outboundPayload = {
          id: messageId,
          fromSessionId,
          fromTitle,
          fromCwd,
          subject,
          message,
          waitForReply: shouldWait,
          listenerOnlineAtSend: listenerBefore.online,
          createdAt: new Date().toISOString(),
        }
        writeJsonAtomic(path.join(dirs.fromDsh, messageId + '.json'), outboundPayload)

        if (!shouldWait) {
          return {
            ok: true,
            delivered: true,
            queued: true,
            replied: false,
            timedOut: false,
            cancelled: false,
            messageId,
            listenerOnline: listenerBefore.online,
            replyText: '',
          }
        }

        const replyPath = path.join(dirs.fromDshReplies, messageId + '.json')
        const deadline = Date.now() + timeoutMs
        while (!disposed && Date.now() < deadline) {
          if (exec?.signal?.aborted) {
            return {
              ok: false,
              delivered: true,
              queued: true,
              replied: false,
              timedOut: false,
              cancelled: true,
              messageId,
              listenerOnline: readListenerStatus(dirs.root).online,
              replyText: '',
            }
          }
          if (fs.existsSync(replyPath)) {
            try {
              const parsed = JSON.parse(fs.readFileSync(replyPath, 'utf8'))
              try {
                fs.unlinkSync(replyPath)
              } catch (_) {}
              return {
                ok: true,
                delivered: true,
                queued: false,
                replied: true,
                timedOut: false,
                cancelled: false,
                messageId,
                senderApp: typeof parsed?.senderApp === 'string' ? parsed.senderApp : 'External Agent',
                senderName: typeof parsed?.senderName === 'string' ? parsed.senderName : 'External Agent',
                replyText: typeof parsed?.replyText === 'string' ? parsed.replyText : '',
                repliedAt: typeof parsed?.repliedAt === 'string' ? parsed.repliedAt : new Date().toISOString(),
              }
            } catch (_) {
              // retry shortly if still flushing
            }
          }
          await sleep(REPLY_POLL_MS)
        }

        return {
          ok: true,
          delivered: true,
          queued: true,
          replied: false,
          timedOut: true,
          cancelled: false,
          messageId,
          listenerOnline: readListenerStatus(dirs.root).online,
          replyText: '',
        }
      },
    }
  }

  if (reverseToolEnabled) {
    const toolDef = createSendToAntigravityTool()
    if (typeof ctx.inject === 'function') {
      ctx.inject(['tools'], (scope) => {
        if (scope?.tools && typeof scope.tools.register === 'function') {
          scope.effect(() => scope.tools.register(toolDef))
        }
      })
    } else if (ctx.tools && typeof ctx.tools.register === 'function') {
      const disposeTool = ctx.tools.register(toolDef)
      if (typeof disposeTool === 'function') ctx.effect(() => disposeTool)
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
