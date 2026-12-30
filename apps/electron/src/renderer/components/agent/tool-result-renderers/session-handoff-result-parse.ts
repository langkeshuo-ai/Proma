/** SessionHandoff 工具结果解析；与 React 渲染分离，便于直接测试。 */

export interface ParsedSessionHandoffResult {
  sessionId: string
  title: string
  status: 'created' | 'running' | 'completed' | 'failed'
  started: boolean
  reused: boolean
  retried: boolean
  canRetry: boolean
  error?: string
  handoffDocumentPath?: string
  note?: string
}

/** 从工具结果 JSON 中解析交接会话；格式不符时返回 null，交回通用渲染。 */
export function parseSessionHandoffResult(result: string | undefined): ParsedSessionHandoffResult | null {
  if (!result) return null
  try {
    const raw: unknown = JSON.parse(result)
    if (!raw || typeof raw !== 'object') return null
    const record = raw as Record<string, unknown>
    if (typeof record.sessionId !== 'string' || typeof record.title !== 'string') return null
    const status = record.status
    if (status !== 'created' && status !== 'running' && status !== 'completed' && status !== 'failed') return null
    return {
      sessionId: record.sessionId,
      title: record.title,
      status,
      started: record.started === true,
      reused: record.reused === true,
      retried: record.retried === true,
      canRetry: record.canRetry === true,
      ...(typeof record.error === 'string' ? { error: record.error } : {}),
      ...(typeof record.handoffDocumentPath === 'string' ? { handoffDocumentPath: record.handoffDocumentPath } : {}),
      ...(typeof record.note === 'string' ? { note: record.note } : {}),
    }
  } catch {
    return null
  }
}

export function sessionHandoffStatusLabel(status: ParsedSessionHandoffResult['status']): string {
  switch (status) {
    case 'running':
      return '已启动'
    case 'completed':
      return '已完成'
    case 'failed':
      return '启动失败'
    default:
      return '已创建'
  }
}
