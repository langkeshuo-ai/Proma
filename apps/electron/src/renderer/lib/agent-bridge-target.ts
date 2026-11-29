/**
 * 侧边聊天 → Agent 主会话桥接的目标解析。
 *
 * 桥接是侧边聊天的辅助出口，目标会话和权限都应当由系统判定：
 * - 目标默认是承载侧边聊天的 Agent 会话本身，用户不需要再从下拉框里挑；
 * - 候选只包含同一工作区里可接任务的 Agent 会话，排除子会话与已归档会话；
 * - 权限跟随目标会话自身持久化的权限模式，未设置时回落到全局默认值，
 *   不允许桥接悄悄降级为只读计划，也不允许它越过目标会话的权限。
 */
import type { AgentSessionMeta, PromaPermissionMode } from '@proma/shared'
import { PROMA_DEFAULT_PERMISSION_MODE } from '@proma/shared'

export interface AgentBridgeTargetResolution {
  /** 可选的 Agent 会话，父会话永远排第一。 */
  candidates: AgentSessionMeta[]
  /** 实际目标会话 ID；没有可用会话时为空串。 */
  targetSessionId: string
  /** 目标会话生效的权限模式。 */
  permissionMode: PromaPermissionMode
}

function isCandidateSession(session: AgentSessionMeta): boolean {
  return !session.archived && !session.parentSessionId
}

/**
 * @param sessions 当前 Agent 会话列表
 * @param parentSessionId 承载侧边聊天的 Agent 会话
 * @param preferredTargetId 用户显式选择过的目标；失效时自动回到默认目标
 */
export function resolveAgentBridgeTarget(
  sessions: readonly AgentSessionMeta[],
  parentSessionId: string,
  preferredTargetId?: string | null,
): AgentBridgeTargetResolution {
  const parentSession = sessions.find((session) => session.id === parentSessionId)
  const workspaceId = parentSession?.workspaceId
  const candidates: AgentSessionMeta[] = []

  if (parentSession) candidates.push(parentSession)
  for (const session of sessions) {
    if (session.id === parentSessionId) continue
    if (!isCandidateSession(session)) continue
    // 父会话没有工作区信息时不做跨工作区推断，保持原有候选范围。
    if (workspaceId && session.workspaceId !== workspaceId) continue
    candidates.push(session)
  }

  const preferred = preferredTargetId
    ? candidates.find((session) => session.id === preferredTargetId)
    : undefined
  const target = preferred ?? candidates[0]
  const permissionMode = target?.permissionMode
    ?? parentSession?.permissionMode
    ?? PROMA_DEFAULT_PERMISSION_MODE

  return {
    candidates,
    targetSessionId: target?.id ?? '',
    permissionMode,
  }
}
