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

Options:
  --sender <name>                   Sender display name (env: DSH_BRIDGE_SENDER)
  --from <app>                      Sender app label (env: DSH_BRIDGE_FROM, default: Google Antigravity)
  --mode <followup|inject|steer>    Delivery mode (default: followup)
  --no-wait                         Return immediately after enqueueing without waiting for reply
  --message-id <id>                 Wait by messageId (useful for "wait" when turn was still queued)
  --timeout <ms>                    Wait timeout in milliseconds (default: 300000)
  --limit <n>                       Message count for "recent" (default: 10, max: 50)
  --dir <path>                      Override mailbox directory (env: DSH_ANTIGRAVITY_BRIDGE_DIR)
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
const STATUS_FILE = path.join(MAILBOX_DIR, 'status.json')

fs.mkdirSync(INBOX_DIR, { recursive: true })
fs.mkdirSync(OUTBOX_DIR, { recursive: true })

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
    `Timed out waiting for DSH bridge response in ${MAILBOX_DIR}. Make sure DSH Desktop/Web is running with dsh-antigravity-bridge loaded.`,
  )
}

if (cmd === 'status') {
  if (!fs.existsSync(STATUS_FILE)) {
    console.log(JSON.stringify({ ok: false, mailboxDir: MAILBOX_DIR, error: 'status.json not found' }, null, 2))
    process.exit(1)
  }
  console.log(fs.readFileSync(STATUS_FILE, 'utf8'))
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

console.error('Unknown command:', cmd)
printHelp()
process.exit(1)
