import { afterEach, describe, expect, test } from 'bun:test'
import type { AgentSessionDiagnostics } from '@proma/shared'
import {
  clearAgentSessionDiagnostics,
  getAgentSessionDiagnostics,
  recordAgentSessionDiagnostics,
} from './agent-context-diagnostics-registry'

function snapshot(): AgentSessionDiagnostics {
  return {
    model: 'test-model',
    contextWindow: 100_000,
    assistantTurnCount: 2,
    toolCallCount: 3,
    toolErrorCount: 1,
    compactionCount: 2,
    compactionFailureCount: 1,
    usage: {
      inputTokens: 100,
      outputTokens: 20,
      cacheReadInputTokens: 30,
      cacheCreationInputTokens: 10,
    },
  }
}

afterEach(() => {
  clearAgentSessionDiagnostics('session-a')
  clearAgentSessionDiagnostics('session-b')
})

describe('Agent 内存诊断 registry', () => {
  test('Given 未知或非法 session ID When 读取 Then 返回 null', () => {
    for (const id of ['missing', '', null, undefined, 1, {}, ['session-a']]) {
      expect(getAgentSessionDiagnostics(id)).toBeNull()
    }
  })

  test('Given Pi 内部字段 When 记录 Then 只保留共享白名单', () => {
    const expected = snapshot()
    recordAgentSessionDiagnostics('session-a', {
      ...expected,
      prompt: '不能暴露的内容',
      compactionDurationMs: 250,
      lastUsage: { usedContextTokens: 140 },
      usage: { ...expected.usage, secret: '不能暴露的字段' },
    })
    expect(getAgentSessionDiagnostics('session-a')).toEqual(expected)
  })

  test('Given 已记录快照 When 修改输入或读取结果 Then 不影响后续读取', () => {
    const input = snapshot()
    const expected = snapshot()
    recordAgentSessionDiagnostics('session-a', input)
    input.model = 'changed'
    input.usage.inputTokens = 999
    const first = getAgentSessionDiagnostics('session-a')!
    first.assistantTurnCount = 999
    first.usage.outputTokens = 999
    expect(getAgentSessionDiagnostics('session-a')).toEqual(expected)
  })

  test('Given 两个 session When 覆盖并清除一个 Then 不影响另一个', () => {
    recordAgentSessionDiagnostics('session-a', snapshot())
    recordAgentSessionDiagnostics('session-b', snapshot())
    const replacement = { ...snapshot(), toolCallCount: 8 }
    recordAgentSessionDiagnostics('session-a', replacement)
    expect(getAgentSessionDiagnostics('session-a')).toEqual(replacement)
    expect(getAgentSessionDiagnostics('session-b')).toEqual(snapshot())
    clearAgentSessionDiagnostics('session-a')
    clearAgentSessionDiagnostics('session-a')
    expect(getAgentSessionDiagnostics('session-a')).toBeNull()
    expect(getAgentSessionDiagnostics('session-b')).toEqual(snapshot())
  })

  test('Given 无模型或容量的有效统计 When 记录 Then 不伪造可选字段', () => {
    const { model: _model, contextWindow: _contextWindow, ...counts } = snapshot()
    recordAgentSessionDiagnostics('session-a', counts)
    expect(getAgentSessionDiagnostics('session-a')).toEqual(counts)
  })

  test('Given 非法或缺失计数 When 记录 Then 不覆盖上一份有效快照', () => {
    const expected = snapshot()
    recordAgentSessionDiagnostics('session-a', expected)
    for (const invalid of [undefined, null, 'snapshot', [], {}, { ...expected, usage: null }]) {
      recordAgentSessionDiagnostics('session-a', invalid)
      expect(getAgentSessionDiagnostics('session-a')).toEqual(expected)
    }
    for (const invalid of [undefined, '1', -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      for (const key of ['assistantTurnCount', 'toolCallCount', 'toolErrorCount', 'compactionCount', 'compactionFailureCount']) {
        recordAgentSessionDiagnostics('session-a', { ...expected, [key]: invalid })
        expect(getAgentSessionDiagnostics('session-a')).toEqual(expected)
      }
      for (const key of Object.keys(expected.usage)) {
        recordAgentSessionDiagnostics('session-a', { ...expected, usage: { ...expected.usage, [key]: invalid } })
        expect(getAgentSessionDiagnostics('session-a')).toEqual(expected)
      }
    }
  })

  test('Given 非法模型或容量 When 记录 Then 拒绝该快照', () => {
    for (const invalid of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '100']) {
      recordAgentSessionDiagnostics('session-a', { ...snapshot(), contextWindow: invalid })
      expect(getAgentSessionDiagnostics('session-a')).toBeNull()
    }
    recordAgentSessionDiagnostics('session-a', { ...snapshot(), model: {} })
    recordAgentSessionDiagnostics('', snapshot())
    expect(getAgentSessionDiagnostics('session-a')).toBeNull()
    expect(getAgentSessionDiagnostics('')).toBeNull()
  })
})
