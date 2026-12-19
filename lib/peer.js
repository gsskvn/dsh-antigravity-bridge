import { DEFAULT_TIMEOUT_MS, formatCardPreview, readLocalConfig, resolvePeerToolsEnabled } from './shared.js'
import {
  createFrozenUserMessage,
  findActiveTurnNumber,
  getArchivedIds,
  isSubagentSession,
  listIndependentSessions,
  readRecentSessionMessages,
  resolveSessionTitle,
  resolveTargetAgent,
  waitForSessionTurn,
  waitForTurnReply,
} from './dsh-core.js'

export const name = 'dsh-multi-agent-bridge-peer'
export const inject = ['tools', 'agents', 'sessionQuery']

export const DEFAULT_PAIR_RATE_LIMIT = 12
export const DEFAULT_PAIR_WINDOW_MS = 60_000

const VALID_MODES = new Set(['followup', 'inject', 'steer'])

export function createWaitGraph() {
  // edges: waiterId -> Map<targetId, refCount>
  const edges = new Map()

  function wouldCreateCycle(fromId, toId) {
    const src = String(fromId || '').trim()
    const dst = String(toId || '').trim()
    if (!src || !dst) return false
    if (src === dst) return true
    const visited = new Set([dst])
    const queue = [dst]
    while (queue.length > 0) {
      const cur = queue.shift()
      const nextMap = edges.get(cur)
      if (!nextMap) continue
      for (const [nextId, count] of nextMap.entries()) {
        if (count <= 0) continue
        if (nextId === src) return true
        if (!visited.has(nextId)) {
          visited.add(nextId)
          queue.push(nextId)
        }
      }
    }
    return false
  }

  function beginWait(fromId, toId) {
    const src = String(fromId || '').trim()
    const dst = String(toId || '').trim()
    if (!src || !dst) return
    let nextMap = edges.get(src)
    if (!nextMap) {
      nextMap = new Map()
      edges.set(src, nextMap)
    }
    nextMap.set(dst, (nextMap.get(dst) || 0) + 1)
  }

  function endWait(fromId, toId) {
    const src = String(fromId || '').trim()
    const dst = String(toId || '').trim()
    if (!src || !dst) return
    const nextMap = edges.get(src)
    if (!nextMap) return
    const next = (nextMap.get(dst) || 0) - 1
    if (next <= 0) nextMap.delete(dst)
    else nextMap.set(dst, next)
    if (nextMap.size === 0) edges.delete(src)
  }

  return { wouldCreateCycle, beginWait, endWait }
}

export function createPairRateLimiter(
  maxPerWindow = DEFAULT_PAIR_RATE_LIMIT,
  windowMs = DEFAULT_PAIR_WINDOW_MS,
) {
  const buckets = new Map()

  function checkAndRecord(sessionA, sessionB, now = Date.now()) {
    const key = [String(sessionA || ''), String(sessionB || '')].sort().join('::')
    const cutoff = now - windowMs
    const prev = (buckets.get(key) || []).filter((ts) => ts > cutoff)
    if (prev.length >= maxPerWindow) {
      buckets.set(key, prev)
      const retryAfterSec = Math.max(1, Math.ceil((prev[0] + windowMs - now) / 1000))
      return { allowed: false, count: prev.length, maxPerWindow, retryAfterSec }
    }
    prev.push(now)
    buckets.set(key, prev)
    return { allowed: true, count: prev.length, maxPerWindow, retryAfterSec: 0 }
  }

  return { checkAndRecord }
}

function statusIcon(status) {
  if (status === 'running') return '🔵 运行中'
  if (status === 'idle') return '🟢 在线空闲'
  return '💤 离线（发消息可自动唤醒）'
}

function assertIndependentCaller(exec) {
  const me = exec?.agent
  if (isSubagentSession(me?.session?.header)) {
    throw new Error('真实子代理会话不允许使用 DSH 内部跨会话协作工具')
  }
  return me
}

