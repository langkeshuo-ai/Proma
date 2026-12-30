import { describe, expect, test } from 'bun:test'
import {
  assertSafeConversationId,
  guardMainRendererConversation,
  guardMainRendererRequest,
  isSafeConversationId,
  safeAttachmentExtension,
} from './ipc-input-guards'

const UUID = '5f0c5e3c-9a6e-4f7a-8a1f-3c2d1b0a9e8d'
const mainWindow = { isDestroyed: () => false, webContents: { id: 7 } }

describe('isSafeConversationId', () => {
  test('接受 UUID 与安全字符单段 ID', () => {
    expect(isSafeConversationId(UUID)).toBe(true)
    expect(isSafeConversationId('side-chat_1')).toBe(true)
  })

  test('拒绝穿越、分隔符、空串与非字符串', () => {
    for (const value of ['..', '../x', 'a/../../b', 'a\b', '.hidden', '', '中文', 42, null, undefined]) {
      expect(isSafeConversationId(value)).toBe(false)
    }
  })

  test('拒绝超长 ID', () => {
    expect(isSafeConversationId(`a${'b'.repeat(128)}`)).toBe(false)
  })
})

describe('assertSafeConversationId', () => {
  test('合法 ID 原样返回', () => {
    expect(assertSafeConversationId(UUID)).toBe(UUID)
  })

  test('非法 ID 抛错', () => {
    expect(() => assertSafeConversationId('../evil')).toThrow(/非法的会话 ID/)
  })
})

describe('guardMainRendererConversation', () => {
  test('主窗口 sender + 合法 ID 通过', () => {
    expect(guardMainRendererConversation({ sender: { id: 7 } }, mainWindow, UUID)).toBe(UUID)
  })

  test('非主窗口 sender 被拒绝', () => {
    expect(() => guardMainRendererConversation({ sender: { id: 8 } }, mainWindow, UUID)).toThrow()
    expect(() => guardMainRendererConversation({ sender: { id: 7 } }, null, UUID)).toThrow()
  })

  test('主窗口 sender + 非法 ID 被拒绝', () => {
    expect(() => guardMainRendererConversation({ sender: { id: 7 } }, mainWindow, '../evil')).toThrow(/非法的会话 ID/)
  })
})

describe('guardMainRendererRequest', () => {
  test('只允许主窗口 sender', () => {
    expect(() => guardMainRendererRequest({ sender: { id: 7 } }, mainWindow)).not.toThrow()
    expect(() => guardMainRendererRequest({ sender: { id: 8 } }, mainWindow)).toThrow()
    expect(() => guardMainRendererRequest({ sender: { id: 7 } }, null)).toThrow()
  })
})

describe('safeAttachmentExtension', () => {
  test('保留白名单扩展名并小写化', () => {
    expect(safeAttachmentExtension('photo.PNG')).toBe('.png')
    expect(safeAttachmentExtension('archive.tar.gz')).toBe('.gz')
  })

  test('未知扩展名与畸形输入降级为 .bin', () => {
    for (const name of ['README', 'x.$$$', `x.${'a'.repeat(20)}`, '', null, undefined]) {
      expect(safeAttachmentExtension(name)).toBe('.bin')
    }
  })

  test('带路径的文件名只取扩展名', () => {
    expect(safeAttachmentExtension('dir/../../evil.txt')).toBe('.txt')
  })
})
