import { describe, expect, test } from 'bun:test'
import { parseActivitySessionAction, ACTIVITY_SESSION_ACTION_EVENT } from './activity-session-actions'

describe('活动面板复用既有会话操作', () => {
  test('given valid session action then keeps target and rename data for existing handlers', () => {
    expect(ACTIVITY_SESSION_ACTION_EVENT).toBe('proma:activity-session-action')
    expect(parseActivitySessionAction({ action: 'rename', sessionId: 'child', title: '新的子代理标题' })).toEqual({ action: 'rename', sessionId: 'child', title: '新的子代理标题' })
    expect(parseActivitySessionAction({ action: 'delete', sessionId: 'child' })).toEqual({ action: 'delete', sessionId: 'child' })
  })
  test('given malformed action or empty rename then refuses dispatch to session handlers', () => {
    expect(parseActivitySessionAction(null)).toBeNull()
    expect(parseActivitySessionAction({ action: 'unknown', sessionId: 'child' })).toBeNull()
    expect(parseActivitySessionAction({ action: 'delete', sessionId: '' })).toBeNull()
    expect(parseActivitySessionAction({ action: 'rename', sessionId: 'child', title: ' ' })).toBeNull()
  })
})
