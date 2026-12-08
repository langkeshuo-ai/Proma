/**
 * Agent 会话索引落盘的回归测试。
 *
 * 索引是整文件重写：这里只断言「不必要或可合并的写盘被消除」，同时校验落盘内容仍然正确。
 */

import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import * as os from 'node:os'
import { join } from 'node:path'
import type { AgentMessage } from '@proma/shared'

type AgentSessionManager = typeof import('./agent-session-manager')

let manager: AgentSessionManager
let tempHome: string
const originalHome = process.env.HOME
const originalPromaDev = process.env.PROMA_DEV

function indexPath(): string {
  return join(tempHome, '.proma', 'agent-sessions.json')
}

function readIndexFromDisk(): { sessions: Array<{ id: string; workspaceId?: string }> } {
  return JSON.parse(readFileSync(indexPath(), 'utf-8')) as { sessions: Array<{ id: string; workspaceId?: string }> }
}

function writeAgentSessionsIndex(sessions: Array<Record<string, unknown>>): void {
  mkdirSync(join(tempHome, '.proma'), { recursive: true })
  writeFileSync(indexPath(), JSON.stringify({ version: 1, sessions }), 'utf-8')
}

function writeAgentWorkspacesIndex(): void {
  mkdirSync(join(tempHome, '.proma'), { recursive: true })
  writeFileSync(
    join(tempHome, '.proma', 'agent-workspaces.json'),
    JSON.stringify({
      version: 2,
      workspaces: [
        { id: 'ws-a', name: '项目 A', slug: 'ws-a', createdAt: 1, updatedAt: 1 },
        { id: 'ws-b', name: '项目 B', slug: 'ws-b', createdAt: 1, updatedAt: 1 },
      ],
    }),
    'utf-8',
  )
}

function writeChatMessages(conversationId: string, count: number): void {
  const dir = join(tempHome, '.proma', 'conversations')
  mkdirSync(dir, { recursive: true })
  const rows = Array.from({ length: count }, (_, index) => JSON.stringify({
    id: `chat-msg-${index}`,
    role: index % 2 === 0 ? 'user' : 'assistant',
    content: `第 ${index} 条消息`,
    createdAt: Date.now() + index,
  }))
  writeFileSync(join(dir, `${conversationId}.jsonl`), rows.join('\n') + '\n', 'utf-8')
}

/** 冻结 Date.now，让「同一毫秒内的重复更新」可以被确定性地复现。 */
function withFrozenNow<T>(now: number, run: () => T): T {
  const originalNow = Date.now
  Date.now = () => now
  try {
    return run()
  } finally {
    Date.now = originalNow
  }
}

mock.module('electron', () => ({
  app: {
    isPackaged: true,
    getPath: () => join(process.env.HOME ?? tempHome, 'Library', 'Application Support'),
  },
  BrowserWindow: class {},
  clipboard: {},
  dialog: {},
  nativeImage: { createFromPath: () => ({}) },
  nativeTheme: {},
  powerMonitor: {},
  powerSaveBlocker: {},
  screen: {},
  shell: {},
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString('utf-8'),
  },
}))

mock.module('node:os', () => ({
  ...os,
  homedir: () => tempHome,
}))

beforeAll(async () => {
  tempHome = mkdtempSync(join(os.tmpdir(), 'proma-agent-index-write-'))
  process.env.HOME = tempHome
  process.env.PROMA_DEV = '0'
  writeAgentWorkspacesIndex()
  manager = await import('./agent-session-manager')
})

afterAll(() => {
  if (originalHome === undefined) {
    delete process.env.HOME
  } else {
    process.env.HOME = originalHome
  }
  if (originalPromaDev === undefined) {
    delete process.env.PROMA_DEV
  } else {
    process.env.PROMA_DEV = originalPromaDev
  }
  rmSync(tempHome, { recursive: true, force: true })
})

