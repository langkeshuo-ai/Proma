import type { AgentSessionMeta, ConversationMeta } from '@proma/shared'

/**
 * 侧边聊天（Agent 运行时）。
 *
 * 默认使用 Agent 运行时，可调用工具；切换 Chat 时创建独立问答记录，不改变主应用模式。
 *
 * 每个入口（「+」菜单、选区浮层）调用 `createSideChatAgentSession` 都**新建**一条，
 * 因此一个主会话可同时打开多个侧边聊天（侧边聊天、侧边聊天 2、3 …），互不复用。
 * 并发去重只在同一批（同一次点击触发的重复调用）内生效，避免一次点击建出两条。
 */

/** 正在创建中的批次：按父会话 ID 记录，用于吞掉同一次点击造成的重复创建。 */
const pendingCreates = new Map<string, Promise<AgentSessionMeta>>()
const sideChatConversations = new Map<string, Promise<ConversationMeta>>()

/** 继承主会话的工作区、渠道与模型；系统能读到的不再让用户选。 */
async function resolveParentDefaults(parentSessionId: string): Promise<{
  channelId?: string
  modelId?: string
  workspaceId?: string
}> {
  try {
    const sessions = await window.electronAPI.listAgentSessions()
    const parent = sessions.find((session) => session.id === parentSessionId)
    if (!parent) return {}
    return { channelId: parent.channelId, modelId: parent.modelId, workspaceId: parent.workspaceId }
  } catch {
    return {}
  }
}

/**
 * 新建一条侧边聊天 Agent 会话（draft + isSideChat，永不进入左侧栏）。
 *
 * 同一次点击内若已有创建中的请求则复用该 Promise（防重复）；
 * 请求完成后立即从批次表移除，下一次点击会再新建一条，从而支持多个侧边聊天。
 */
export function createSideChatAgentSession(
  parentSessionId: string,
  title = '侧边聊天',
): Promise<AgentSessionMeta> {
  const pending = pendingCreates.get(parentSessionId)
  if (pending) return pending

  const request = (async () => {
    const defaults = await resolveParentDefaults(parentSessionId)
    return window.electronAPI.createAgentSession(
      title,
      defaults.channelId,
      defaults.workspaceId,
      defaults.modelId,
      true,
      true,
    )
  })()
  pendingCreates.set(parentSessionId, request)
  void request.then(
    () => { if (pendingCreates.get(parentSessionId) === request) pendingCreates.delete(parentSessionId) },
    () => { if (pendingCreates.get(parentSessionId) === request) pendingCreates.delete(parentSessionId) },
  )
  return request
}

/** 清理所有批次的进行中状态；关闭标签或测试收尾时调用。 */
export function forgetSideChatAgentSession(): void {
  pendingCreates.clear()
  sideChatConversations.clear()
}

/** 同一侧边标签的 Chat 问答只创建一次，切回时继续原记录；失败后允许重试。 */
export function ensureSideChatConversation(sideAgentSessionId: string): Promise<ConversationMeta> {
  const existing = sideChatConversations.get(sideAgentSessionId)
  if (existing) return existing
  const request = (async () => {
    const defaults = await resolveParentDefaults(sideAgentSessionId)
    return window.electronAPI.createConversation('侧边聊天', defaults.modelId, defaults.channelId, {
      isDraft: true,
      isSideChat: true,
    })
  })()
  sideChatConversations.set(sideAgentSessionId, request)
  void request.catch(() => {
    if (sideChatConversations.get(sideAgentSessionId) === request) sideChatConversations.delete(sideAgentSessionId)
  })
  return request
}
