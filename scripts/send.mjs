#!/usr/bin/env node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LOCAL_CONFIG_PATH = path.join(PLUGIN_ROOT, 'bridge.local.json')
const DEFAULT_TIMEOUT_MS = 300_000

function readLocalConfig() {
  try {
    if (!fs.existsSync(LOCAL_CONFIG_PATH)) return {}
    const parsed = JSON.parse(fs.readFileSync(LOCAL_CONFIG_PATH, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function parseArgs(argv) {
  const flags = {}
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--no-wait') {
      flags.waitForReply = false
    } else if (arg === '-h' || arg === '--help') {
      flags.help = true
    } else if (
      arg === '--dir' ||
      arg === '--sender' ||
      arg === '--from' ||
      arg === '--mode' ||
      arg === '--timeout' ||
      arg === '--limit' ||
      arg === '--message-id'
    ) {
      flags[arg.slice(2)] = argv[++i]
    } else {
      positional.push(arg)
    }
  }
  return { flags, positional }
}

function resolveMailboxDir(flagDir, localConfig) {
  if (flagDir && flagDir.trim()) return path.resolve(flagDir.trim())
  if (process.env.DSH_MULTI_AGENT_BRIDGE_DIR?.trim()) {
    return path.resolve(process.env.DSH_MULTI_AGENT_BRIDGE_DIR.trim())
  }
  if (process.env.DSH_ANTIGRAVITY_BRIDGE_DIR?.trim()) {
    return path.resolve(process.env.DSH_ANTIGRAVITY_BRIDGE_DIR.trim())
  }
  if (typeof localConfig.mailboxDir === 'string' && localConfig.mailboxDir.trim()) {
    return path.resolve(localConfig.mailboxDir.trim())
  }
  const dshHome = process.env.DSH_HOME?.trim()
    ? path.resolve(process.env.DSH_HOME.trim())
    : path.join(os.homedir(), '.dsh')
  return path.join(dshHome, 'antigravity-bridge')
}

function printHelp() {
  console.log(`Usage: node scripts/send.mjs <command> [options]

Commands:
  status                            Read bridge status.json
  ping                              Check live connectivity with DSH Desktop/Web
  list                              List active (non-archived, non-subagent) DSH sessions
  recent <sessionId>                Read recent messages from a session
  send <sessionId> <message>        Deliver a relay message and wait for the reply
  wait <sessionId> <turn>           Wait for an in-progress turn to finish and return its full reply
  inbox                             List unread messages sent proactively by DSH agents
  listen                            Wait until a DSH agent sends a message via send_to_antigravity
  reply <messageId> <message>       Send a reply back to a waiting DSH send_to_antigravity tool call
  ack <messageId>                   Archive an unread DSH message without sending a tool reply

Options:
  --sender <name>                   Sender display name (env: DSH_BRIDGE_SENDER)
  --from <app>                      Sender app label (env: DSH_BRIDGE_FROM, default: Google Antigravity)
  --mode <followup|inject|steer>    Delivery mode (default: followup)
  --no-wait                         Return immediately after enqueueing without waiting for reply
  --message-id <id>                 Wait by messageId (useful for "wait" when turn was still queued)
  --timeout <ms>                    Wait timeout in milliseconds (default: 300000; 0 = no limit for listen)
  --limit <n>                       Message count for "recent" (default: 10, max: 50)
  --dir <path>                      Override mailbox directory (env: DSH_MULTI_AGENT_BRIDGE_DIR)
  -h, --help                        Show this help`)
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

const localConfig = readLocalConfig()
const { flags, positional } = parseArgs(process.argv.slice(2))
const [cmd, ...rest] = positional

if (flags.help || !cmd) {
  printHelp()
  process.exit(flags.help ? 0 : 1)
}

const MAILBOX_DIR = resolveMailboxDir(flags.dir, localConfig)
const INBOX_DIR = path.join(MAILBOX_DIR, 'inbox')
const OUTBOX_DIR = path.join(MAILBOX_DIR, 'outbox')
const FROM_DSH_DIR = path.join(MAILBOX_DIR, 'from-dsh')
const FROM_DSH_ARCHIVE_DIR = path.join(MAILBOX_DIR, 'from-dsh-archive')
const FROM_DSH_REPLIES_DIR = path.join(MAILBOX_DIR, 'from-dsh-replies')
const STATUS_FILE = path.join(MAILBOX_DIR, 'status.json')
const LISTENER_FILE = path.join(MAILBOX_DIR, 'listener.json')

fs.mkdirSync(INBOX_DIR, { recursive: true })
fs.mkdirSync(OUTBOX_DIR, { recursive: true })
fs.mkdirSync(FROM_DSH_DIR, { recursive: true })
fs.mkdirSync(FROM_DSH_ARCHIVE_DIR, { recursive: true })
fs.mkdirSync(FROM_DSH_REPLIES_DIR, { recursive: true })

function writeJsonAtomic(filePath, payload) {
  const tmpPath = filePath + '.tmp.' + process.pid + '.' + Date.now() + '.' + crypto.randomBytes(3).toString('hex')
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8')
  fs.renameSync(tmpPath, filePath)
}

function assertSafeId(id, label = 'messageId') {
  const value = String(id || '').trim()
  if (!value || !/^[A-Za-z0-9._-]+$/.test(value) || value.includes('..')) {
    console.error(`Invalid ${label}:`, id)
    process.exit(1)
  }
  return value
}

function readPendingFromDsh() {
  let files = []
  try {
    files = fs.readdirSync(FROM_DSH_DIR)
  } catch {
    return []
  }
  const messages = []
  for (const f of files) {
    if (!f.endsWith('.json') || f.includes('.tmp')) continue
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(FROM_DSH_DIR, f), 'utf8'))
      if (parsed && typeof parsed === 'object') messages.push(parsed)
    } catch {
      // skip partially written files
    }
  }
  messages.sort((a, b) => String(a.createdAt || a.id || '').localeCompare(String(b.createdAt || b.id || '')))
  return messages
}