describe('Agent 会话索引落盘合并', () => {
  test('Given 同一毫秒内重复提交相同字段 When 更新元数据 Then 值未变化的第二次不再落盘', () => {
    const session = manager.createAgentSession('空操作测试')
    const writesBefore = manager.getAgentSessionsIndexWriteCountForTest()

    withFrozenNow(Date.now() + 1000, () => {
      const first = manager.updateAgentSessionMeta(session.id, { title: '新标题' })
      const second = manager.updateAgentSessionMeta(session.id, { title: '新标题' })

      expect(second).toBe(first)
      expect(second.updatedAt).toBe(first.updatedAt)
      expect(manager.getAgentSessionsIndexWriteCountForTest()).toBe(writesBefore + 1)
    })

    expect(manager.getAgentSessionMeta(session.id)?.title).toBe('新标题')
    const onDisk = readIndexFromDisk().sessions.find((item) => item.id === session.id)
    expect(onDisk).toBeDefined()
  })

  test('Given 同一毫秒内连续提交不同字段 When 更新元数据 Then 每次都落盘并保留最后一次内容', () => {
    const session = manager.createAgentSession('真实变更测试')
    const writesBefore = manager.getAgentSessionsIndexWriteCountForTest()

    withFrozenNow(Date.now() + 2000, () => {
      manager.updateAgentSessionMeta(session.id, { title: '第一次' })
      manager.updateAgentSessionMeta(session.id, { title: '第二次' })
    })

    expect(manager.getAgentSessionsIndexWriteCountForTest()).toBe(writesBefore + 2)
    expect(manager.getAgentSessionMeta(session.id)?.title).toBe('第二次')
  })

  test('Given 委派子会话树 When 迁移到另一工作区 Then 整棵树只落盘一次且磁盘内容正确', () => {
    writeAgentSessionsIndex([
      { id: 'move-root', title: '根会话', workspaceId: 'ws-a', createdAt: 1, updatedAt: 1 },
      { id: 'move-child-1', title: '子会话 1', workspaceId: 'ws-a', createdAt: 2, updatedAt: 2, parentSessionId: 'move-root', rootSessionId: 'move-root', sourceDelegationId: 'delegation-1' },
      { id: 'move-child-2', title: '子会话 2', workspaceId: 'ws-a', createdAt: 3, updatedAt: 3, parentSessionId: 'move-root', rootSessionId: 'move-root', sourceDelegationId: 'delegation-2' },
    ])
    // 预热缓存，确保计数只包含迁移本身触发的写盘。
    manager.listAgentSessions()
    const writesBefore = manager.getAgentSessionsIndexWriteCountForTest()

    const root = manager.moveSessionToWorkspace('move-root', 'ws-b')

    expect(root.workspaceId).toBe('ws-b')
    expect(manager.getAgentSessionsIndexWriteCountForTest()).toBe(writesBefore + 1)
    const moved = readIndexFromDisk().sessions.filter((item) => item.workspaceId === 'ws-b').map((item) => item.id)
    expect(moved.sort()).toEqual(['move-child-1', 'move-child-2', 'move-root'])
  })

  test('Given 一份包含多条消息的 Chat 对话 When 迁移到 Agent 会话 Then 只落盘一次且消息全部写入', () => {
    const session = manager.createAgentSession('迁移目标会话')
    writeChatMessages('chat-batch', 20)
    const writesBefore = manager.getAgentSessionsIndexWriteCountForTest()

    manager.migrateChatToAgentSession('chat-batch', session.id)

    expect(manager.getAgentSessionsIndexWriteCountForTest()).toBe(writesBefore + 1)
    expect(manager.getAgentSessionMessages(session.id).length).toBe(20)
    expect(manager.getAgentSessionMeta(session.id)?.updatedAt).toBeGreaterThanOrEqual(session.updatedAt)
  })

  test('Given 已归档会话 When 追加一条 AgentMessage Then 恢复活跃并刷新 updatedAt', () => {
    const session = manager.createAgentSession('追加快照会话')
    const archived = manager.updateAgentSessionMeta(session.id, { archived: true })

    const message: AgentMessage = { id: 'append-1', role: 'user', content: '你好', createdAt: Date.now() }
    manager.appendAgentMessage(session.id, message)

    const meta = manager.getAgentSessionMeta(session.id)!
    expect(meta.archived).toBe(false)
    expect(meta.updatedAt).toBeGreaterThanOrEqual(archived.updatedAt)
    expect(manager.getAgentSessionMessages(session.id).map((item) => item.id)).toEqual(['append-1'])
  })
})
