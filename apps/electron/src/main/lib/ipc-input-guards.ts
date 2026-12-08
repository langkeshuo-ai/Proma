/**
 * IPC 输入校验守卫
 *
 * 只服务受 renderer 输入影响的少量主进程 handler（对话消息、附件）。
 * 目的是把「sender 身份 + 会话 ID + 附件扩展名」三类校验收敛到一处，
 * 避免每个 handler 各写一遍。模块保持纯函数，不依赖 electron 运行时，
 * 便于 bun test 直接覆盖。
 */

import { extname } from 'node:path'
import { assertMainRendererSender } from '../ipc-sender-auth'

/** 结构化的主窗口描述，只依赖 assertMainRendererSender 需要的最小接口 */
export interface MainWindowLike {
  isDestroyed(): boolean
  webContents: { id: number }
}

/** ipcMain.handle 回调中与校验相关的最小 event 结构 */
export interface IpcSenderEvent {
  sender: { id: number }
}

/** 标准 UUID（randomUUID 生成的会话 ID） */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * 历史兼容：早期或外部导入的会话 ID 允许安全字符单段形式。
 * 首字符必须是字母或数字，且不允许 `.`、`/`、`\`，因此不可能构造 `..`。
 */
const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

/** 允许落盘的附件扩展名：单段小写字母/数字，长度受限 */
const SAFE_EXTENSION_PATTERN = /^\.[a-z0-9]{1,12}$/

export function isSafeConversationId(value: unknown): value is string {
  if (typeof value !== 'string') return false
  return UUID_PATTERN.test(value) || SAFE_ID_PATTERN.test(value)
}

/**
 * 校验会话 ID，非法时抛错。返回值便于链式使用。
 */
export function assertSafeConversationId(value: unknown, field = 'conversationId'): string {
  if (!isSafeConversationId(value)) {
    throw new Error(`非法的会话 ID（${field}）：只接受 UUID 或安全字符单段 ID`)
  }
  return value
}

/** 无会话 ID 的敏感 IPC 只做 sender 校验（附件读取、窗口级操作）。 */
export function guardMainRendererRequest(
  event: IpcSenderEvent,
  mainWindow: MainWindowLike | null,
): void {
  assertMainRendererSender(mainWindow, event.sender.id)
}

/**
 * 对话/附件类 handler 的统一入口校验：先确认调用方是主窗口 renderer，
 * 再校验会话 ID。
 */
export function guardMainRendererConversation(
  event: IpcSenderEvent,
  mainWindow: MainWindowLike | null,
  conversationId: unknown,
): string {
  assertMainRendererSender(mainWindow, event.sender.id)
  return assertSafeConversationId(conversationId)
}

/**
 * 从用户提供的文件名中提取可安全落盘的扩展名。
 *
 * 只取 extname 的结果并做白名单校验，其余一律降级为 `.bin`；
 * 生成的文件名由 `{uuid}{ext}` 组成，扩展名不会带出任何路径分隔符。
 */
export function safeAttachmentExtension(filename: unknown): string {
  if (typeof filename !== 'string' || filename.length === 0) return '.bin'
  const raw = extname(filename).toLowerCase()
  return SAFE_EXTENSION_PATTERN.test(raw) ? raw : '.bin'
}
