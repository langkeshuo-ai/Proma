import type { ChatMessage } from '@proma/shared'

export interface UserMessageNavigationItem {
  id: string
  role: 'user'
  preview: string
}

/** 消息导航只保留用户发送的消息，避免把回复重复列入导航。 */
export function getUserMessageNavigationItems(
  messages: readonly Pick<ChatMessage, 'id' | 'role' | 'content'>[],
): UserMessageNavigationItem[] {
  return messages
    .filter((message): message is Pick<ChatMessage, 'id' | 'content'> & { role: 'user' } => message.role === 'user')
    .map((message) => ({ id: message.id, role: 'user', preview: message.content.slice(0, 200) }))
}