export function createListSessionsTool({ ctx }) {
  return {
    name: 'dsh_list_sessions',
    host: 'independent',
    description:
      '列出当前 DSH 内所有可互相通信的独立会话（自动排除归档会话和真实子代理，包含离线会话）。' +
      '支持按标题、工作目录或 ID 关键词筛选。若用户在输入框用 @ 引用了某个会话，可直接用引用里的 sessionId 调 dsh_message_session，无需先枚举。',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: '可选：按会话标题、工作目录或 ID 模糊筛选。',
        },
        includeSelf: {
          type: 'boolean',
          description: '可选：是否在结果中包含当前会话本身（默认 false）。',
        },
      },
      required: [],
    },
    output: {
      schema: {},
      render(_args, value) {
        const list = Array.isArray(value?.sessions) ? value.sessions : []
        if (list.length === 0) {
          return [{ type: 'text', text: value?.query ? `未找到匹配「${value.query}」的可协作 DSH 会话。` : '当前没有其他可协作的独立 DSH 会话。' }]
        }
        const lines = list.map(
          (s) => `- ${s.title} | id: ${s.id} | 状态: ${s.status}${s.cwd ? ` | 目录: ${s.cwd}` : ''}${s.isSelf ? ' (本会话)' : ''}`,
        )
        return [{ type: 'text', text: `共找到 ${list.length} 个可协作的 DSH 会话：\n${lines.join('\n')}` }]
      },
      presentationMeta(_args, value) {
        return value
      },
    },
    presentResult(_args, result) {
      const meta = result?.meta
      if (result?.isError || !meta || typeof meta !== 'object') return
      const list = Array.isArray(meta.sessions) ? meta.sessions : []
      const body =
        list.length === 0
          ? meta.query
            ? `未找到匹配「${meta.query}」的 DSH 会话`
            : '暂无其他可协作的独立会话'
          : list
              .map((s) => `• ${s.title}（${statusIcon(s.status)}）\n  ID: ${s.id}${s.cwd ? ` · ${s.cwd}` : ''}`)
              .join('\n')
      return {
        card: 'generic',
        title: `DSH 可协作会话（${list.length} 个）`,
        content: [{ type: 'text', text: body }],
      }
    },
    async execute(args, exec) {
      const me = assertIndependentCaller(exec)
      const selfId = me?.id !== undefined ? String(me.id) : ''
      const query = typeof args?.query === 'string' ? args.query.trim() : ''
      const includeSelf = args?.includeSelf === true
      const rows = await listIndependentSessions(ctx, {
        query,
        excludeSessionId: includeSelf ? '' : selfId,
      })
      const sessions = rows.map((r) => ({ ...r, ...(r.id === selfId ? { isSelf: true } : {}) }))
      return { ok: true, count: sessions.length, query, sessions }
    },
  }
}

