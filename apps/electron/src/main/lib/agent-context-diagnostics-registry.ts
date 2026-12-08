import type { AgentSessionDiagnostics } from '@proma/shared'

const snapshots = new Map<string, AgentSessionDiagnostics>()

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function isDiagnostics(value: unknown): value is AgentSessionDiagnostics {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const snapshot = value as Record<string, unknown>
  if (!snapshot.usage || typeof snapshot.usage !== 'object' || Array.isArray(snapshot.usage)) return false
  const usage = snapshot.usage as Record<string, unknown>
  return [
    snapshot.assistantTurnCount,
    snapshot.toolCallCount,
    snapshot.toolErrorCount,
    snapshot.compactionCount,
    snapshot.compactionFailureCount,
    usage.inputTokens,
    usage.outputTokens,
    usage.cacheReadInputTokens,
    usage.cacheCreationInputTokens,
  ].every(isCount)
    && (snapshot.model === undefined || typeof snapshot.model === 'string')
    && (snapshot.contextWindow === undefined || (isCount(snapshot.contextWindow) && snapshot.contextWindow > 0))
}

// 显式白名单：Pi 内部的内容、耗时等字段不能随诊断跨进程或暴露给 renderer。
function copyDiagnostics(snapshot: AgentSessionDiagnostics): AgentSessionDiagnostics {
  return {
    ...(snapshot.model === undefined ? {} : { model: snapshot.model }),
    ...(snapshot.contextWindow === undefined ? {} : { contextWindow: snapshot.contextWindow }),
    assistantTurnCount: snapshot.assistantTurnCount,
    toolCallCount: snapshot.toolCallCount,
    toolErrorCount: snapshot.toolErrorCount,
    compactionCount: snapshot.compactionCount,
    compactionFailureCount: snapshot.compactionFailureCount,
    usage: {
      inputTokens: snapshot.usage.inputTokens,
      outputTokens: snapshot.usage.outputTokens,
      cacheReadInputTokens: snapshot.usage.cacheReadInputTokens,
      cacheCreationInputTokens: snapshot.usage.cacheCreationInputTokens,
    },
  }
}

export function recordAgentSessionDiagnostics(sessionId: string, snapshot: unknown): void {
  if (!sessionId || !isDiagnostics(snapshot)) return
  snapshots.set(sessionId, copyDiagnostics(snapshot))
}

export function getAgentSessionDiagnostics(sessionId: unknown): AgentSessionDiagnostics | null {
  if (typeof sessionId !== 'string') return null
  const snapshot = snapshots.get(sessionId)
  return snapshot ? copyDiagnostics(snapshot) : null
}

export function clearAgentSessionDiagnostics(sessionId: string): void {
  snapshots.delete(sessionId)
}
