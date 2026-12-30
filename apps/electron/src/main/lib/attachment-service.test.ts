import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import * as os from 'node:os'
import { join } from 'node:path'

type AttachmentModule = typeof import('./attachment-service')
type ConfigPathsModule = typeof import('./config-paths')

const UUID = '5f0c5e3c-9a6e-4f7a-8a1f-3c2d1b0a9e8d'
const originalHome = process.env.HOME
const originalPromaDev = process.env.PROMA_DEV

let tempHome = ''
let configDir = ''
let attachmentService: AttachmentModule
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

const base64Of = (text: string): string => Buffer.from(text).toString('base64')

beforeAll(async () => {
  tempHome = mkdtempSync(join(os.tmpdir(), 'proma-attachment-'))
  process.env.HOME = tempHome
  process.env.PROMA_DEV = '1'
  configDir = join(tempHome, '.proma-dev')
  configPaths = await import('./config-paths')
  attachmentService = await import('./attachment-service')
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

describe('config-paths 根目录约束', () => {
  test('对话消息路径拒绝穿越', () => {
    expect(() => configPaths.getConversationMessagesPath('../../evil')).toThrow(/越出允许的根目录/)
    expect(configPaths.getConversationMessagesPath(UUID)).toBe(
      join(configDir, 'conversations', `${UUID}.jsonl`),
    )
  })

  test('附件目录与相对附件路径拒绝穿越', () => {
    expect(() => configPaths.getConversationAttachmentsDir('../../proma-escape')).toThrow(/越出允许的根目录/)
    expect(() => configPaths.resolveAttachmentPath('../settings.json')).toThrow(/越出允许的根目录/)
    expect(() => configPaths.resolveAttachmentPath(join(tempHome, 'absolute.txt'))).toThrow(/相对路径/)
  })
})

describe('saveAttachment', () => {
  test('拒绝穿越的 conversationId，不在附件根目录外创建目录', () => {
    const escapeDir = join(tempHome, 'proma-escape')

    expect(() =>
      attachmentService.saveAttachment({
        conversationId: '../../proma-escape',
        filename: 'evil.txt',
        mediaType: 'text/plain',
        data: base64Of('evil'),
      }),
    ).toThrow(/非法的会话 ID/)
    expect(existsSync(escapeDir)).toBe(false)
  })

  test('扩展名白名单：非法扩展名降级为 .bin', () => {
    const saved = attachmentService.saveAttachment({
      conversationId: UUID,
      filename: 'weird.$$$',
      mediaType: 'application/octet-stream',
      data: base64Of('payload'),
    })

    expect(saved.attachment.localPath.endsWith('.bin')).toBe(true)
    expect(existsSync(configPaths.resolveAttachmentPath(saved.attachment.localPath))).toBe(true)
  })

  test('扩展名小写化并写入会话附件目录', () => {
    const saved = attachmentService.saveAttachment({
      conversationId: UUID,
      filename: '截图.PNG',
      mediaType: 'image/png',
      data: base64Of('png-bytes'),
    })

    expect(saved.attachment.localPath).toMatch(
      /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.png$/,
    )
    const fullPath = configPaths.resolveAttachmentPath(saved.attachment.localPath)
    expect(fullPath.startsWith(join(configDir, 'attachments'))).toBe(true)
    expect(readFileSync(fullPath, 'utf-8')).toBe('png-bytes')
  })
})

describe('readAttachmentAsBase64', () => {
  test('可读取附件根目录内的相对路径', () => {
    const saved = attachmentService.saveAttachment({
      conversationId: UUID,
      filename: 'note.txt',
      mediaType: 'text/plain',
      data: base64Of('hello'),
    })

    expect(attachmentService.readAttachmentAsBase64(saved.attachment.localPath)).toBe(base64Of('hello'))
  })

  test('拒绝相对路径穿越', () => {
    expect(() => attachmentService.readAttachmentAsBase64('../conversations.json')).toThrow()
    expect(() => attachmentService.readAttachmentAsBase64('../../../../etc/passwd')).toThrow()
  })

  test('允许配置目录内的绝对路径', () => {
    mkdirSync(configDir, { recursive: true })
    const inside = join(configDir, 'workspace-file.txt')
    writeFileSync(inside, 'inside', 'utf-8')

    expect(attachmentService.readAttachmentAsBase64(inside)).toBe(base64Of('inside'))
  })

  test('拒绝同前缀兄弟目录与配置目录外的绝对路径', () => {
    const siblingDir = join(tempHome, '.proma-dev-evil')
    mkdirSync(siblingDir, { recursive: true })
    writeFileSync(join(siblingDir, 'secret.txt'), 'secret', 'utf-8')

    expect(() => attachmentService.readAttachmentAsBase64(join(siblingDir, 'secret.txt'))).toThrow(
      /不在安全目录内/,
    )
    expect(() => attachmentService.readAttachmentAsBase64(join(tempHome, 'outside.txt'))).toThrow(
      /不在安全目录内/,
    )
  })
})
