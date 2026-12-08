import { describe, expect, test } from 'bun:test'
import type { TabItem } from '../atoms/tab-atoms'
import { getAgentFallbackTab, getAgentVoiceTarget, getPrimaryAreaMode } from './main-area-navigation'

const tabs: TabItem[] = [
  { id: 'chat', type: 'chat', sessionId: 'chat', title: '旧聊天' },
  { id: 'preview', type: 'preview', sessionId: 'other', title: '文件' },
  { id: 'first', type: 'agent', sessionId: 'first', title: '任务一' },
  { id: 'preferred', type: 'agent', sessionId: 'preferred', title: '任务二' },
]

describe('主区旧 Chat 导航回退', () => {
  test('主区导航模式固定为 Agent', () => {
    expect(getPrimaryAreaMode()).toBe('agent')
  })
  test('Given 存在当前 Agent When 拦截 Chat Then 优先保留该 Agent', () => {
    expect(getAgentFallbackTab(tabs, 'preferred')?.id).toBe('preferred')
  })
  test('Given 当前 Agent 已失效 When 拦截 Chat Then 跳过 Chat 和预览并选择首个 Agent', () => {
    expect(getAgentFallbackTab(tabs, 'missing')?.id).toBe('first')
  })
  test('Given 没有 Agent 标签 When 拦截 Chat Then 返回空以显示 Agent landing', () => {
    expect(getAgentFallbackTab(tabs.slice(0, 2), null)).toBeNull()
    expect(getAgentFallbackTab([], 'missing')).toBeNull()
  })

  test('Given 语音目标是 Chat When 选择主区目标 Then 回退到 Agent', () => {
    expect(getAgentVoiceTarget(tabs, tabs[0]!, 'preferred')?.id).toBe('preferred')
    expect(getAgentVoiceTarget(tabs, tabs[0]!, 'missing')?.id).toBe('first')
  })

  test('Given 语音目标是 Chat 且没有 Agent When 选择主区目标 Then 返回空', () => {
    expect(getAgentVoiceTarget(tabs.slice(0, 2), tabs[0]!, null)).toBeNull()
  })
})
