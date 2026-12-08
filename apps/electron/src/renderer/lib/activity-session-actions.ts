/** 复用侧栏的会话操作及危险操作确认流程，不在活动面板另造持久化逻辑。 */
export const ACTIVITY_SESSION_ACTION_EVENT = 'proma:activity-session-action'

export interface ActivitySessionAction {
  action: 'rename' | 'pin' | 'star' | 'archive' | 'move' | 'delete'
  sessionId: string
  title?: string
}

export function parseActivitySessionAction(value: unknown): ActivitySessionAction | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (typeof record.sessionId !== 'string' || !record.sessionId.trim()) return null
  const action = record.action
  if (action !== 'rename' && action !== 'pin' && action !== 'star' && action !== 'archive' && action !== 'move' && action !== 'delete') return null
  if (action === 'rename' && (typeof record.title !== 'string' || !record.title.trim() || record.title.trim().length > 100)) return null
  return { action, sessionId: record.sessionId, ...(action === 'rename' ? { title: (record.title as string).trim() } : {}) }
}

export function requestActivitySessionAction(action: ActivitySessionAction): void {
  window.dispatchEvent(new CustomEvent(ACTIVITY_SESSION_ACTION_EVENT, { detail: action }))
}
