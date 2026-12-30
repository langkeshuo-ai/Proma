import type { AgentSessionMeta, SDKAssistantMessage, SDKMessage, SDKToolResultBlock, SDKToolUseBlock, SDKUserMessage } from '@proma/shared'
import { calculateContextUsageRatio } from '@proma/shared'
import { isUserInputMessage } from '@proma/session-core'
import type { AgentSidePanelTab, AgentStreamState, SessionIndicatorStatus, ToolActivity } from '@/atoms/agent-atoms'
import { aggregateTaskItems, extractToolResultText, TASK_TOOL_NAMES } from './task-progress'
import type { TaskItem } from './task-progress'

/** 同 UUID 的实时快照替换历史消息，顺序与消息区一致，不修改消息对象。 */
export function mergeActivityMessages(persisted: readonly SDKMessage[], live: readonly SDKMessage[]): SDKMessage[] {
  const messages: SDKMessage[] = []
  const indexes = new Map<string, number>()
  for (const message of [...persisted, ...live]) {
    const uuid = (message as unknown as Record<string, unknown>).uuid
    const key = typeof uuid === 'string' ? `${message.type}:${uuid}` : undefined
    const index = key ? indexes.get(key) : undefined
    if (index !== undefined) messages[index] = message
    else {
      if (key) indexes.set(key, messages.length)
      messages.push(message)
    }
  }
  return messages
}

function collectTaskActivities(messages: readonly SDKMessage[]): ToolActivity[] {
  const results = new Map<string, { text?: string; error?: boolean }>()
  for (const message of messages) {
    if (message.type !== 'user' || message.parent_tool_use_id) continue
    const record = message as unknown as Record<string, unknown>
    const structured = record.toolUseResult ?? record.tool_use_result
    for (const rawBlock of (message as SDKUserMessage).message?.content ?? []) {
      if (rawBlock.type !== 'tool_result') continue
      const block = rawBlock as SDKToolResultBlock
      let text = extractToolResultText(block.content)
      if (structured && typeof structured === 'object') {
        try { text = JSON.stringify(structured) } catch { /* 非 JSON 结果仍使用文本。 */ }
      }
      results.set(block.tool_use_id, { text, error: block.is_error })
    }
  }
  const activities = new Map<string, ToolActivity>()
  for (const message of messages) {
    if (message.type !== 'assistant' || message.parent_tool_use_id || message.isReplay) continue
    for (const rawBlock of (message as SDKAssistantMessage).message?.content ?? []) {
      if (rawBlock.type !== 'tool_use' || typeof rawBlock.id !== 'string' || typeof rawBlock.name !== 'string' || !TASK_TOOL_NAMES.has(rawBlock.name)) continue
      const block = rawBlock as SDKToolUseBlock
      const result = results.get(block.id)
      // 拒绝/失败的工具调用不是已创建或已更新的任务。
      if (result?.error) continue
      activities.set(block.id, { toolUseId: block.id, toolName: block.name, input: block.input as Record<string, unknown>, result: result?.text, done: !!result })
    }
  }
  return [...activities.values()]
}

/** 当前人类请求范围内的清单；合成 Skill、压缩、后台唤醒不清空它。 */
export function buildActivityTasks(
  persisted: readonly SDKMessage[],
  live: readonly SDKMessage[],
  run?: Pick<AgentStreamState, 'runGeneration' | 'startedAt'>,
): TaskItem[] {
  const currentLive = live.filter((message) => {
    const record = message as unknown as Record<string, unknown>
    if (run?.runGeneration != null && typeof record._promaLiveRunGeneration === 'number') return record._promaLiveRunGeneration === run.runGeneration
    return run?.startedAt == null || record._promaLiveRunStartedAt == null || record._promaLiveRunStartedAt === run.startedAt
  })
  const messages = mergeActivityMessages(persisted, currentLive)
  let start = 0
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]!
    if (message.type === 'user' && isUserInputMessage(message as SDKUserMessage)) start = index + 1
  }
  const historicalSubjects = new Map(aggregateTaskItems(collectTaskActivities(messages.slice(0, start)), false).map((item) => [item.id, item.subject]))
  // 不把停止运行推测成完成/取消，状态以 TaskUpdate 为准；UI 自行停止 spinner。
  return aggregateTaskItems(collectTaskActivities(messages.slice(start)), false, historicalSubjects)
}

