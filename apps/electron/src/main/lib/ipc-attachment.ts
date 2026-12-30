/**
 * 附件相关 IPC 注册。
 *
 * 从 ipc.ts 拆出纯附件读写/对话框 handler，避免主进程装配文件继续膨胀；
 * 所有入口仍复用现有 sender 校验与 attachment-service 路径约束。
 */

import { ipcMain } from 'electron'
import {
  CHAT_IPC_CHANNELS,
  type AttachmentSaveInput,
  type AttachmentSaveResult,
  type FileDialogResult,
} from '@proma/shared'
import {
  deleteAttachment,
  openFileDialog,
  readAttachmentAsBase64,
  saveAttachment,
} from './attachment-service'
import { extractTextFromAttachment } from './document-parser'
import { getMainWindow } from './main-window-store'
import { guardMainRendererRequest } from './ipc-input-guards'

export function registerAttachmentIpcHandlers(): void {
  ipcMain.handle(
    CHAT_IPC_CHANNELS.SAVE_ATTACHMENT,
    async (event, input: AttachmentSaveInput): Promise<AttachmentSaveResult> => {
      guardMainRendererRequest(event, getMainWindow())
      return saveAttachment(input)
    },
  )

  ipcMain.handle(
    CHAT_IPC_CHANNELS.READ_ATTACHMENT,
    async (event, localPath: string): Promise<string> => {
      guardMainRendererRequest(event, getMainWindow())
      return readAttachmentAsBase64(localPath)
    },
  )

  ipcMain.handle(
    CHAT_IPC_CHANNELS.SAVE_IMAGE_AS,
    async (event, localPath: string, defaultFilename: string): Promise<boolean> => {
      guardMainRendererRequest(event, getMainWindow())
      const { dialog, BrowserWindow } = await import('electron')
      const { writeFileSync } = await import('node:fs')
      const { extname: pathExtname } = await import('node:path')

      const win = BrowserWindow.fromWebContents(event.sender)
      const ext = pathExtname(defaultFilename).replace('.', '').toLowerCase()
      const filterMap: Record<string, string> = { jpg: 'JPEG', jpeg: 'JPEG', png: 'PNG', gif: 'GIF', webp: 'WebP', bmp: 'BMP' }
      const filterName = filterMap[ext] ?? 'Image'

      const result = await dialog.showSaveDialog(win ?? BrowserWindow.getFocusedWindow()!, {
        defaultPath: defaultFilename,
        filters: [
          { name: `${filterName} 图片`, extensions: [ext || 'png'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      })

      if (result.canceled || !result.filePath) return false

      const base64 = readAttachmentAsBase64(localPath)
      writeFileSync(result.filePath, Buffer.from(base64, 'base64'))
      return true
    },
  )

  ipcMain.handle(
    CHAT_IPC_CHANNELS.DELETE_ATTACHMENT,
    async (event, localPath: string): Promise<void> => {
      guardMainRendererRequest(event, getMainWindow())
      deleteAttachment(localPath)
    },
  )

  ipcMain.handle(
    CHAT_IPC_CHANNELS.OPEN_FILE_DIALOG,
    async (event): Promise<FileDialogResult> => {
      guardMainRendererRequest(event, getMainWindow())
      return openFileDialog()
    },
  )

  ipcMain.handle(
    CHAT_IPC_CHANNELS.EXTRACT_ATTACHMENT_TEXT,
    async (event, localPath: string): Promise<string> => {
      guardMainRendererRequest(event, getMainWindow())
      return extractTextFromAttachment(localPath)
    },
  )
}
