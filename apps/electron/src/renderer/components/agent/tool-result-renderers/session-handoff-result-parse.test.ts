import { describe, expect, test } from 'bun:test'
import { parseSessionHandoffResult, sessionHandoffStatusLabel } from './session-handoff-result-parse'

describe('SessionHandoff 工具结果解析', () => {
  test('解析成功结果并保留打开会话入口所需字段', () => {
    const parsed = parseSessionHandoffResult(JSON.stringify({
      handoffId: 'handoff-1',
      sourceSessionId: 'source',
      sessionId: 'target-1',
      title: '继续：完成交接',
      status: 'running',
      started: true,
      reused: false,
      retried: false,
      canRetry: false,
      handoffDocumentPath: 'C:/sessions/target-1/handoff-1.md',
      note: '已创建并启动独立主会话。',
      open: { sessionId: 'target-1', title: '继续：完成交接' },
    }))

    expect(parsed?.sessionId).toBe('target-1')
    expect(parsed?.title).toBe('继续：完成交接')
    expect(parsed?.status).toBe('running')
    expect(parsed?.started).toBe(true)
    expect(parsed?.handoffDocumentPath).toContain('handoff-1.md')
  })

  test('失败结果保留错误原因', () => {
    const parsed = parseSessionHandoffResult(JSON.stringify({
      sessionId: 'target-1',
      title: '失败会话',
      status: 'failed',
      started: false,
      reused: true,
      retried: false,
      canRetry: true,
      error: '渠道不存在',
    }))
    expect(parsed?.status).toBe('failed')
    expect(parsed?.error).toBe('渠道不存在')
    expect(parsed?.canRetry).toBe(true)
  })

  test('非法 JSON、缺少会话 ID 或未知状态返回 null', () => {
    expect(parseSessionHandoffResult(undefined)).toBeNull()
    expect(parseSessionHandoffResult('not-json')).toBeNull()
    expect(parseSessionHandoffResult(JSON.stringify({ title: '无 ID', status: 'running' }))).toBeNull()
    expect(parseSessionHandoffResult(JSON.stringify({ sessionId: 'target', title: '未知', status: 'weird' }))).toBeNull()
  })

  test('状态文案覆盖全部交接状态', () => {
    expect(sessionHandoffStatusLabel('created')).toBe('已创建')
    expect(sessionHandoffStatusLabel('running')).toBe('已启动')
    expect(sessionHandoffStatusLabel('completed')).toBe('已完成')
    expect(sessionHandoffStatusLabel('failed')).toBe('启动失败')
  })
})
