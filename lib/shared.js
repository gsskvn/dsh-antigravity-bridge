import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const LOCAL_CONFIG_PATH = path.join(PLUGIN_ROOT, 'bridge.local.json')
export const PLUGIN_VERSION = '2.2.0'
export const POLL_INTERVAL_MS = 250
export const REPLY_POLL_MS = 400
export const DEFAULT_TIMEOUT_MS = 300_000
export const LISTENER_STALE_MS = 20_000
export const LISTENER_PROCESSING_STALE_MS = 90_000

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
  if (typeof process.env.DSH_MULTI_AGENT_BRIDGE_DIR === 'string' && process.env.DSH_MULTI_AGENT_BRIDGE_DIR.trim()) {
    return path.resolve(process.env.DSH_MULTI_AGENT_BRIDGE_DIR.trim())
  }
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
  const envVal = process.env.DSH_MULTI_AGENT_BRIDGE_REVERSE ?? process.env.DSH_ANTIGRAVITY_BRIDGE_REVERSE
  if (typeof envVal === 'string' && envVal.trim()) {
    const normalized = envVal.trim().toLowerCase()
    if (normalized === '0' || normalized === 'false' || normalized === 'off') return false
    if (normalized === '1' || normalized === 'true' || normalized === 'on') return true
  }
  if (typeof config?.enableReverseTool === 'boolean') return config.enableReverseTool
  if (typeof localConfig?.enableReverseTool === 'boolean') return localConfig.enableReverseTool
  return true
}

export function resolvePeerToolsEnabled(config, localConfig = readLocalConfig()) {
  const envVal = process.env.DSH_MULTI_AGENT_BRIDGE_PEER ?? process.env.DSH_ANTIGRAVITY_BRIDGE_PEER
  if (typeof envVal === 'string' && envVal.trim()) {
    const normalized = envVal.trim().toLowerCase()
    if (normalized === '0' || normalized === 'false' || normalized === 'off') return false
    if (normalized === '1' || normalized === 'true' || normalized === 'on') return true
  }
  if (typeof config?.enablePeerTools === 'boolean') return config.enablePeerTools
  if (typeof localConfig?.enablePeerTools === 'boolean') return localConfig.enablePeerTools
  return true
}

export function ensureDirs(root) {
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

export function writeJsonAtomic(filePath, payload) {
  const tmpPath = filePath + '.tmp.' + process.pid + '.' + Date.now() + '.' + crypto.randomBytes(3).toString('hex')
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8')
  fs.renameSync(tmpPath, filePath)
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function formatCardPreview(text, maxChars = 360) {
  const clean = String(text || '').trim()
  if (!clean) return ''
  if (clean.length <= maxChars) return clean
  return clean.slice(0, maxChars).trimEnd() + `…（共 ${clean.length} 字）`
}

export function readListenerStatus(root) {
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
