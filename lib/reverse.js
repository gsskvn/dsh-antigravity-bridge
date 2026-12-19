import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {
  DEFAULT_TIMEOUT_MS,
  REPLY_POLL_MS,
  ensureDirs,
  formatCardPreview,
  readListenerStatus,
  readLocalConfig,
  resolveMailboxDir,
  resolveReverseToolEnabled,
  sleep,
  writeJsonAtomic,
} from './shared.js'

export const name = 'dsh-antigravity-bridge-reverse'
export const inject = ['tools', 'sessionQuery']

export function createSendToAntigravityTool({ ctx, dirs, isDisposed }) {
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
                : '对方当前未开启实时监听，消息已安全存入未读信箱。' +
                  '说明：因 Antigravity 等外部客户端的安全机制，暂不支持由 DSH 直接向已有会话发起对话；' +
                  '如需实时双向通话，请在外部 Agent 对话框发送「开启 DSH 监听」（每次重启外部软件后需重新开启一次），或让外部 Agent 执行 inbox 查收本条消息。'),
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
      const sentPreview = formatCardPreview(meta.sentMessage)
      const subjectSuffix = meta.subject ? `（${meta.subject}）` : ''
      const sentSection = sentPreview ? `📤 发往外部 Agent${subjectSuffix}：\n${sentPreview}\n\n` : ''
      if (meta.replied) {
        const fromLabel = [meta.senderApp, meta.senderName].filter(Boolean).join(' · ') || 'External Agent'
        return {
          card: 'generic',
          title: `已收到 ${fromLabel} 回复`,
          content: [{ type: 'text', text: `${sentSection}📥 ${fromLabel} 回复：\n${String(meta.replyText || '')}` }],
        }
      }
      const statusLine = meta.timedOut
        ? '已投递到外部 Agent 邮箱（等待回复超时）'
        : meta.listenerOnline
          ? '🟢 已投递到外部 Agent 邮箱（对方实时监听在线）'
          : '📭 已存入外部 Agent 未读信箱（对方当前未开实时监听）'
      const offlineTip =
        !meta.listenerOnline && !meta.timedOut
          ? '\n\n💡 提示：因 Antigravity 等外部客户端的安全限制，暂不支持 DSH 直接向已有会话强行发起对话。如需实时双向通话，请在外部 Agent 聊天框说一句「开启 DSH 监听」（每次重启外部软件后需重新开启一次）；未开启时消息不会丢失，说「查收 DSH 信箱」即可读取。'
          : ''
      return {
        card: 'generic',
        title: '消息已发往外部 Agent',
        content: [
          { type: 'text', text: `${sentSection}${statusLine}\nmessageId: ${String(meta.messageId || '')}${offlineTip}` },
        ],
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
          subject,
          sentMessage: message,
          listenerOnline: listenerBefore.online,
          replyText: '',
        }
      }

      const replyPath = path.join(dirs.fromDshReplies, messageId + '.json')
      const deadline = Date.now() + timeoutMs
      while (!isDisposed() && Date.now() < deadline) {
        if (exec?.signal?.aborted) {
          return {
            ok: false,
            delivered: true,
            queued: true,
            replied: false,
            timedOut: false,
            cancelled: true,
            messageId,
            subject,
            sentMessage: message,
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
              subject,
              sentMessage: message,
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
        subject,
        sentMessage: message,
        listenerOnline: readListenerStatus(dirs.root).online,
        replyText: '',
      }
    },
  }
}

export function apply(ctx, config) {
  const localConfig = readLocalConfig()
  if (!resolveReverseToolEnabled(config, localConfig)) return

  const mailboxRoot = resolveMailboxDir(config, localConfig)
  const dirs = ensureDirs(mailboxRoot)
  let disposed = false

  const toolDef = createSendToAntigravityTool({
    ctx,
    dirs,
    isDisposed: () => disposed,
  })

  if (ctx.tools && typeof ctx.tools.register === 'function') {
    ctx.effect(() => {
      const disposeTool = ctx.tools.register(toolDef)
      return () => {
        disposed = true
        if (typeof disposeTool === 'function') disposeTool()
      }
    })
  } else {
    ctx.effect(() => () => {
      disposed = true
    })
  }
}