function archiveFromDshMessage(messageId) {
  const src = path.join(FROM_DSH_DIR, messageId + '.json')
  const dst = path.join(FROM_DSH_ARCHIVE_DIR, messageId + '.json')
  if (!fs.existsSync(src)) return false
  try {
    fs.renameSync(src, dst)
    return true
  } catch {
    return false
  }
}

async function rpc(payload, timeoutMs = 15000) {
  const id = 'req-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex')
  const tmpPath = path.join(INBOX_DIR, id + '.tmp')
  const reqPath = path.join(INBOX_DIR, id + '.json')
  const resPath = path.join(OUTBOX_DIR, id + '.json')

  fs.writeFileSync(tmpPath, JSON.stringify({ id, ...payload }, null, 2), 'utf8')
  fs.renameSync(tmpPath, reqPath)

  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (fs.existsSync(resPath)) {
      const raw = fs.readFileSync(resPath, 'utf8')
      try {
        const parsed = JSON.parse(raw)
        fs.unlinkSync(resPath)
        return parsed
      } catch {
        // retry shortly if still flushing
      }
    }
    await sleep(200)
  }
  throw new Error(
    `Timed out waiting for DSH bridge response in ${MAILBOX_DIR}. Make sure DSH Desktop/Web is running with dsh-multi-agent-bridge loaded.`,
  )
}

function readListenerOnline() {
  try {
    if (!fs.existsSync(LISTENER_FILE)) return { online: false, listener: null }
    const parsed = JSON.parse(fs.readFileSync(LISTENER_FILE, 'utf8'))
    if (!parsed || typeof parsed !== 'object') return { online: false, listener: null }
    const updatedMs = Date.parse(parsed.updatedAt || parsed.startedAt || '')
    if (!Number.isFinite(updatedMs)) return { online: false, listener: parsed }
    const maxAge = parsed.state === 'processing' ? 90_000 : 20_000
    return { online: Date.now() - updatedMs <= maxAge, listener: parsed }
  } catch {
    return { online: false, listener: null }
  }
}

if (cmd === 'status') {
  const pending = readPendingFromDsh()
  const listenerState = readListenerOnline()
  if (!fs.existsSync(STATUS_FILE)) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          mailboxDir: MAILBOX_DIR,
          listenerOnline: listenerState.online,
          unreadFromDsh: pending.length,
          error: 'status.json not found',
        },
        null,
        2,
      ),
    )
    process.exit(1)
  }
  let base = {}
  try {
    base = JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8'))
  } catch {
    console.log(fs.readFileSync(STATUS_FILE, 'utf8'))
    process.exit(0)
  }
  const out = {
    ...base,
    listenerOnline: listenerState.online,
    listenerState: listenerState.online ? (listenerState.listener?.state || 'listening') : 'offline',
    unreadFromDsh: pending.length,
  }
  if (!listenerState.online) {
    out.hint = 'Real-time listener is OFF. Run `node scripts/send.mjs listen` (or tell your agent "开启 DSH 监听") for real-time two-way replies from DSH.'
  }
  console.log(JSON.stringify(out, null, 2))
  process.exit(0)
}

