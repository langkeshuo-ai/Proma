import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SDKAssistantMessage, SDKContentBlock, SDKMessage } from '@proma/shared'
import type { ToolActivity } from '@/atoms/agent-atoms'
import { buildLiveTaskActivities } from './AgentMessages'
import { AssistantTurnRenderer, type AssistantTurn, type MessageGroup } from './SDKMessageRenderer'
import { aggregateTaskItems, isTerminalTaskStatus } from './task-progress'

function activity(toolName: string, input: Record<string, unknown>, result?: string): ToolActivity {
  return {
    toolUseId: `${toolName}-${Math.random()}`,
    toolName,
    input,
    result,
    done: true,
  }
}

function assistant(content: SDKContentBlock[], parentToolUseId: string | null = null): SDKAssistantMessage {
  return { type: 'assistant', parent_tool_use_id: parentToolUseId, message: { content } }
}

function turn(assistantMessages: SDKAssistantMessage[], results: SDKMessage[] = []): AssistantTurn {
  return { type: 'assistant-turn', assistantMessages, turnMessages: [...assistantMessages, ...results] }
}

function renderTurn(content: SDKContentBlock[], isStreaming: boolean): string {
  const current = turn([assistant(content)])
  return renderToStaticMarkup(createElement(AssistantTurnRenderer, { turn: current, allMessages: current.turnMessages, isStreaming }))
}

const taskCreate: SDKContentBlock = { type: 'tool_use', id: 'create-live', name: 'TaskCreate', input: { subject: '当前任务' } }
const taskUpdate: SDKContentBlock = { type: 'tool_use', id: 'update-live', name: 'TaskUpdate', input: { taskId: '42', status: 'in_progress', activeForm: '正在检查实现' } }

describe('对话任务进度接线', () => {
  test('given history and multiple live turns when collecting overlay activities then keeps only live parent tasks in order', () => {
    const historical = turn([assistant([{ ...taskCreate, id: 'history-task' }])])
    const created = turn([assistant([
      taskCreate,
      { type: 'tool_use', id: 'child-agent', name: 'Agent', input: {} },
    ]), assistant([{ ...taskCreate, id: 'child-task' }], 'child-agent')], [{
      type: 'user', parent_tool_use_id: null,
      message: { content: [{ type: 'tool_result', tool_use_id: 'create-live', content: '创建成功' }] },
      tool_use_result: { task: { id: '42', subject: '当前任务' } },
    }])
    const updated = turn([assistant([taskUpdate])])
    const user: MessageGroup = { type: 'user', message: { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'text', text: '继续' }] } } }
    const activities = buildLiveTaskActivities([historical, created, user, updated], new Set([created, user, updated]))

    expect(activities.map((item) => item.toolUseId)).toEqual(['create-live', 'update-live'])
    expect(aggregateTaskItems(activities, false)).toEqual([
      { id: '42', subject: '当前任务', status: 'in_progress', activeForm: '正在检查实现' },
    ])
    expect(buildLiveTaskActivities([historical, created], new Set())).toEqual([])
    expect(buildLiveTaskActivities([], new Set())).toEqual([])
  })

  test('given tasks nested in a Task container when collecting overlay activities then excludes child task updates', () => {
    const current = turn([
      assistant([{ type: 'tool_use', id: 'child-task-agent', name: 'Task', input: {} }]),
      assistant([taskUpdate], 'child-task-agent'),
    ])
    expect(buildLiveTaskActivities([current], new Set([current]))).toEqual([])
  })

  test('given only task progress tools when rendering live or history then does not render an empty process shell or count', () => {
    for (const streaming of [true, false]) {
      const markup = renderTurn([taskCreate, taskUpdate], streaming)
      expect(markup).not.toContain('执行过程')
      expect(markup).not.toContain('次工具调用')
      expect(markup).not.toContain('当前任务')
    }
  })

  test('given task and unrelated tools when rendering then only counts the unrelated tool', () => {
    const markup = renderTurn([taskCreate, { type: 'tool_use', id: 'read', name: 'Read', input: { file_path: '/fixture/example.ts' } }], false)
    expect(markup).toContain('执行过程：1 次工具调用')
    expect(markup).not.toContain('2 次工具调用')
  })

  test('given task query and legacy todo tools when rendering then preserves them and the final text', () => {
    const markup = renderTurn([
      taskCreate,
      ...['TaskGet', 'TaskList', 'TodoWrite'].map((name) => ({ type: 'tool_use' as const, id: name, name, input: {} })),
      { type: 'text', text: '保留最终回复' },
    ], false)
    expect(markup).toContain('执行过程：3 次工具调用')
    expect(markup).toContain('保留最终回复')
  })
})

describe('任务进度聚合', () => {
  test('given Pi and Claude compatible TaskUpdate statuses when aggregating then preserves terminal and blocked states', () => {
    const activities = [
      activity('TaskUpdate', { taskId: 'done', subject: '完成项', status: 'completed' }),
      activity('TaskUpdate', { taskId: 'blocked', subject: '阻塞项', status: 'blocked' }),
      activity('TaskUpdate', { taskId: 'cancelled', subject: '取消项', status: 'cancelled' }),
      activity('TaskUpdate', { taskId: 'error', subject: '失败项', status: 'error' }),
    ]

    const items = aggregateTaskItems(activities, false)
    expect(items.map((item) => item.status)).toEqual(['completed', 'blocked', 'cancelled', 'error'])
    expect(isTerminalTaskStatus('completed')).toBe(true)
    expect(isTerminalTaskStatus('cancelled')).toBe(true)
    expect(isTerminalTaskStatus('error')).toBe(true)
    expect(isTerminalTaskStatus('blocked')).toBe(false)
  })

  test('given a legacy TodoWrite activity when aggregating then ignores the snapshot instead of showing false progress', () => {
    const activities = [activity('TodoWrite', {
      todos: [{ subject: '不应展示', status: 'in_progress' }],
    })]

    expect(aggregateTaskItems(activities, false)).toEqual([])
  })

  test('given a TaskCreate tool result and update when aggregating then links the SDK task id', () => {
    const activities = [
      activity('TaskCreate', { subject: '检查实现' }, JSON.stringify({ task: { id: '42', subject: '检查实现' } })),
      activity('TaskUpdate', { taskId: '42', status: 'in_progress', activeForm: '正在检查实现' }),
    ]

    expect(aggregateTaskItems(activities, false)).toEqual([
      { id: '42', subject: '检查实现', status: 'in_progress', activeForm: '正在检查实现' },
    ])
  })

  test('given an update without a current-turn create when aggregating without history then does not recover a prior turn subject', () => {
    const activities = [activity('TaskUpdate', { taskId: 'prior-task', status: 'in_progress' })]

    expect(aggregateTaskItems(activities, false)).toEqual([
      { id: 'prior-task', subject: '任务 #prior-task', status: 'in_progress', activeForm: undefined },
    ])
    expect(aggregateTaskItems(activities, false, new Map([['prior-task', '历史任务']]))).toEqual([
      { id: 'prior-task', subject: '历史任务', status: 'in_progress', activeForm: undefined },
    ])
  })
})
