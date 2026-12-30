import type { ProviderType, SDKMessage, SDKSystemMessage } from '@proma/shared'
import { isPersistableSDKSystemMessage } from '@proma/shared'

/** 流式持久化准备阶段：过滤 replay/partial/内部用户文本并补齐渠道归属，不改变事件对象身份。 */
export function accumulateStreamMessage(
  message: SDKMessage,
  accumulatedMessages: SDKMessage[],
  modelId: string | undefined,
  provider: ProviderType,
  streamStartedAt: number,
): void {
  if (message.type === 'assistant' || message.type === 'user' || message.type === 'result') {
    const messageRecord = message as Record<string, unknown>
    if (!messageRecord.isReplay && !isPartialSDKMessage(message)) {
      if (message.type === 'user') {
        // 仅累积包含 tool_result 的 user 消息（跳过 SDK 重新发出的初始用户消息）
        const content = (message as { message?: { content?: Array<{ type: string }> } }).message?.content
        const hasToolResult = Array.isArray(content) && content.some((b) => b.type === 'tool_result')
        if (hasToolResult) {
          accumulatedMessages.push(message)
        }
      } else {
        // 为结果消息注入渠道信息，确保持久化后能按模型上下文窗口计算压缩阈值
        if (message.type === 'result') {
          if (modelId) {
            (message as Record<string, unknown>)._channelModelId = modelId
          }
          ;(message as Record<string, unknown>)._channelProvider = provider
        }
        // 为 assistant 消息注入渠道信息，确保持久化后能正确匹配模型显示名与上下文窗口
        if (message.type === 'assistant') {
          const assistantRecord = message as Record<string, unknown>
          if (typeof assistantRecord._createdAt !== 'number') {
            assistantRecord._createdAt = streamStartedAt
          }
          if (modelId) {
            assistantRecord._channelModelId = modelId
          }
          assistantRecord._channelProvider = provider
        }
        accumulatedMessages.push(message)
      }
    }
  } else if (message.type === 'system') {
    const sysMsg = message as SDKSystemMessage
    if (isPersistableSDKSystemMessage(sysMsg)) {
      accumulatedMessages.push(message)
    }
  }
}

function isPartialSDKMessage(message: SDKMessage): boolean {
  return (message as Record<string, unknown>)._partial === true
}
