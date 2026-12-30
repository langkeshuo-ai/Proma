import { atom } from 'jotai'
import type { PendingAttachment } from './chat-atoms'
import { conversationsAtom } from './chat-atoms'
import { ensureSideChatConversation } from '../lib/side-chat'
import type { AppMode } from './app-mode'

export interface SideChatModeState {
  mode: AppMode
  conversationId?: string
}

/** 按侧边 Agent 会话 ID 隔离模式；切换右侧标签后仍能恢复原问答。 */
export const sideChatModeMapAtom = atom<Map<string, SideChatModeState>>(new Map())

/** 切换右侧标签会卸载视图；未发送附件仍按问答 ID 保存，避免清掉预览与原始数据。 */
export const sideChatAttachmentMapAtom = atom<Map<string, PendingAttachment[]>>(new Map())

/** 创建问答及状态更新都留在本地标签作用域，不经过 useOpenSession。 */
export const switchSideChatModeAtom = atom(null, async (get, set, input: { sessionId: string; mode: AppMode }) => {
  const current = get(sideChatModeMapAtom).get(input.sessionId)
  let conversationId = current?.conversationId
  if (input.mode === 'chat' && !conversationId) {
    const conversation = await ensureSideChatConversation(input.sessionId)
    conversationId = conversation.id
    set(conversationsAtom, (previous) => previous.some((item) => item.id === conversation.id)
      ? previous : [conversation, ...previous])
  }
  set(sideChatModeMapAtom, (previous) => new Map(previous).set(input.sessionId, { mode: input.mode, conversationId }))
})
