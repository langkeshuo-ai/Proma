import { describe, expect, test } from 'bun:test'
import type { AgentSessionMeta, SDKAssistantMessage, SDKMessage } from '@proma/shared'
import type { SessionIndicatorStatus } from '@/atoms/agent-atoms'
import { buildActivityTasks, buildActivityTokenUsage, getActivityContextUsage, getActivityDelegations, getActivityDelegationStatus, mergeActivityMessages, shouldRevealActivityPanel } from './activity-panel-data'

function user(uuid: string, synthetic = false): SDKMessage {
  return { type: 'user', uuid, parent_tool_use_id: null, isSynthetic: synthetic, message: { content: [{ type: 'text', text: uuid }] } }
}
function tool(id: string, name: string, input: Record<string, unknown>, parent: string | null = null): SDKMessage {
  return { type: 'assistant', uuid: id, parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id, name, input }] } }
}
function result(id: string, taskId: string): SDKMessage {
  return { type: 'user', uuid: `${id}-result`, parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: id, content: JSON.stringify({ task: { id: taskId } }) }] } }
}
function session(id: string, extra: Partial<AgentSessionMeta> = {}): AgentSessionMeta {
  return { id, title: id, createdAt: 1, updatedAt: 2, ...extra } as AgentSessionMeta
}

describe('活动面板的真实任务数据', () => {
  test('given persisted and live snapshots when merging then replaces the same UUID without duplicate tools', () => {
    const old = tool('create', 'TaskCreate', { subject: '旧标题' })
    const live = tool('create', 'TaskCreate', { subject: '新标题' })
    expect(mergeActivityMessages([user('request'), old], [live])).toEqual([user('request'), live])
    expect(buildActivityTasks([user('request'), old], [live, result('create', '42')])).toEqual([
      { id: '42', subject: '新标题', status: 'pending', activeForm: undefined },
    ])
  })
  test('given task tools across synthetic and system boundaries when updating then keeps created tasks and their true statuses', () => {
    const messages = [user('request'), tool('a', 'TaskCreate', { subject: '检查实现' }), result('a', '42'), user('skill', true),
      tool('b', 'TaskCreate', { subject: '安装验证' }), result('b', '43'),
      tool('u', 'TaskUpdate', { taskId: '42', status: 'in_progress', activeForm: '正在检查实现' })]
    expect(buildActivityTasks(messages, []).map((item) => [item.id, item.subject, item.status])).toEqual([
      ['42', '检查实现', 'in_progress'], ['43', '安装验证', 'pending'],
    ])
  })
  test('given a new human request without tasks then does not show the previous request checklist', () => {
    expect(buildActivityTasks([user('old'), tool('a', 'TaskCreate', { subject: '旧任务' }), result('a', '1'), user('new')], [])).toEqual([])
  })
  test('given an update of an older task when a new request continues it then restores its subject without unrelated old tasks', () => {
    expect(buildActivityTasks([user('old'), tool('a', 'TaskCreate', { subject: '历史任务' }), result('a', '1'), user('new')],
      [tool('u', 'TaskUpdate', { taskId: '1', status: 'blocked' })])).toEqual([
      { id: '1', subject: '历史任务', status: 'blocked', activeForm: undefined },
    ])
  })
  test('given nested agent tools, deleted tasks and failed tool results then excludes them from parent progress', () => {
    const failed: SDKMessage = { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 'bad', content: 'refused', is_error: true }] } }
    expect(buildActivityTasks([user('request'), tool('nested', 'TaskCreate', { subject: '子代理任务' }, 'agent'),
      tool('bad', 'TaskCreate', { subject: '未成功创建' }), failed,
      tool('a', 'TaskCreate', { subject: '被删除' }), result('a', '1'), tool('u', 'TaskUpdate', { taskId: '1', status: 'deleted' })], [])).toEqual([])
  })
  test('given old live run messages when a new run starts then ignores stale task tools', () => {
    const old = { ...tool('old', 'TaskCreate', { subject: '旧轮次' }), _promaLiveRunGeneration: 1 }
    expect(buildActivityTasks([user('request')], [old], { runGeneration: 2 })).toEqual([])
  })
})

