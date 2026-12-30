import { afterAll, beforeAll, expect, mock, test } from 'bun:test'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import * as os from 'node:os'
import { dirname, join } from 'node:path'
import type { ChatMessage } from '@proma/shared'

type ConversationModule = typeof import('./conversation-manager')
type ConfigPathsModule = typeof import('./config-paths')

const originalHome = process.env.HOME
const originalPromaDev = process.env.PROMA_DEV

let tempHome = ''
let conversationManager: ConversationModule
let configPaths: ConfigPathsModule

mock.module('electron', () => ({
  app: { isPackaged: true, getPath: () => join(tempHome, 'app-support') },
  dialog: {
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
  },
  BrowserWindow: {
    getFocusedWindow: () => null,
    fromWebContents: () => null,
  },
  // 兼容同进程内其他测试文件对 electron 静态导出的需求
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
  tempHome = mkdtempSync(join(os.tmpdir(), 'proma-conversation-'))
  process.env.HOME = tempHome
  process.env.PROMA_DEV = '1'
  configPaths = await import('./config-paths')
  conversationManager = await import('./conversation-manager')
})

afterAll(() => {
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
  if (originalPromaDev === undefined) delete process.env.PROMA_DEV
  else process.env.PROMA_DEV = originalPromaDev
  rmSync(tempHome, { recursive: true, force: true })
  // 避免 electron / node:os 的 mock 泄漏到后续测试文件
  mock.restore()
})

test('saveConversationMessages 原子写入后内容正确且无临时文件残留', () => {
  const meta = conversationManager.createConversation('原子写测试')
  const first: ChatMessage[] = [{ id: 'm1', role: 'user', content: '第一版', createdAt: 1 }]
  conversationManager.saveConversationMessages(meta.id, first)

  const filePath = configPaths.getConversationMessagesPath(meta.id)
  expect(conversationManager.getConversationMessages(meta.id)).toEqual(first)
  expect(readFileSync(filePath, 'utf-8')).toBe(`${JSON.stringify(first[0])}\n`)

  const second: ChatMessage[] = [...first, { id: 'm2', role: 'assistant', content: '第二版', createdAt: 2 }]
  conversationManager.saveConversationMessages(meta.id, second)

  expect(conversationManager.getConversationMessages(meta.id)).toEqual(second)
  const leftovers = readdirSync(dirname(filePath)).filter(
    (name) => name.includes('.proma-') && name.endsWith('.tmp'),
  )
  expect(leftovers).toEqual([])
})

test('保存空列表会清空消息文件', () => {
  const meta = conversationManager.createConversation('清空测试')
  conversationManager.saveConversationMessages(meta.id, [
    { id: 'm1', role: 'user', content: '待删除', createdAt: 1 },
  ])
  conversationManager.saveConversationMessages(meta.id, [])

  expect(conversationManager.getConversationMessages(meta.id)).toEqual([])
  expect(readFileSync(configPaths.getConversationMessagesPath(meta.id), 'utf-8')).toBe('')
})

test('非法会话 ID 拒绝覆写', () => {
  // 路径在进入写入逻辑前就被 config-paths 的根目录约束拒绝
  expect(() => conversationManager.saveConversationMessages('../../evil', [])).toThrow()
})