if (cmd === 'ping') {
  const res = await rpc({ action: 'ping' }, 10000)
  console.log(JSON.stringify(res, null, 2))
  process.exit(res.ok ? 0 : 1)
}

if (cmd === 'list') {
  const res = await rpc({ action: 'list_sessions' }, 15000)
  console.log(JSON.stringify(res, null, 2))
  process.exit(res.ok ? 0 : 1)
}

if (cmd === 'recent') {
  const sessionId = rest[0]
  if (!sessionId) {
    console.error('Usage: node scripts/send.mjs recent <sessionId> [--limit 10]')
    process.exit(1)
  }
  const limit = flags.limit ? Number(flags.limit) : 10
  const res = await rpc({ action: 'read_recent', sessionId, limit }, 15000)
  console.log(JSON.stringify(res, null, 2))
  process.exit(res.ok ? 0 : 1)
}

if (cmd === 'send') {
  const sessionId = rest[0]
  const text = rest.slice(1).join(' ')
  if (!sessionId || !text) {
    console.error('Usage: node scripts/send.mjs send <sessionId> <message> [options]')
    process.exit(1)
  }
  const parsedTimeout = flags.timeout ? Number(flags.timeout) : DEFAULT_TIMEOUT_MS
  const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : DEFAULT_TIMEOUT_MS
  const waitForReply = flags.waitForReply !== false
  const senderName =
    flags.sender || process.env.DSH_BRIDGE_SENDER || localConfig.senderName || 'Antigravity Agent'
  const senderApp =
    flags.from || process.env.DSH_BRIDGE_FROM || localConfig.senderApp || 'Google Antigravity'
  const mode = flags.mode || 'followup'

  const res = await rpc(
    {
      action: 'send_message',
      sessionId,
      text,
      senderName,
      senderApp,
      mode,
      waitForReply,
      timeoutMs,
    },
    waitForReply ? timeoutMs + 10000 : 15000,
  )
  console.log(JSON.stringify(res, null, 2))
  process.exit(res.ok ? 0 : 1)
}

if (cmd === 'wait') {
  const sessionId = rest[0]
  const turnArg = rest[1]
  const messageId = flags['message-id'] ? String(flags['message-id']).trim() : ''
  if (!sessionId || (!turnArg && !messageId)) {
    console.error(
      'Usage: node scripts/send.mjs wait <sessionId> <turn> [--timeout 300000]\n' +
        '   or: node scripts/send.mjs wait <sessionId> --message-id <messageId> [--timeout 300000]',
    )
    process.exit(1)
  }
  const parsedTimeout = flags.timeout ? Number(flags.timeout) : DEFAULT_TIMEOUT_MS
  const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : DEFAULT_TIMEOUT_MS
  const payload = { action: 'wait_turn', sessionId, timeoutMs }
  if (turnArg !== undefined && turnArg !== '') {
    const parsedTurn = Number(turnArg)
    if (!Number.isSafeInteger(parsedTurn) || parsedTurn < 0) {
      console.error('Invalid turn number:', turnArg)
      process.exit(1)
    }
    payload.turn = parsedTurn
  }
  if (messageId) payload.messageId = messageId

  const res = await rpc(payload, timeoutMs + 10000)
  console.log(JSON.stringify(res, null, 2))
  process.exit(res.ok ? 0 : 1)
}

if (cmd === 'inbox') {
  const messages = readPendingFromDsh()
  console.log(
    JSON.stringify(
      {
        ok: true,
        mailboxDir: MAILBOX_DIR,
        count: messages.length,
        messages,
      },
      null,
      2,
    ),
  )
  process.exit(0)
}