describe('活动面板的子代理和显示边界', () => {
  test('given closed tabs and archived children then lists all actual direct delegations but not side chats or another parent children', () => {
    const children = [session('parent'), session('a', { parentSessionId: 'parent', sourceDelegationId: 'd1', archived: true }),
      session('b', { parentSessionId: 'parent', sourceDelegationId: 'd2' }), session('chat', { parentSessionId: 'parent', isSideChat: true }),
      session('other', { parentSessionId: 'another', sourceDelegationId: 'd3' })]
    expect(getActivityDelegations(children, 'parent').map((item) => item.id)).toEqual(['a', 'b'])
  })
  test('given viewed completed, failed, cancelled and live blocked children then does not confuse idle with successful completion', () => {
    const statuses = new Map<string, SessionIndicatorStatus>([['blocked', 'blocked'], ['done', 'idle']])
    expect(getActivityDelegationStatus(session('done', { delegationStatus: 'completed' }), statuses)).toBe('completed')
    expect(getActivityDelegationStatus(session('failed', { delegationStatus: 'failed' }), statuses)).toBe('failed')
    expect(getActivityDelegationStatus(session('cancelled', { delegationStatus: 'cancelled' }), statuses)).toBe('cancelled')
    expect(getActivityDelegationStatus(session('blocked', { delegationStatus: 'running' }), statuses)).toBe('blocked')
  })
  test('given activity appears once when no explicit workspace tab then reveals it but never steals another selected tab or reopens on token updates', () => {
    expect(shouldRevealActivityPanel(false, true, undefined, false)).toBe(true)
    expect(shouldRevealActivityPanel(false, true, 'browser:one', false)).toBe(false)
    expect(shouldRevealActivityPanel(true, true, 'activity', false)).toBe(false)
    expect(shouldRevealActivityPanel(false, false, undefined, false)).toBe(false)
    expect(shouldRevealActivityPanel(false, true, 'activity', true)).toBe(false)
  })
})

function assistantUsage(uuid: string, usage?: SDKAssistantMessage['message']['usage'], extra: Partial<SDKAssistantMessage> = {}): SDKAssistantMessage {
  return { type: 'assistant', uuid, parent_tool_use_id: null, message: { content: [], usage }, ...extra }
}

describe('活动面板用量口径', () => {
  test('given cached and live assistant usage then replaces UUID snapshots and counts each cache bucket once', () => {
    const old = assistantUsage('same', { input_tokens: 1000, output_tokens: 500 })
    const live = assistantUsage('same', { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 40 })
    const resultMessage: SDKMessage = { type: 'result', subtype: 'success', usage: { input_tokens: 999, output_tokens: 999 } }
    expect(buildActivityTokenUsage([old, assistantUsage('history', { input_tokens: 1, output_tokens: 2 }), resultMessage], [live])).toEqual({
      inputTokens: 11, outputTokens: 22, cacheReadInputTokens: 30, cacheCreationInputTokens: 40, totalTokens: 103,
    })
  })
  test('given nested, replay and missing usage then does not count them or pretend unknown is zero', () => {
    expect(buildActivityTokenUsage([assistantUsage('empty'), assistantUsage('nested', { input_tokens: 100 }, { parent_tool_use_id: 'agent' }), assistantUsage('replay', { input_tokens: 100 }, { isReplay: true })], [])).toBeNull()
    expect(buildActivityTokenUsage([assistantUsage('zero', { input_tokens: 0, output_tokens: 0 })], [])).toEqual({
      inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, totalTokens: 0,
    })
  })
  test('given malformed token counts then excludes invalid values without rendering NaN or negative totals', () => {
    expect(buildActivityTokenUsage([assistantUsage('invalid', { input_tokens: Number.NaN })], [])).toBeNull()
    expect(buildActivityTokenUsage([assistantUsage('valid', { input_tokens: 10, output_tokens: -3, cache_read_input_tokens: Infinity })], [])?.totalTokens).toBe(10)
  })
  test('given caches-inclusive current context then uses it directly, preserves zero, and never invents capacity', () => {
    expect(getActivityContextUsage({ inputTokens: 64000, contextWindow: 128000 })).toEqual({ usedTokens: 64000, contextWindow: 128000, remainingTokens: 64000, ratio: 0.5 })
    expect(getActivityContextUsage({ inputTokens: 0, contextWindow: 128000 }).ratio).toBe(0)
    expect(getActivityContextUsage({ inputTokens: 10 }).ratio).toBeUndefined()
    expect(getActivityContextUsage({ inputTokens: -1, contextWindow: 0 }).remainingTokens).toBeUndefined()
    expect(getActivityContextUsage({ inputTokens: 150, contextWindow: 100 })).toEqual({ usedTokens: 150, contextWindow: 100, remainingTokens: 0, ratio: 1.5 })
  })
})