export interface ActivityTokenUsage {
  inputTokens: number
  outputTokens: number
  cacheReadInputTokens: number
  cacheCreationInputTokens: number
  totalTokens: number
}

function tokenCount(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : undefined
}

/** 会话消息累计；实时快照先替换同 UUID，不再叠加 result 中的同一份 usage。 */
export function buildActivityTokenUsage(persisted: readonly SDKMessage[], live: readonly SDKMessage[]): ActivityTokenUsage | null {
  let observed = false
  const totals: ActivityTokenUsage = { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, totalTokens: 0 }
  for (const message of mergeActivityMessages(persisted, live)) {
    if (message.type !== 'assistant' || message.parent_tool_use_id || message.isReplay) continue
    const usage = (message as SDKAssistantMessage).message?.usage
    const input = tokenCount(usage?.input_tokens)
    if (!usage || input === undefined) continue
    observed = true
    totals.inputTokens += input
    totals.outputTokens += tokenCount(usage.output_tokens) ?? 0
    totals.cacheReadInputTokens += tokenCount(usage.cache_read_input_tokens) ?? 0
    totals.cacheCreationInputTokens += tokenCount(usage.cache_creation_input_tokens) ?? 0
  }
  if (!observed) return null
  totals.totalTokens = totals.inputTokens + totals.outputTokens + totals.cacheReadInputTokens + totals.cacheCreationInputTokens
  return totals
}

/** stream.inputTokens 已含缓存；这是当前上下文，不是历次请求 Token 累计。 */
export function getActivityContextUsage(stream: Pick<AgentStreamState, 'inputTokens' | 'contextWindow'>): {
  usedTokens: number | undefined
  contextWindow: number | undefined
  remainingTokens: number | undefined
  ratio: number | undefined
} {
  const usedTokens = tokenCount(stream.inputTokens)
  const contextWindow = tokenCount(stream.contextWindow)
  const validWindow = contextWindow !== undefined && contextWindow > 0 ? contextWindow : undefined
  const ratio = calculateContextUsageRatio(usedTokens, validWindow)
  return {
    usedTokens,
    contextWindow: validWindow,
    remainingTokens: usedTokens !== undefined && validWindow !== undefined ? Math.max(0, validWindow - usedTokens) : undefined,
    ratio,
  }
}

export type ActivityDelegationStatus = 'running' | 'blocked' | 'completed' | 'failed' | 'cancelled' | 'interrupted' | 'idle'

export function getActivityDelegations(sessions: readonly AgentSessionMeta[], parentSessionId: string): AgentSessionMeta[] {
  return sessions.filter((session) => session.parentSessionId === parentSessionId && !!session.sourceDelegationId && !session.isSideChat)
    .sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id))
}

export function getActivityDelegationStatus(session: AgentSessionMeta, indicators: ReadonlyMap<string, SessionIndicatorStatus>): ActivityDelegationStatus {
  const liveStatus = indicators.get(session.id)
  if (liveStatus === 'blocked' || liveStatus === 'running') return liveStatus
  return session.delegationStatus ?? (liveStatus === 'completed' ? 'completed' : 'idle')
}

/** 只在首次有活动且尚未选择其他内容时打开，不用每次流式更新抢焦点。 */
export function shouldRevealActivityPanel(previousHasActivity: boolean, hasActivity: boolean, selectedTab: AgentSidePanelTab | 'browser' | 'preview' | undefined, open: boolean): boolean {
  return !previousHasActivity && hasActivity && !open && (selectedTab === undefined || selectedTab === 'activity')
}
