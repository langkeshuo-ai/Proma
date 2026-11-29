import { randomUUID } from 'node:crypto'
import { getAgentBridgeTasksPath } from './config-paths'
import { readJsonFileSafe, writeJsonFileAtomic } from './safe-file'
import {
  AGENT_BRIDGE_IPC_CHANNELS,
  createAgentBridgeTask,
  getAgentBridgeQuoteText,
  getAgentRunId,
  isBridgeFailureResult,
  matchesAgentBridgeCompletion,
  PROMA_DEFAULT_PERMISSION_MODE,
  retryAgentBridgeTask,
  summarizeAgentBridgeMessages,
  transitionAgentBridgeTask,
} from '@proma/shared'
import type {
  AgentBridgeCompletionInput,
  AgentBridgeSubmitResult,
  AgentBridgeTask,
  AgentBridgeTasksQuery,
  AgentSubmitOrEnqueueInput,
  AgentMessage,
  AgentSubmitOrEnqueueResult,
  PromaPermissionMode,
  SDKMessage,
  AgentBridgeStatus,
  SubmitAgentBridgeTaskInput,
} from '@proma/shared'
import type { WebContents } from 'electron'
import { getAgentSessionMeta, getAgentSessionSDKMessages } from './agent-session-manager'
import { submitOrEnqueueAgentMessage } from './agent-service'

interface AgentBridgeIndex {
  version: 1
  tasks: AgentBridgeTask[]
}

/**
 * 桥接任务的权限必须与目标会话一致：调用方显式指定时以调用方为准，
 * 否则跟随目标会话自身持久化的权限模式，再回落到全局默认值。
 * 旧实现固定为 'plan'，会让侧边聊天转交的任务只出计划、不执行。
 */
function resolvePermissionMode(targetSessionId: string, requested?: PromaPermissionMode): PromaPermissionMode {
  if (requested) return requested
  return getAgentSessionMeta(targetSessionId)?.permissionMode ?? PROMA_DEFAULT_PERMISSION_MODE
}

const SAFE_AGENT_FAILURE_MESSAGE = 'Agent 执行失败，请重试。'
const SAFE_SUBMIT_FAILURE_MESSAGE = 'Agent 任务提交失败，请重试。'
let cachedIndex: AgentBridgeIndex | undefined
let recoveredIndex = false

function emptyIndex(): AgentBridgeIndex {
  return { version: 1, tasks: [] }
}

function normalizeTaskForRecovery(task: AgentBridgeTask): AgentBridgeTask {
  if (task.status !== 'submitted' && task.status !== 'queued' && task.status !== 'running') return task
  return transitionAgentBridgeTask(task, 'failed', Date.now(), {
    error: '应用重启前任务尚未完成，请重试。',
  })
}

function readIndex(): AgentBridgeIndex {
  if (cachedIndex) return cachedIndex
  const parsed = readJsonFileSafe<Partial<AgentBridgeIndex>>(getAgentBridgeTasksPath())
  if (!parsed || !Array.isArray(parsed.tasks)) {
    cachedIndex = emptyIndex()
    return cachedIndex
  }
  cachedIndex = { version: 1, tasks: parsed.tasks }
  if (!recoveredIndex) {
    const tasks = cachedIndex.tasks.map((task) => normalizeTaskForRecovery(task))
    if (tasks.some((task, index) => task !== cachedIndex?.tasks[index])) {
      cachedIndex = { ...cachedIndex, tasks }
      writeJsonFileAtomic(getAgentBridgeTasksPath(), cachedIndex)
    }
    recoveredIndex = true
  }
  return cachedIndex
}

function writeIndex(index: AgentBridgeIndex): void {
  cachedIndex = index
  writeJsonFileAtomic(getAgentBridgeTasksPath(), index)
}

function findTask(taskId: string): AgentBridgeTask {
  const task = readIndex().tasks.find((item) => item.id === taskId)
  if (!task) throw new Error('侧边聊天桥接任务不存在')
  return task
}

function updateTask(task: AgentBridgeTask): AgentBridgeTask {
  const index = readIndex()
  const taskIndex = index.tasks.findIndex((item) => item.id === task.id)
  if (taskIndex < 0) throw new Error('侧边聊天桥接任务不存在')
  const tasks = [...index.tasks]
  tasks[taskIndex] = task
  writeIndex({ ...index, tasks })
  return task
}

export function listAgentBridgeTasks(query: AgentBridgeTasksQuery = {}): AgentBridgeTask[] {
  const tasks = readIndex().tasks
  return tasks
    .filter((task) => !query.sourceConversationId || task.sourceConversationId === query.sourceConversationId)
    .filter((task) => !query.taskId || task.id === query.taskId)
    .sort((left, right) => right.updatedAt - left.updatedAt)
}

