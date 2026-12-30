import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { Provider, createStore } from 'jotai'
import { renderToString } from 'react-dom/server'
import type { ConversationMeta } from '@proma/shared'
import { appModeAtom } from '../../atoms/app-mode'
import { conversationsAtom } from '../../atoms/chat-atoms'
import { draftSessionIdsAtom } from '../../atoms/draft-session-atoms'
import { ConversationModeProvider } from '../../contexts/conversation-mode'
import { ConversationModeSwitcher } from '../welcome/ConversationModeSwitcher'
import { QuickTaskApp } from '../quick-task/QuickTaskApp'
import { LeftSidebar } from './LeftSidebar'
import { sidebarCollapsedAtom } from '../../atoms/tab-atoms'
import { TooltipProvider } from '../ui/tooltip'

const archivedHistory: ConversationMeta = {
  id: 'synthetic-history',
  title: '保留的旧聊天',
  createdAt: 1,
  updatedAt: 2,
  archived: true,
}

function renderEntry(element: React.ReactElement, history: ConversationMeta[] = [], draftIds: string[] = [], collapsed = false, mode: 'agent' | 'chat' = 'agent'): string {
  const store = createStore()
  store.set(appModeAtom, mode)
  store.set(conversationsAtom, history)
  store.set(draftSessionIdsAtom, new Set(draftIds))
  store.set(sidebarCollapsedAtom, collapsed)
  return renderToString(<Provider store={store}><TooltipProvider>{element}</TooltipProvider></Provider>)
}

describe('独立 Chat 入口精简', () => {
  test('Given 展开的侧栏 When 渲染 Then 不显示多余的 Agent-only 模式控件且保留折叠按钮', () => {
    const html = renderEntry(<LeftSidebar width={260} />)
    expect(html).not.toContain('mode-btn-selected')
    expect(html).not.toContain('>Agent</button>')
    expect(html).toContain('sidebar-collapse-button')
  })

  test('Given 折叠的侧栏 When 渲染 Then 保留 Agent 项目导航', () => {
    const html = renderEntry(<LeftSidebar width={260} />, [], [], true)
    expect(html).toContain('打开 Agent（悬停查看项目）')
    expect(html).toContain('新建任务')
  })

  test.each([true, false])('Given 有旧聊天 When 侧栏折叠=%j Then 无历史入口且保留新建任务', (collapsed) => {
    const html = renderEntry(<LeftSidebar width={260} />, [{ ...archivedHistory, archived: false }], [], collapsed)
    expect(html).not.toContain('历史对话')
    expect(html).not.toContain('打开历史对话')
    expect(html).toContain('新建任务')
  })

  test.each([true, false])('Given 遗留 Chat 模式 When 侧栏折叠=%j Then 仍只显示 Agent 导航', (collapsed) => {
    const html = renderEntry(<LeftSidebar width={260} />, [archivedHistory], [], collapsed, 'chat')
    expect(html).not.toContain('已归档 (1)')
    expect(html).not.toContain('chat-history-heading')
    expect(html).not.toContain('历史对话')
    expect(html).not.toContain(archivedHistory.title)
    expect(html).toContain('新建任务')
  })

  test('Given 主输入框 When 渲染模式控件 Then 不再展示全局 Chat 切换器', () => {
    expect(renderEntry(<ConversationModeSwitcher />)).toBe('')
  })

  test('Given 旁聊局部作用域 When 渲染模式控件 Then 保留问答与 Agent 选项', () => {
    const html = renderEntry(
      <ConversationModeProvider value={{ mode: 'chat', onModeChange: () => {} }}>
        <ConversationModeSwitcher />
      </ConversationModeProvider>,
    )
    expect(html).toContain('Chat 问答')
    expect(html).toContain('Agent')
    expect(html.match(/<button\b/g)).toHaveLength(2)
    expect(html).toContain('aria-pressed="true"')
  })

  test('Given 设置导航 When 渲染 Then 不提供新手引导或重放入口', async () => {
    Object.assign(globalThis, { __APP_VERSION__: '0.19.81' })
    const { SettingsPanel } = await import('../settings/SettingsPanel')
    const html = renderEntry(<SettingsPanel />)
    expect(html).not.toContain('Proma 新手引导')
    expect(html).not.toContain('重放引导')
  })

  test('Given 快速任务窗口 When 渲染 Then 不展示 Chat 模式或 Chat 快捷键', () => {
    const html = renderEntry(<QuickTaskApp />)
    expect(html).toContain('Agent')
    expect(html).not.toContain('Chat')
    expect(html).toContain('Enter 发送')
  })
})
