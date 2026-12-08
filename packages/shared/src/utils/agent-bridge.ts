import type {
  AgentBridgeCompletionInput,
  AgentBridgeMessage,
  AgentBridgeQuote,
  AgentBridgeResult,
  AgentBridgeStatus,
  AgentBridgeTask,
  CreateAgentBridgeTaskInput,
} from '../types/agent-bridge'
import type { SDKMessage } from '../types/agent'

const STATUS_LABELS: Record<AgentBridgeStatus, string> = {
  submitted: '已提交',
  queued: '排队中',
  running: '执行中',
  completed: '已完成',
  failed: '失败',
}

const STATUS_TRANSITIONS: Record<AgentBridgeStatus, readonly AgentBridgeStatus[]> = {
  submitted: ['queued', 'running', 'failed'],
  queued: ['running', 'failed'],
  running: ['completed', 'failed'],
  completed: [],
  failed: ['submitted'],
}

export function createAgentBridgeTask(input: CreateAgentBridgeTaskInput): AgentBridgeTask {
  const now = input.now ?? Date.now()
  return {
    id: input.id,
    sourceConversationId: input.sourceConversationId,
    sourceMessageId: input.sourceMessageId,
    targetSessionId: input.targetSessionId,
    task: input.task,
    quotes: input.quotes.map((quote) => ({ ...quote })),
    permissionMode: input.permissionMode,
    status: 'submitted',
    attempt: 1,
    createdAt: now,
    updatedAt: now,
  }
}

export function getAgentBridgeStatusLabel(status: AgentBridgeStatus): string {
  return STATUS_LABELS[status]
}

export function transitionAgentBridgeTask(
  task: AgentBridgeTask,
  nextStatus: AgentBridgeStatus,
  now: number,
  options: {
    result?: AgentBridgeResult
    error?: string
    queueMessageId?: string
    agentRunId?: string
    runGeneration?: number
    clearResult?: boolean
    clearError?: boolean
  } = {},
): AgentBridgeTask {
  if (task.status !== nextStatus && !STATUS_TRANSITIONS[task.status].includes(nextStatus)) {
    throw new Error(`Agent 桥接任务存在非法状态转换: ${task.status} -> ${nextStatus}`)
  }
  const next: AgentBridgeTask = {
    ...task,
    status: nextStatus,
    updatedAt: now,
    ...(options.queueMessageId !== undefined ? { queueMessageId: options.queueMessageId } : {}),
    ...(options.agentRunId !== undefined ? { agentRunId: options.agentRunId } : {}),
    ...(options.runGeneration !== undefined ? { runGeneration: options.runGeneration } : {}),
    ...(options.result !== undefined ? { result: options.result } : {}),
    ...(options.error !== undefined ? { error: options.error } : {}),
  }
  if (options.clearResult) delete next.result
  if (options.clearError) delete next.error
  return next
}

export function retryAgentBridgeTask(task: AgentBridgeTask, now: number): AgentBridgeTask {
  if (task.status !== 'failed') {
    throw new Error('只有失败的 Agent 桥接任务可以重试')
  }
  return {
    ...transitionAgentBridgeTask(task, 'submitted', now, { clearResult: true, clearError: true }),
    attempt: task.attempt + 1,
    queueMessageId: undefined,
    agentRunId: undefined,
    runGeneration: undefined,
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null
}

function textFromContent(content: unknown): string[] {
  if (!Array.isArray(content)) return []
  return content.flatMap((block) => {
    const record = asRecord(block)
    return record && record.type === 'text' && typeof record.text === 'string' ? [record.text] : []
  })
}

function filesFromContent(content: unknown): string[] {
  if (!Array.isArray(content)) return []
  return content.flatMap((block) => {
    const record = asRecord(block)
    if (!record || record.type !== 'tool_use' || (record.name !== 'Write' && record.name !== 'Edit')) return []
    const input = asRecord(record.input)
    const filePath = input?.file_path ?? input?.path
    return typeof filePath === 'string' && filePath.trim() ? [filePath] : []
  })
}

function summarizeMessage(message: AgentBridgeMessage): { texts: string[]; files: string[] } {
  const record = asRecord(message)
  if (!record) return { texts: [], files: [] }
  if (record.type === 'assistant') {
    const nested = asRecord(record.message)
    return {
      texts: textFromContent(nested?.content),
      files: filesFromContent(nested?.content),
    }
  }
  if (record.role === 'assistant' && typeof record.content === 'string') {
    const events = Array.isArray(record.events) ? record.events : []
    const files = events.flatMap((event) => {
      const eventRecord = asRecord(event)
      if (!eventRecord || eventRecord.type !== 'tool_start' || (eventRecord.toolName !== 'Write' && eventRecord.toolName !== 'Edit')) return []
      const input = asRecord(eventRecord.input)
      const filePath = input?.file_path ?? input?.path
      return typeof filePath === 'string' && filePath.trim() ? [filePath] : []
    })
    return { texts: [record.content], files }
  }
  return { texts: [], files: [] }
}

export function summarizeAgentBridgeMessages(messages: readonly AgentBridgeMessage[]): AgentBridgeResult {
  const texts: string[] = []
  const files: string[] = []
  for (const message of messages) {
    const summary = summarizeMessage(message)
    texts.push(...summary.texts)
    files.push(...summary.files)
  }
  return {
    summary: texts.at(-1)?.trim() || 'Agent 已完成任务。',
    generatedFiles: [...new Set(files)],
  }
}

export function getAgentRunId(sessionId: string, runGeneration: number): string {
  return `${sessionId}:${runGeneration}`
}

/** 要求完整身份字段，防止迟到事件完成另一条桥接任务。 */
export function matchesAgentBridgeCompletion(
  task: AgentBridgeTask,
  input: AgentBridgeCompletionInput,
): boolean {
  return task.targetSessionId === input.sessionId
    && task.id === input.bridgeTaskId
    && task.queueMessageId !== undefined
    && task.queueMessageId === input.queueMessageId
    && task.agentRunId !== undefined
    && task.agentRunId === input.agentRunId
    && task.runGeneration !== undefined
    && task.runGeneration === input.runGeneration
}

export function getAgentBridgeQuoteText(quotes: readonly AgentBridgeQuote[]): string {
  return quotes.map((quote) => `[${quote.role === 'user' ? '用户' : '助手'}]\n${quote.content}`).join('\n\n')
}

export function isBridgeFailureResult(resultSubtype?: string, stoppedByUser = false): boolean {
  return stoppedByUser || (resultSubtype?.startsWith('error') ?? false)
}

export function asSDKMessages(messages: readonly AgentBridgeMessage[]): SDKMessage[] {
 
  return messages.filter((message): message is SDKMessage => {
    const record = asRecord(message)
    return record?.type !== undefined
  })
}