function buildAgentInput(task: AgentBridgeTask): AgentSubmitOrEnqueueInput {
  const meta = getAgentSessionMeta(task.targetSessionId)
  if (!meta) throw new Error('目标 Agent 会话不存在')
  if (!meta.channelId) throw new Error('目标 Agent 会话没有配置渠道')
  const quoteText = getAgentBridgeQuoteText(task.quotes)
  return {
    sessionId: task.targetSessionId,
    userMessage: `<side_chat_bridge>\n${task.task}\n\n引用内容：\n${quoteText}\n</side_chat_bridge>`,
    rawUserMessage: task.task,
    queueMessageId: `${task.id}:${task.attempt}`,
    bridgeTaskId: task.id,
    channelId: meta.channelId,
    modelId: meta.modelId,
    workspaceId: meta.workspaceId,
    permissionModeOverride: task.permissionMode,
    dispatch: 'after_current',
    triggeredBy: 'external',
  }
}

async function submitTask(task: AgentBridgeTask, webContents: WebContents): Promise<AgentBridgeTask> {
  const input = buildAgentInput(task)
  const submitted = transitionAgentBridgeTask(task, 'submitted', Date.now(), {
    queueMessageId: input.queueMessageId,
    clearResult: true,
    clearError: true,
  })
  updateTask(submitted)
  try {
    const result: AgentSubmitOrEnqueueResult = await submitOrEnqueueAgentMessage(input, webContents)
    const latest = findTask(task.id)
    if (latest.status === 'completed' || latest.status === 'failed') return latest
    const status = result.disposition === 'queued' ? 'queued' : 'running'
    return updateTask(transitionAgentBridgeTask(latest, status, Date.now(), { queueMessageId: input.queueMessageId }))
  } catch (error) {
    console.warn('[Agent 桥接] 任务提交失败:', error instanceof Error ? error.name : typeof error)
    const latest = findTask(task.id)
    if (latest.status === 'completed' || latest.status === 'failed') return latest
    return updateTask(transitionAgentBridgeTask(latest, 'failed', Date.now(), { error: SAFE_SUBMIT_FAILURE_MESSAGE }))
  }
}

export async function submitAgentBridgeTask(
  input: SubmitAgentBridgeTaskInput,
  webContents: WebContents,
): Promise<AgentBridgeSubmitResult> {
  if (!input.task.trim()) throw new Error('桥接任务不能为空')
  const target = getAgentSessionMeta(input.targetSessionId)
  if (!target) throw new Error('目标 Agent 会话不存在')
  const task = createAgentBridgeTask({
    id: randomUUID(),
    sourceConversationId: input.sourceConversationId,
    sourceMessageId: input.sourceMessageId,
    targetSessionId: input.targetSessionId,
    task: input.task.trim(),
    quotes: input.quotes,
    permissionMode: resolvePermissionMode(input.targetSessionId, input.permissionMode),
  })
  const index = readIndex()
  writeIndex({ ...index, tasks: [...index.tasks, task] })
  return { task: await submitTask(task, webContents) }
}

export async function retryAgentBridgeTaskById(taskId: string, webContents: WebContents): Promise<AgentBridgeSubmitResult> {
  const task = findTask(taskId)
  const retried = retryAgentBridgeTask(task, Date.now())
  updateTask(retried)
  return { task: await submitTask(retried, webContents) }
}

function messagesForCompletion(input: AgentBridgeCompletionInput): AgentMessage[] {
  if (input.messages) return input.messages
  return getAgentSessionSDKMessages(input.sessionId) as unknown as AgentMessage[]
}

export function onAgentBridgeRunStarted(
  sessionId: string,
  bridgeTaskId: string | undefined,
  queueMessageId: string | undefined,
  runGeneration: number,
): void {
  const task = listAgentBridgeTasks().find((item) =>
    item.targetSessionId === sessionId
      && item.id === bridgeTaskId
      && item.queueMessageId === queueMessageId
  )
  if (!task || (task.status !== 'submitted' && task.status !== 'queued')) return
  updateTask(transitionAgentBridgeTask(task, 'running', Date.now(), {
    runGeneration,
    agentRunId: getAgentRunId(sessionId, runGeneration),
  }))
}

export function onAgentBridgeRunComplete(input: AgentBridgeCompletionInput): void {
  const task = listAgentBridgeTasks().find((item) => matchesAgentBridgeCompletion(item, input))
  if (!task || task.status !== 'running') return
  const messages = messagesForCompletion(input)
  if (isBridgeFailureResult(input.resultSubtype, input.stoppedByUser)) {
    updateTask(transitionAgentBridgeTask(task, 'failed', Date.now(), { error: SAFE_AGENT_FAILURE_MESSAGE }))
    return
  }
  updateTask(transitionAgentBridgeTask(task, 'completed', Date.now(), {
    result: summarizeAgentBridgeMessages(messages),
  }))
}

export function getAgentBridgeTaskForCompletion(
  sessionId: string,
  bridgeTaskId: string | undefined,
  queueMessageId: string | undefined,
  agentRunId: string | undefined,
  runGeneration: number | undefined,
): AgentBridgeTask | undefined {
  return listAgentBridgeTasks().find((item) => matchesAgentBridgeCompletion(item, {
    sessionId,
    bridgeTaskId,
    queueMessageId,
    agentRunId,
    runGeneration,
  }))
}

export { AGENT_BRIDGE_IPC_CHANNELS }
