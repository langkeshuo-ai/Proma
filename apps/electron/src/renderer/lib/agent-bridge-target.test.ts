import { describe, expect, test } from 'bun:test'
import type { AgentSessionMeta } from '@proma/shared'
import { PROMA_DEFAULT_PERMISSION_MODE } from '@proma/shared'
import { resolveAgentBridgeTarget } from './agent-bridge-target'

function session(patch: Partial<AgentSessionMeta> & { id: string }): AgentSessionMeta {
  return { title: patch.id, ...patch } as AgentSessionMeta
}

describe('侧边聊天桥接目标解析', () => {
  test('Given 侧边聊天开在 Agent 会话内 When 未做任何选择 Then 目标就是该会话本身', () => {
    const parent = session({ id: 'parent', workspaceId: 'w1' })
    const other = session({ id: 'other', workspaceId: 'w1' })
    const resolution = resolveAgentBridgeTarget([other, parent], 'parent')

    expect(resolution.targetSessionId).toBe('parent')
    expect(resolution.candidates[0]?.id).toBe('parent')
  })

  test('Given 同工作区多个会话 When 解析候选 Then 只保留同工作区且非子会话、非归档的会话', () => {
    const parent = session({ id: 'parent', workspaceId: 'w1' })
    const sameWorkspace = session({ id: 'same', workspaceId: 'w1' })
    const otherWorkspace = session({ id: 'other', workspaceId: 'w2' })
    const child = session({ id: 'child', workspaceId: 'w1', parentSessionId: 'parent' })
    const archived = session({ id: 'archived', workspaceId: 'w1', archived: true })

    const resolution = resolveAgentBridgeTarget([parent, sameWorkspace, otherWorkspace, child, archived], 'parent')

    expect(resolution.candidates.map((item) => item.id)).toEqual(['parent', 'same'])
  })

  test('Given 用户显式选过其它目标 When 该目标仍可用 Then 沿用该目标；失效时回到父会话', () => {
    const parent = session({ id: 'parent', workspaceId: 'w1' })
    const sameWorkspace = session({ id: 'same', workspaceId: 'w1' })
    const sessions = [parent, sameWorkspace]

    expect(resolveAgentBridgeTarget(sessions, 'parent', 'same').targetSessionId).toBe('same')
    expect(resolveAgentBridgeTarget(sessions, 'parent', 'gone').targetSessionId).toBe('parent')
  })

  test('Given 目标会话已有权限模式 When 解析权限 Then 跟随目标会话而不是固定只读计划', () => {
    const parent = session({ id: 'parent', workspaceId: 'w1', permissionMode: 'bypassPermissions' })
    const readOnly = session({ id: 'read-only', workspaceId: 'w1', permissionMode: 'plan' })
    const sessions = [parent, readOnly]

    expect(resolveAgentBridgeTarget(sessions, 'parent').permissionMode).toBe('bypassPermissions')
    expect(resolveAgentBridgeTarget(sessions, 'parent', 'read-only').permissionMode).toBe('plan')
  })

  test('Given 目标会话没有持久化权限 When 解析权限 Then 回落到全局默认权限而不是降级为只读', () => {
    const parent = session({ id: 'parent', workspaceId: 'w1' })
    expect(resolveAgentBridgeTarget([parent], 'parent').permissionMode).toBe(PROMA_DEFAULT_PERMISSION_MODE)
  })

  test('Given 会话列表尚未加载到父会话 When 解析 Then 不给虚假目标，权限仍回落默认', () => {
    const resolution = resolveAgentBridgeTarget([], 'parent')
    expect(resolution.targetSessionId).toBe('')
    expect(resolution.candidates).toEqual([])
    expect(resolution.permissionMode).toBe(PROMA_DEFAULT_PERMISSION_MODE)
  })
})