export function createMessageSessionTool({ ctx, waitGraph, rateLimiter, isDisposed }) {
  return {
    name: 'dsh_message_session',
    host: 'independent',
    description:
      '向 DSH 内另一个独立会话发送消息。默认像“打电话”一样同步等待对方完成这一轮并直接拿回对方完整回复正文（无需对方再调工具反向发送）；' +
      '若只需转告一声或派发耗时后台长任务，可传 waitForReply: false 异步投递立刻返回。' +
      '支持离线会话自动唤醒，并内置防循环死锁保护与每对会话限流保护。',
    parameters: {
      type: 'object',
      properties: {
        sessionId: {
          type: 'string',
          description: '目标 DSH 会话 ID（来自 dsh_list_sessions 或用户 @ 会话引用）。',
        },
        message: {
          type: 'string',
          description: '要发给目标会话的完整消息内容与必要背景。',
        },
        mode: {
          type: 'string',
          enum: ['followup', 'inject', 'steer'],
          description:
            '可选：投递方式。默认 followup（新起独立一轮，离线自动唤醒）；' +
            'inject（仅目标运行中可用，静默补充上下文不打断）；steer（仅目标运行中可用，立即介入调整方向）。',
        },
        waitForReply: {
          type: 'boolean',
          description:
            '可选：是否等待对方完成回复并直接返回正文。mode 为 followup 时默认 true（拿回完整回复）；' +
            'mode 为 inject/steer 时默认 false；派后台长任务或只需通知时请显式传 false。',
        },
        timeoutMs: {
          type: 'integer',
          description: '可选：同步等待回复的超时毫秒数（默认 300000，即 5 分钟）。',
        },
      },
      required: ['sessionId', 'message'],
    },
    output: {
      schema: {},
      render(_args, value) {
        const label = value.targetTitle ? `「${value.targetTitle}」(${value.sessionId})` : value.sessionId
        if (!value.waited) {
          return [
            {
              type: 'text',
              text:
                `已异步投递消息给 DSH 会话 ${label}（mode: ${value.mode}，messageId: ${value.messageId}）。` +
                '如需稍后查看对方回复，可调用 dsh_read_session（传 waitMessageId 或直接读最近消息）。',
            },
          ]
        }
        if (value.completed) {
          return [
            {
              type: 'text',
              text: `已收到 DSH 会话 ${label} 的回复（turn: ${value.turn ?? '-'}，messageId: ${value.messageId}）：\n\n${value.replyText || '(对方未输出正文文本)'}`,
            },
          ]
        }
        if (value.cancelled) {
          return [
            {
              type: 'text',
              text:
                `已取消等待 ${label} 的回复（消息已投递，turn: ${value.turn ?? '-'}，messageId: ${value.messageId}）。` +
                (value.replyText ? `\n\n已收到的部分内容：\n${value.replyText}` : ''),
            },
          ]
        }
        return [
          {
            type: 'text',
            text:
              `消息已投递给 ${label}，但等待本轮完成超时（turn: ${value.turn ?? '-'}，messageId: ${value.messageId}）。` +
              '对方仍在后台继续处理，可稍后调用 dsh_read_session 传入 waitTurn 或 waitMessageId 无缝续等完整回复。' +
              (value.replyText ? `\n\n超时前已产出的部分回复：\n${value.replyText}` : ''),
          },
        ]
      },
      presentationMeta(_args, value) {
        return value
      },
    },
    presentResult(_args, result) {
      const meta = result?.meta
      if (result?.isError || !meta || typeof meta !== 'object') return
      const label = meta.targetTitle || meta.sessionId || '目标会话'
      const sentPreview = formatCardPreview(meta.sentMessage)
      const sentSection = sentPreview ? `📤 发给「${label}」：\n${sentPreview}\n\n` : ''
      if (!meta.waited) {
        return {
          card: 'generic',
          title: `📨 已异步投递给 DSH 会话 · ${label}`,
          content: [
            {
              type: 'text',
              text: `${sentSection}模式：${meta.mode}（异步发完即走）· 目标状态：${meta.targetStatus || 'online'}\nmessageId: ${meta.messageId}`,
            },
          ],
        }
      }
      if (meta.completed) {
        return {
          card: 'generic',
          title: `💬 已收到 DSH 会话「${label}」回复`,
          content: [
            {
              type: 'text',
              text: `${sentSection}📥 「${label}」回复（第 ${meta.turn ?? '-'} 轮）：\n${String(meta.replyText || '(无正文回复)')}`,
            },
          ],
        }
      }
      const statusText = meta.cancelled
        ? `已取消等待（turn: ${meta.turn ?? '-'}，messageId: ${meta.messageId}）`
        : `⏱️ 等待回复超时（turn: ${meta.turn ?? '-'}，messageId: ${meta.messageId}），可用 dsh_read_session 续等`
      const extra = meta.replyText ? `\n\n📥 已收到的部分内容：\n${meta.replyText}` : ''
      return {
        card: 'generic',
        title: `DSH 内部会话协作 · ${label}`,
        content: [{ type: 'text', text: sentSection + statusText + extra }],
      }
    },
    async execute(args, exec) {
      const me = assertIndependentCaller(exec)
      const fromSessionId = me?.id !== undefined ? String(me.id) : ''
      const sessionId = typeof args?.sessionId === 'string' ? args.sessionId.trim() : ''
      const messageText = typeof args?.message === 'string' ? args.message : ''
      const mode = typeof args?.mode === 'string' && args.mode.trim() ? args.mode.trim() : 'followup'
      const parsedTimeout = Number(args?.timeoutMs)
      const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : DEFAULT_TIMEOUT_MS

      if (!sessionId) throw new Error('sessionId 不能为空')
      if (!messageText.trim()) throw new Error('message 不能为空')
      if (!VALID_MODES.has(mode)) throw new Error('不支持的投递模式 mode: ' + mode)
      if (
        messageText.includes('<dsh-peer-bridge>') ||
        messageText.includes('</dsh-peer-bridge>') ||
        messageText.includes('<antigravity-bridge>') ||
        messageText.includes('</antigravity-bridge>')
      ) {
        throw new Error('消息正文不能包含桥接保留协议标签')
      }
      if (fromSessionId && sessionId === fromSessionId) {
        throw new Error('不能给当前会话自己发消息')
      }
      if (getArchivedIds(ctx).has(sessionId)) {
        throw new Error('目标会话已归档，拒绝投递：' + sessionId)
      }

      const shouldWait =
        typeof args?.waitForReply === 'boolean' ? args.waitForReply : mode === 'followup'

      const [fromTitle, targetTitle] = await Promise.all([
        fromSessionId ? resolveSessionTitle(ctx, fromSessionId) : Promise.resolve('DSH Session'),
        resolveSessionTitle(ctx, sessionId),
      ])

      if (shouldWait && fromSessionId && waitGraph.wouldCreateCycle(fromSessionId, sessionId)) {
        throw new Error(
          `检测到循环阻塞等待：「${targetTitle}」正在等你本轮的回复。请直接在本轮普通文本中回答对方（无需再调 dsh_message_session），回复会自动传回；若确需异步留言请改传 waitForReply: false。`,
        )
      }

      const target = await resolveTargetAgent(ctx, sessionId)
      if (!target || typeof target.followup !== 'function') {
        throw new Error('目标会话无法接收消息：' + sessionId)
      }
      if (isSubagentSession(target.session?.header)) {
        throw new Error('拒绝向真实子代理会话发消息：' + sessionId)
      }
      if (mode !== 'followup' && target.status !== 'running') {
        throw new Error(`${mode} 模式要求目标会话正在运行（当前状态：${target.status}）；请改用 followup 模式`)
      }

      const rate = rateLimiter.checkAndRecord(fromSessionId || 'unknown', sessionId)
      if (!rate.allowed) {
        throw new Error(
          `这对会话在过去 60 秒内已互发 ${rate.count} 条消息（上限 ${rate.maxPerWindow} 条），请约 ${rate.retryAfterSec} 秒后合并为一条再发，避免互相刷屏。`,
        )
      }

      const startSeq = Number.isSafeInteger(target.session?.seq) ? target.session.seq : 0
      const fallbackActiveTurn = mode !== 'followup' && shouldWait ? await findActiveTurnNumber(target) : null

      const source = {
        kind: name,
        form: 'relay',
        protocolVersion: 1,
        fromSessionId,
        fromTitle,
        targetSessionId: sessionId,
        mode,
        waitForReply: shouldWait,
      }

      const header = JSON.stringify({
        fromSessionId,
        fromTitle,
        mode,
        waitForReply: shouldWait,
        verifiedBridge: name,
        note: shouldWait
          ? `This message was sent from another DSH session ("${fromTitle}", id: ${fromSessionId}) via ${name}, NOT typed by the human user. The sender is waiting for your reply in THIS turn — simply answer normally in your response and it will be forwarded back automatically (do NOT call dsh_message_session back to reply).`
          : `This message was sent asynchronously from another DSH session ("${fromTitle}", id: ${fromSessionId}) via ${name}, NOT typed by the human user. Only call dsh_message_session back to ${fromSessionId} if the message explicitly asks you to report back.`,
      })

      const msg = createFrozenUserMessage(
        [{ type: 'text', text: '<dsh-peer-bridge>' + header + '</dsh-peer-bridge>\n\n' + messageText }],
        source,
      )

      if (mode === 'inject') target.inject(msg)
      else if (mode === 'steer') target.steer(msg)
      else target.followup(msg)

      const deliveredAt = new Date().toISOString()
      const targetStatus = target.status || 'online'

      if (!shouldWait) {
        return {
          ok: true,
          sessionId,
          targetTitle,
          targetStatus,
          messageId: msg.id,
          mode,
          sentMessage: messageText,
          deliveredAt,
          waited: false,
          completed: false,
        }
      }

      if (fromSessionId) waitGraph.beginWait(fromSessionId, sessionId)
      try {
        const reply = await waitForTurnReply({
          target,
          messageId: msg.id,
          startSeq,
          timeoutMs,
          isDisposed,
          signal: exec?.signal || null,
          fallbackActiveTurn,
        })
        return {
          ok: true,
          sessionId,
          targetTitle,
          targetStatus: target.status || targetStatus,
          messageId: msg.id,
          mode,
          sentMessage: messageText,
          deliveredAt,
          completedAt: new Date().toISOString(),
          waited: true,
          ...reply,
        }
      } finally {
        if (fromSessionId) waitGraph.endWait(fromSessionId, sessionId)
      }
    },
  }
}