if (cmd === 'listen') {
  const senderName =
    flags.sender || process.env.DSH_BRIDGE_SENDER || localConfig.senderName || 'Antigravity Agent'
  const senderApp =
    flags.from || process.env.DSH_BRIDGE_FROM || localConfig.senderApp || 'Google Antigravity'
  const rawTimeout = flags.timeout !== undefined ? Number(flags.timeout) : 0
  const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 0
  const startedAt = new Date().toISOString()

  const writeListener = (state) => {
    try {
      writeJsonAtomic(LISTENER_FILE, {
        pid: process.pid,
        state,
        senderApp,
        senderName,
        startedAt,
        updatedAt: new Date().toISOString(),
      })
    } catch {}
  }

  const removeListener = () => {
    try {
      if (fs.existsSync(LISTENER_FILE)) fs.unlinkSync(LISTENER_FILE)
    } catch {}
  }

  writeListener('listening')

  const initial = readPendingFromDsh()
  if (initial.length > 0) {
    writeListener('processing')
    console.log(
      JSON.stringify(
        {
          ok: true,
          event: 'message',
          mailboxDir: MAILBOX_DIR,
          count: initial.length,
          messages: initial,
        },
        null,
        2,
      ),
    )
    process.exit(0)
  }

  let finished = false
  let watcher = null
  const heartbeat = setInterval(() => writeListener('listening'), 5000)
  let pollTimer = null
  let timeoutTimer = null

  const cleanup = (keepProcessingState) => {
    if (finished) return
    finished = true
    clearInterval(heartbeat)
    if (pollTimer) clearInterval(pollTimer)
    if (timeoutTimer) clearTimeout(timeoutTimer)
    try {
      watcher?.close()
    } catch {}
    if (keepProcessingState) writeListener('processing')
    else removeListener()
  }

  const checkNow = () => {
    if (finished) return
    const pending = readPendingFromDsh()
    if (pending.length > 0) {
      cleanup(true)
      console.log(
        JSON.stringify(
          {
            ok: true,
            event: 'message',
            mailboxDir: MAILBOX_DIR,
            count: pending.length,
            messages: pending,
          },
          null,
          2,
        ),
      )
      process.exit(0)
    }
  }

  process.on('SIGINT', () => {
    cleanup(false)
    process.exit(0)
  })
  process.on('SIGTERM', () => {
    cleanup(false)
    process.exit(0)
  })

  try {
    watcher = fs.watch(FROM_DSH_DIR, () => checkNow())
  } catch {}
  pollTimer = setInterval(checkNow, 350)
  if (timeoutMs > 0) {
    timeoutTimer = setTimeout(() => {
      cleanup(false)
      console.log(
        JSON.stringify(
          {
            ok: true,
            event: 'timeout',
            mailboxDir: MAILBOX_DIR,
            count: 0,
            messages: [],
          },
          null,
          2,
        ),
      )
      process.exit(0)
    }, timeoutMs)
  }
  // Keep event loop alive until message arrives or signal/timeout triggers exit
  await new Promise(() => {})
}

if (cmd === 'reply') {
  const messageId = assertSafeId(rest[0], 'messageId')
  const replyText = rest.slice(1).join(' ')
  if (!replyText.trim()) {
    console.error('Usage: node scripts/send.mjs reply <messageId> <replyText> [--from <app>] [--sender <name>]')
    process.exit(1)
  }
  const senderName =
    flags.sender || process.env.DSH_BRIDGE_SENDER || localConfig.senderName || 'Antigravity Agent'
  const senderApp =
    flags.from || process.env.DSH_BRIDGE_FROM || localConfig.senderApp || 'Google Antigravity'

  let original = null
  for (const candidate of [
    path.join(FROM_DSH_DIR, messageId + '.json'),
    path.join(FROM_DSH_ARCHIVE_DIR, messageId + '.json'),
  ]) {
    if (fs.existsSync(candidate)) {
      try {
        original = JSON.parse(fs.readFileSync(candidate, 'utf8'))
        break
      } catch {}
    }
  }

  const repliedAt = new Date().toISOString()
  writeJsonAtomic(path.join(FROM_DSH_REPLIES_DIR, messageId + '.json'), {
    id: messageId,
    ok: true,
    senderApp,
    senderName,
    replyText,
    repliedAt,
  })
  const archived = archiveFromDshMessage(messageId)

  const out = {
    ok: true,
    messageId,
    fromSessionId: original?.fromSessionId || '',
    fromTitle: original?.fromTitle || '',
    originalWaitedForReply: original?.waitForReply ?? null,
    archived,
    repliedAt,
  }
  if (original && original.waitForReply === false && original.fromSessionId) {
    out.note = `Original DSH message did not wait for a tool reply; also run "node scripts/send.mjs send ${original.fromSessionId} <reply>" if you want to wake that DSH session.`
  }
  console.log(JSON.stringify(out, null, 2))
  process.exit(0)
}

if (cmd === 'ack') {
  const messageId = assertSafeId(rest[0], 'messageId')
  const archived = archiveFromDshMessage(messageId)
  console.log(JSON.stringify({ ok: true, messageId, archived }, null, 2))
  process.exit(0)
}

console.error('Unknown command:', cmd)
printHelp()
process.exit(1)
