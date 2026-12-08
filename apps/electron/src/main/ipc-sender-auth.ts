/**
 * IPC 主 renderer 授权校验（纯函数，独立于 electron 运行时，可单元测试）。
 *
 * bridge 与 deferred queue 接口只允许主窗口 renderer 调用：
 * 任何 side-panel 预览、quick-task、voice-dictation、detached-preview 等
 * 次要窗口或伪造的 sender 都会被拒绝。归属更细的资源（session）级授权
 * 由各 handler 现有的会话存在性检查兜底。
 */
export function assertMainRendererSender(
  mainWindow: { isDestroyed(): boolean; webContents: { id: number } } | null,
  senderId: number,
): void {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.id !== senderId) {
    throw new Error('仅主窗口可以访问 Agent 桥接与队列接口。')
  }
}
