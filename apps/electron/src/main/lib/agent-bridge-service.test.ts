import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as os from 'node:os'
import type { WebContents } from 'electron'
import type { AgentBridgeTask, PromaPermissionMode } from '@proma/shared'
import { PROMA_DEFAULT_PERMISSION_MODE } from '@proma/shared'

let tasksPath: string
let service: typeof import('./agent-bridge-service')
/** 目标会话持久化的权限模式；由用例按需设置，验证权限是否跟随会话。 */
let targetSessionPermissionMode: PromaPermissionMode | undefined
/** 每次真正下发给 Agent runtime 的输入，用于校验权限没有被显示层与执行层拆开。 */
const submittedAgentInputs: { permissionModeOverride?: PromaPermissionMode }[] = []

mock.module('electron', () => ({}))
mock.module('./config-paths', () => ({
  getAgentBridgeTasksPath: () => tasksPath,
}))
mock.module('./agent-session-manager', () => ({
  getAgentSessionMeta: () => ({
    id: 'target-session',
    channelId: 'channel-1',
    modelId: 'model-1',
    workspaceId: 'workspace-1',
    ...(targetSessionPermissionMode ? { permissionMode: targetSessionPermissionMode } : {}),
  }),
  getAgentSessionSDKMessages: () => [],
}))
mock.module('./agent-service', () => ({
  submitOrEnqueueAgentMessage: async (input: { permissionModeOverride?: PromaPermissionMode }) => {
    submittedAgentInputs.push(input)
    return { disposition: 'queued' as const }
  },
}))
mock.module('./safe-file', () => ({
  readJsonFileSafe: <T>(path: string): T | null => {
    try {
      return JSON.parse(readFileSync(path, 'utf-8')) as T
    } catch {
      return null
    }
  },
  writeJsonFileAtomic: (path: string, value: unknown): void => {
    writeFileSync(path, JSON.stringify(value), 'utf-8')
  },
}))

beforeAll(async () => {
  const tempDir = mkdtempSync(join(os.tmpdir(), 'proma-agent-bridge-'))
  tasksPath = join(tempDir, 'agent-bridge-tasks.json')
  service = await import('./agent-bridge-service')
})

afterAll(() => {
  rmSync(tasksPath, { force: true })
})

function bridgeTaskFor(tasks: AgentBridgeTask[], sourceMessageId: string): AgentBridgeTask {
  const task = tasks.find((item) => item.sourceMessageId === sourceMessageId)
  if (!task) throw new Error(`测试任务不存在: ${sourceMessageId}`)
  return task
}

