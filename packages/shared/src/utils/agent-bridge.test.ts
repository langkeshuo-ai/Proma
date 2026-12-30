import { describe, expect, test } from 'bun:test'
import type { SDKMessage } from '@proma/shared'
import {
  createAgentBridgeTask,
  getAgentBridgeStatusLabel,
  getAgentRunId,
  matchesAgentBridgeCompletion,
  retryAgentBridgeTask,
  transitionAgentBridgeTask,
  summarizeAgentBridgeMessages,
} from './agent-bridge'

describe('Agent 侧边聊天桥接状态机', () => {
  const baseTask = createAgentBridgeTask({
    id: 'bridge-1',
    sourceConversationId: 'chat-1',
    sourceMessageId: 'message-1',
    targetSessionId: 'session-1',
    task: '请检查项目构建状态',
    quotes: [{ messageId: 'message-1', role: 'user', content: '请检查项目构建状态' }],
    permissionMode: 'plan',
    now: 100,
  })

  test('新任务从 submitted 进入 queued，再进入 running，最后完成', () => {
    const queued = transitionAgentBridgeTask(baseTask, 'queued', 110)
    const running = transitionAgentBridgeTask(queued, 'running', 120)
    const completed = transitionAgentBridgeTask(running, 'completed', 130, {
      result: { summary: '构建通过', generatedFiles: ['dist/report.md'] },
    })

    expect(queued.status).toBe('queued')
    expect(running.status).toBe('running')
    expect(completed.status).toBe('completed')
    expect(completed.result?.summary).toBe('构建通过')
    expect(completed.updatedAt).toBe(130)
  })

  test('非法逆向状态转换会被拒绝', () => {
    const running = transitionAgentBridgeTask(
      transitionAgentBridgeTask(baseTask, 'queued', 105),
      'running',
      110,
    )
    const completed = transitionAgentBridgeTask(running, 'completed', 115, {
      result: { summary: '完成', generatedFiles: [] },
    })

    expect(() => transitionAgentBridgeTask(completed, 'running', 120)).toThrow('非法')
  })

  test('失败任务可以显式重试并回到 submitted', () => {
    const failed = transitionAgentBridgeTask(baseTask, 'failed', 110, {
      error: 'Agent 不可用',
    })
    const retried = transitionAgentBridgeTask(failed, 'submitted', 120, {
      clearResult: true,
      clearError: true,
    })

    expect(failed.status).toBe('failed')
    expect(retried.status).toBe('submitted')
    expect(retried.error).toBeUndefined()
    expect(retried.result).toBeUndefined()
  })

  test('状态标签覆盖用户可见的五种状态', () => {
    expect(getAgentBridgeStatusLabel('submitted')).toBe('已提交')
    expect(getAgentBridgeStatusLabel('queued')).toBe('排队中')
    expect(getAgentBridgeStatusLabel('running')).toBe('执行中')
    expect(getAgentBridgeStatusLabel('completed')).toBe('已完成')
    expect(getAgentBridgeStatusLabel('failed')).toBe('失败')
  })
})

describe('Agent 侧边聊天结果摘要', () => {
  test('提取最后一条 assistant 文本和 Write/Edit 生成文件', () => {
    const messages: SDKMessage[] = [
      {
        type: 'assistant',
        message: {
          content: [
            { type: 'tool_use', name: 'Write', input: { file_path: 'C:/project/report.md' } },
            { type: 'text', text: '已生成报告。' },
          ],
        },
        parent_tool_use_id: null,
      } as SDKMessage,
    ]

    expect(summarizeAgentBridgeMessages(messages)).toEqual({
      summary: '已生成报告。',
      generatedFiles: ['C:/project/report.md'],
    })
  })

  test('没有 assistant 文本时返回可展示的默认摘要', () => {
    const result = summarizeAgentBridgeMessages([])
    expect(result.summary).toBe('Agent 已完成任务。')
    expect(result.generatedFiles).toEqual([])
  })
})


describe('Agent 侧边聊天桥接运行身份', () => {
  const task = createAgentBridgeTask({
    id: 'bridge-identity',
    sourceConversationId: 'chat-identity',
    sourceMessageId: 'message-identity',
    targetSessionId: 'session-identity',
    task: '检查运行身份',
    quotes: [],
    permissionMode: 'plan',
    now: 100,
  })
  const running = transitionAgentBridgeTask(task, 'running', 110, {
    queueMessageId: 'bridge-identity:1',
    runGeneration: 7,
    agentRunId: getAgentRunId('session-identity', 7),
  })

  test('完整身份匹配时允许完成当前任务', () => {
    expect(matchesAgentBridgeCompletion(running, {
      sessionId: 'session-identity',
      bridgeTaskId: 'bridge-identity',
      queueMessageId: 'bridge-identity:1',
      agentRunId: 'session-identity:7',
      runGeneration: 7,
    })).toBe(true)
  })

  test('旧 run、错误任务或缺少身份字段时拒绝完成', () => {
    expect(matchesAgentBridgeCompletion(running, {
      sessionId: 'session-identity',
      bridgeTaskId: 'bridge-identity',
      queueMessageId: 'bridge-identity:1',
      agentRunId: 'session-identity:6',
      runGeneration: 6,
    })).toBe(false)
    expect(matchesAgentBridgeCompletion(running, {
      sessionId: 'session-identity',
      bridgeTaskId: 'another-bridge',
      queueMessageId: 'bridge-identity:1',
      agentRunId: 'session-identity:7',
      runGeneration: 7,
    })).toBe(false)
    expect(matchesAgentBridgeCompletion(running, {
      sessionId: 'session-identity',
      bridgeTaskId: 'bridge-identity',
      queueMessageId: 'bridge-identity:1',
      runGeneration: 7,
    })).toBe(false)
  })

  test('重试任务必须清除旧 run 身份', () => {
    const failed = transitionAgentBridgeTask(running, 'failed', 120, { error: '失败' })
    const retried = retryAgentBridgeTask(failed, 130)
    expect(retried.agentRunId).toBeUndefined()
    expect(retried.runGeneration).toBeUndefined()
  })
})