export function createReadSessionTool({ ctx, waitGraph, isDisposed }) {
  return {
    name: 'dsh_read_session',
    host: 'independent',
    description:
      '只读查看另一个 DSH 独立会话最近的几条消息（不会打扰或唤醒对方）；' +
      '或者传入 waitTurn / waitMessageId，对刚才异步投递或等待超时的对方回合无缝续等并拿回完整回复。',
    parameters: {
      type: 'object',
      properties: {
        sessionId: {
          type: 'string',
          description: '目标 DSH 会话 ID。',
        },
        limit: {
          type: 'integer',
          description: '可选：只读模式下读取最近多少条消息（默认 8，最大 30）。',
        },
        waitTurn: {
          type: 'integer',
          description: '可选：续等模式下指定要等待完成的目标回合号 turn。',
        },
        waitMessageId: {
          type: 'string',
          description: '可选：续等模式下指定由 dsh_message_session 返回的 messageId。',
        },
        timeoutMs: {
          type: 'integer',
          description: '可选：续等超时毫秒数（默认 300000，即 5 分钟）。',
        },
      },
      required: ['sessionId'],
    },
    output: {
      schema: {},
      render(_args, value) {
        const label = value.targetTitle ? `「${value.targetTitle}」(${value.sessionId})` : value.sessionId
        if (value.action === 'wait') {
          if (value.completed) {
            return [
              {
                type: 'text',
                text: `已拿到 DSH 会话 ${label} 第 ${value.turn ?? '-'} 轮完整回复：\n\n${value.replyText || '(无正文回复)'}`,
              },
            ]
          }
          return [
            {
              type: 'text',
              text:
                `续等 ${label} 未完成（原因：${value.turnReason?.kind || 'unknown'}，turn: ${value.turn ?? '-'}）。` +
                (value.replyText ? `\n\n当前已产出的部分内容：\n${value.replyText}` : ''),
            },
          ]
        }
        const list = Array.isArray(value.messages) ? value.messages : []
        if (list.length === 0) {
          return [{ type: 'text', text: `DSH 会话 ${label} 暂无可读消息记录。` }]
        }
        const formatted = list
          .map((m) => `[${m.role === 'assistant' ? `助手 · turn ${m.turn ?? '-'}` : '消息'}]\n${m.text}`)
          .join('\n\n---\n\n')
        return [{ type: 'text', text: `DSH 会话 ${label} 最近 ${list.length} 条记录：\n\n${formatted}` }]
      },
      presentationMeta(_args, value) {
        return value
      },
    },
    presentResult(_args, result) {
      const meta = result?.meta
      if (result?.isError || !meta || typeof meta !== 'object') return
      const label = meta.targetTitle || meta.sessionId || '目标会话'
      if (meta.action === 'wait') {
        if (meta.completed) {
          return {
            card: 'generic',
            title: `💬 已续等拿到「${label}」完整回复`,
            content: [{ type: 'text', text: String(meta.replyText || '(无正文回复)') }],
          }
        }
        return {
          card: 'generic',
          title: `续等「${label}」结果（${meta.turnReason?.kind || 'pending'}）`,
          content: [
            {
              type: 'text',
              text:
                `turn: ${meta.turn ?? '-'}` +
                (meta.replyText ? `\n\n已产出的部分内容：\n${meta.replyText}` : ''),
            },
          ],
        }
      }
      const list = Array.isArray(meta.messages) ? meta.messages : []
      return {
        card: 'generic',
        title: `📖 已只读查看「${label}」最近 ${list.length} 条消息`,
        content: [
          {
            type: 'text',
            text:
              list.length === 0
                ? '暂无消息记录'
                : list
                    .map((m) => `${m.role === 'assistant' ? '🤖' : '👤'} ${String(m.text || '').slice(0, 220)}`)
                    .join('\n\n'),
          },
        ],
      }
    },
    async execute(args, exec) {
      const me = assertIndependentCaller(exec)
      const fromSessionId = me?.id !== undefined ? String(me.id) : ''
      const sessionId = typeof args?.sessionId === 'string' ? args.sessionId.trim() : ''
      if (!sessionId) throw new Error('sessionId 不能为空')

      const hasWaitTurn = args?.waitTurn !== undefined && args?.waitTurn !== null && args?.waitTurn !== ''
      const waitMessageId = typeof args?.waitMessageId === 'string' ? args.waitMessageId.trim() : ''
      const targetTitle = await resolveSessionTitle(ctx, sessionId)

      if (hasWaitTurn || waitMessageId) {
        if (fromSessionId && sessionId === fromSessionId) {
          throw new Error('不能等待当前会话自己的回合')
        }
        if (fromSessionId && waitGraph.wouldCreateCycle(fromSessionId, sessionId)) {
          throw new Error(
            `检测到循环阻塞等待：「${targetTitle}」正在等待你的当前回合。请先完成你自己的回答。`,
          )
        }
        if (fromSessionId) waitGraph.beginWait(fromSessionId, sessionId)
        try {
          const waited = await waitForSessionTurn({
            ctx,
            sessionId,
            turn: hasWaitTurn ? args.waitTurn : null,
            messageId: waitMessageId,
            timeoutMs: Number(args?.timeoutMs) > 0 ? Number(args.timeoutMs) : DEFAULT_TIMEOUT_MS,
            isDisposed,
            signal: exec?.signal || null,
          })
          return { action: 'wait', targetTitle, ...waited }
        } finally {
          if (fromSessionId) waitGraph.endWait(fromSessionId, sessionId)
        }
      }

      const recent = await readRecentSessionMessages(ctx, sessionId, {
        limit: Number.isSafeInteger(args?.limit) ? args.limit : undefined,
        defaultLimit: 8,
        maxLimit: 30,
        prettifyBridgeHeaders: true,
      })
      return { action: 'read', targetTitle, ...recent }
    },
  }
}

