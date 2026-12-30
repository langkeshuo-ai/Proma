import * as React from 'react'
import { describe, expect, it } from 'bun:test'
import { Provider, createStore } from 'jotai'
import { renderToString } from 'react-dom/server'
import { appModeAtom } from '../atoms/app-mode'
import { ConversationModeProvider, useConversationMode } from './conversation-mode'

function renderMode(scope?: { mode: 'agent' | 'chat'; onModeChange?: (mode: 'agent' | 'chat') => void }) {
  const store = createStore()
  store.set(appModeAtom, 'agent')
  let controls: ReturnType<typeof useConversationMode> | undefined
  function Probe(): React.ReactElement {
    controls = useConversationMode()
    return <span>{controls.mode}</span>
  }
  const probe = scope ? <ConversationModeProvider value={scope}><Probe /></ConversationModeProvider> : <Probe />
  renderToString(<Provider store={store}>{probe}</Provider>)
  if (!controls) throw new Error('模式控件未渲染')
  return { store, controls }
}

describe('会话模式切换作用域', () => {
  it('侧边聊天切 Chat 只调用本地切换，不改变全局 Agent 模式', () => {
    let sideMode = 'agent'
    const { store, controls } = renderMode({ mode: 'agent', onModeChange: (mode) => { sideMode = mode } })
    controls.changeMode('chat')
    expect(sideMode).toBe('chat')
    expect(store.get(appModeAtom)).toBe('agent')
  })
  it('侧边 Chat 的选中模式来自自身，切回 Agent 不修改全局', () => {
    let sideMode = 'chat'
    const { store, controls } = renderMode({ mode: 'chat', onModeChange: (mode) => { sideMode = mode } })
    expect(controls.mode).toBe('chat')
    controls.changeMode('agent')
    expect(sideMode).toBe('agent')
    expect(store.get(appModeAtom)).toBe('agent')
  })
  it('未接入本地切换的探索/协作嵌入视图不能切全局模式', () => {
    const { store, controls } = renderMode({ mode: 'agent' })
    expect(controls.canSwitch).toBe(false)
    controls.changeMode('chat')
    expect(store.get(appModeAtom)).toBe('agent')
  })
  it('主界面不再提供独立 Chat 切换，也不改变当前模式', () => {
    const { store, controls } = renderMode()
    expect(controls.canSwitch).toBe(false)
    controls.changeMode('chat')
    expect(store.get(appModeAtom)).toBe('agent')
  })
})
