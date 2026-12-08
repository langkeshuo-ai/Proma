import type { AgentMessage, SDKMessage, PromaPermissionMode } from './agent'

export type AgentBridgeStatus = 'submitted' | 'queued' | 'running' | 'completed' | 'failed'

export interface AgentBridgeQuote {
  messageId: string
  role: 'user' | 'assistant'
  content: string
}

export interface AgentBridgeResult {
  summary: string
  generatedFiles: string[]
}

export interface AgentBridgeTask {
  id: string
  sourceConversationId: string
  sourceMessageId: string
  targetSessionId: string
  task: string
  quotes: AgentBridgeQuote[]
  permissionMode: PromaPermissionMode
  status: AgentBridgeStatus
  attempt: number
  queueMessageId?: string
  /** 主进程分配的本次 Agent run 身份，避免同一 session 的迟到事件串入新任务。 */
  agentRunId?: string
  runGeneration?: number
  result?: AgentBridgeResult
  /** 仅保存安全固定文案，不保存 Agent/供应商原始异常。 */
  error?: string
  createdAt: number
  updatedAt: number
}

export interface CreateAgentBridgeTaskInput {
  id: string
  sourceConversationId: string
  sourceMessageId: string
  targetSessionId: string
  task: string
  quotes: AgentBridgeQuote[]
  permissionMode: PromaPermissionMode
  now?: number
}

export interface SubmitAgentBridgeTaskInput {
  sourceConversationId: string
  sourceMessageId: string
  targetSessionId: string
  task: string
  quotes: AgentBridgeQuote[]
  permissionMode?: PromaPermissionMode
}

export interface RetryAgentBridgeTaskInput {
  taskId: string
}

export interface AgentBridgeCompletionInput {
  sessionId: string
  /** 桥接任务身份；桥接完成事件必须显式携带。 */
  bridgeTaskId?: string
  queueMessageId?: string
  /** 主进程分配的本次 Agent run 身份。 */
  agentRunId?: string
  runGeneration?: number
  messages?: AgentMessage[]
  resultSubtype?: string
  resultErrors?: string[]
  stoppedByUser?: boolean
}

export interface AgentBridgeTasksQuery {
  sourceConversationId?: string
  taskId?: string
}

export interface AgentBridgeSubmitResult {
  task: AgentBridgeTask
}

export interface AgentBridgeSummary {
  summary: string
  generatedFiles: string[]
}

export const AGENT_BRIDGE_IPC_CHANNELS = {
  LIST: 'agent-bridge:list',
  SUBMIT: 'agent-bridge:submit',
  RETRY: 'agent-bridge:retry',
} as const

export function isAgentBridgeStatus(value: unknown): value is AgentBridgeStatus {
  return value === 'submitted'
    || value === 'queued'
    || value === 'running'
    || value === 'completed'
    || value === 'failed'
}

export type AgentBridgeMessage = AgentMessage | SDKMessage