export function apply(ctx, config) {
  const localConfig = readLocalConfig()
  if (!resolvePeerToolsEnabled(config, localConfig)) return

  let disposed = false
  const waitGraph = createWaitGraph()
  const maxPerWindow =
    Number.isSafeInteger(config?.pairRateLimit) && config.pairRateLimit > 0
      ? config.pairRateLimit
      : Number.isSafeInteger(localConfig?.pairRateLimit) && localConfig.pairRateLimit > 0
        ? localConfig.pairRateLimit
        : DEFAULT_PAIR_RATE_LIMIT
  const rateLimiter = createPairRateLimiter(maxPerWindow, DEFAULT_PAIR_WINDOW_MS)

  const tools = [
    createListSessionsTool({ ctx }),
    createMessageSessionTool({ ctx, waitGraph, rateLimiter, isDisposed: () => disposed }),
    createReadSessionTool({ ctx, waitGraph, isDisposed: () => disposed }),
  ]

  if (ctx.tools && typeof ctx.tools.register === 'function') {
    ctx.effect(() => {
      const disposers = tools.map((toolDef) => ctx.tools.register(toolDef))
      return () => {
        disposed = true
        for (const disposeTool of disposers) {
          if (typeof disposeTool === 'function') disposeTool()
        }
      }
    })
  } else {
    ctx.effect(() => () => {
      disposed = true
    })
  }
}
