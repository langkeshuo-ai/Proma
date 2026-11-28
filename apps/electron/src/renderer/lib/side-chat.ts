import type { ConversationMeta } from '@proma/shared'

/** 应用级侧边聊天只有一个并发创建请求；不同入口共享它。 */
let pendingSideChatCreate: Promise<ConversationMeta> | null = null
let createdSideChat: ConversationMeta | null = null

export function getOrCreateSideChat(
  _sessionId: string,
  create: () => Promise<ConversationMeta>,
): Promise<ConversationMeta> {
  if (createdSideChat) return Promise.resolve(createdSideChat)
  if (pendingSideChatCreate) return pendingSideChatCreate

  const pending = create()
  pendingSideChatCreate = pending
  void pending.then(
    (conversation) => {
      createdSideChat = conversation
      pendingSideChatCreate = null
    },
    () => {
      pendingSideChatCreate = null
    },
  )
  return pending
}

export function isVisibleSavedConversation(conversation: ConversationMeta): boolean {
  return conversation.isDraft !== true
}

export function markSideChatSaved(conversation: ConversationMeta): ConversationMeta {
  return { ...conversation, isDraft: undefined }
}
