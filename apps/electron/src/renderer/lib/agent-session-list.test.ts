import { describe, expect, test } from 'bun:test'
import {
  isDelegationObservationVisible,
  removeDelegatedSessionSelection,
  selectDelegatedSession,
} from './agent-session-list'

describe('子代理右侧多开状态', () => {
  test('同一父会话可以保留多个子代理且重复选择幂等', () => {
    const initial = new Map<string, string[]>()
    const withFirst = selectDelegatedSession(initial, 'parent', 'child-a')
    const withBoth = selectDelegatedSession(withFirst, 'parent', 'child-b')
    const repeated = selectDelegatedSession(withBoth, 'parent', 'child-a')

    expect(withBoth.get('parent')).toEqual(['child-a', 'child-b'])
    expect(repeated).toBe(withBoth)
  })

  test('删除子代理只关闭对应动态 Tab，保留其他子代理', () => {
    const selections = new Map([['parent', ['child-a', 'child-b']]])
    const result = removeDelegatedSessionSelection(selections, 'child-a')

    expect(result.get('parent')).toEqual(['child-b'])
    expect(result.has('child-a')).toBe(false)
  })

  test('动态 delegation Tab 在普通和分屏布局中都能被识别', () => {
    expect(isDelegationObservationVisible(true, 'delegation:child-a', null)).toBe(true)
    expect(isDelegationObservationVisible(true, 'files', { leftTab: 'files', rightTab: 'delegation:child-b' })).toBe(true)
    expect(isDelegationObservationVisible(true, 'files', { leftTab: 'files', rightTab: 'chat' })).toBe(false)
  })
})