describe('主进程侧边聊天桥接运行关联', () => {
  test('旧 run 被忽略，重试后的新 run 不会串入旧结果，重复完成保持幂等', async () => {
    const webContents = { isDestroyed: () => false } as unknown as WebContents
    const first = await service.submitAgentBridgeTask({
      sourceConversationId: 'side-chat',
      sourceMessageId: 'message-1',
      targetSessionId: 'target-session',
      task: '第一次任务',
      quotes: [],
      permissionMode: 'plan',
    }, webContents)
    service.onAgentBridgeRunStarted('target-session', first.task.id, first.task.queueMessageId, 1)

    service.onAgentBridgeRunComplete({
      sessionId: 'target-session',
      bridgeTaskId: first.task.id,
      queueMessageId: first.task.queueMessageId,
      agentRunId: 'target-session:0',
      runGeneration: 0,
      messages: [],
    })
    expect(bridgeTaskFor(service.listAgentBridgeTasks(), 'message-1').status).toBe('running')

    const validCompletion = {
      sessionId: 'target-session',
      bridgeTaskId: first.task.id,
      queueMessageId: first.task.queueMessageId,
      agentRunId: 'target-session:1',
      runGeneration: 1,
      messages: [],
    }
    service.onAgentBridgeRunComplete(validCompletion)
    const completed = bridgeTaskFor(service.listAgentBridgeTasks(), 'message-1')
    expect(completed.status).toBe('completed')
    const completedAt = completed.updatedAt
    service.onAgentBridgeRunComplete(validCompletion)
    expect(bridgeTaskFor(service.listAgentBridgeTasks(), 'message-1').updatedAt).toBe(completedAt)

    const second = await service.submitAgentBridgeTask({
      sourceConversationId: 'side-chat',
      sourceMessageId: 'message-2',
      targetSessionId: 'target-session',
      task: '第二次任务',
      quotes: [],
      permissionMode: 'plan',
    }, webContents)
    service.onAgentBridgeRunStarted('target-session', second.task.id, second.task.queueMessageId, 2)
    service.onAgentBridgeRunComplete({
      sessionId: 'target-session',
      bridgeTaskId: second.task.id,
      queueMessageId: second.task.queueMessageId,
      agentRunId: 'target-session:2',
      runGeneration: 2,
      resultSubtype: 'error_during_execution',
      resultErrors: ['Authorization: Bearer secret-value'],
    })
    const failed = bridgeTaskFor(service.listAgentBridgeTasks(), 'message-2')
    expect(failed.status).toBe('failed')
    expect(failed.error).toBe('Agent 执行失败，请重试。')
    expect(failed.error).not.toContain('secret-value')

    const retryPromise = service.retryAgentBridgeTaskById(second.task.id, webContents)
    await expect(service.retryAgentBridgeTaskById(second.task.id, webContents)).rejects.toThrow('只有失败的 Agent 桥接任务可以重试')
    const retried = await retryPromise
    service.onAgentBridgeRunStarted('target-session', retried.task.id, retried.task.queueMessageId, 3)
    service.onAgentBridgeRunComplete({
      sessionId: 'target-session',
      bridgeTaskId: retried.task.id,
      queueMessageId: second.task.queueMessageId,
      agentRunId: 'target-session:2',
      runGeneration: 2,
      messages: [],
    })
    expect(bridgeTaskFor(service.listAgentBridgeTasks(), 'message-2').status).toBe('running')

    service.onAgentBridgeRunComplete({
      sessionId: 'target-session',
      bridgeTaskId: retried.task.id,
      queueMessageId: retried.task.queueMessageId,
      agentRunId: 'target-session:3',
      runGeneration: 3,
      messages: [],
    })
    expect(bridgeTaskFor(service.listAgentBridgeTasks(), 'message-2').status).toBe('completed')
  })

  test('run 在 onRunStarted 前完成时，预先登记的身份仍可完成桥接任务', async () => {
    const webContents = { isDestroyed: () => false } as unknown as WebContents
    const submitted = await service.submitAgentBridgeTask({
      sourceConversationId: 'side-chat',
      sourceMessageId: 'message-before-start',
      targetSessionId: 'target-session',
      task: '预检失败任务',
      quotes: [],
      permissionMode: 'plan',
    }, webContents)

    service.onAgentBridgeRunStarted('target-session', submitted.task.id, submitted.task.queueMessageId, 9)
    service.onAgentBridgeRunComplete({
      sessionId: 'target-session',
      bridgeTaskId: submitted.task.id,
      queueMessageId: submitted.task.queueMessageId,
      agentRunId: 'target-session:9',
      runGeneration: 9,
      resultSubtype: 'error_preflight',
      messages: [],
    })

    expect(bridgeTaskFor(service.listAgentBridgeTasks(), 'message-before-start').status).toBe('failed')
  })
})

describe('桥接任务权限跟随目标会话', () => {
  const webContents = { isDestroyed: () => false } as unknown as WebContents

  async function submitWithoutPermission(sourceMessageId: string): Promise<{ task: AgentBridgeTask }> {
    return service.submitAgentBridgeTask({
      sourceConversationId: 'side-chat',
      sourceMessageId,
      targetSessionId: 'target-session',
      task: '检查构建错误',
      quotes: [],
    }, webContents)
  }

  test('未显式指定权限时跟随目标会话，不再固定为只读计划', async () => {
    targetSessionPermissionMode = 'bypassPermissions'
    submittedAgentInputs.length = 0
    const submitted = await submitWithoutPermission('permission-follow-session')
    expect(submitted.task.permissionMode).toBe('bypassPermissions')
    expect(submittedAgentInputs.at(-1)?.permissionModeOverride).toBe('bypassPermissions')
  })

  test('目标会话处于只读计划时，桥接任务同样只读', async () => {
    targetSessionPermissionMode = 'plan'
    submittedAgentInputs.length = 0
    const submitted = await submitWithoutPermission('permission-plan-session')
    expect(submitted.task.permissionMode).toBe('plan')
    expect(submittedAgentInputs.at(-1)?.permissionModeOverride).toBe('plan')
  })

  test('目标会话未持久化权限时回落到全局默认权限', async () => {
    targetSessionPermissionMode = undefined
    const submitted = await submitWithoutPermission('permission-default')
    expect(submitted.task.permissionMode).toBe(PROMA_DEFAULT_PERMISSION_MODE)
  })

  test('调用方显式指定权限时以调用方为准', async () => {
    targetSessionPermissionMode = 'bypassPermissions'
    const submitted = await service.submitAgentBridgeTask({
      sourceConversationId: 'side-chat',
      sourceMessageId: 'permission-explicit',
      targetSessionId: 'target-session',
      task: '只出计划',
      quotes: [],
      permissionMode: 'plan',
    }, webContents)
    expect(submitted.task.permissionMode).toBe('plan')
  })
})
