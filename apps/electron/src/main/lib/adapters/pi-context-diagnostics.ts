export type PiCompactionReason = 'manual' | 'threshold' | 'overflow'

export interface PiContextUsageInput {
  input?: number
  output?: number
  cacheRead?: number
  cacheWrite?: number
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}

export interface PiContextUsageSnapshot {
  inputTokens: number
  outputTokens: number
  cacheReadInputTokens: number
  cacheCreationInputTokens: number
  usedContextTokens: number
}

export interface PiContextDiagnosticsSnapshot {
  model?: string
  contextWindow?: number
  assistantTurnCount: number
  toolCallCount: number
  toolErrorCount: number
  compactionCount: number
  compactionFailureCount: number
  compactionReasons: Record<PiCompactionReason, number>
  compactionDurationMs: number
  compactionMaxDurationMs: number
  usage: {
    inputTokens: number
    outputTokens: number
    cacheReadInputTokens: number
    cacheCreationInputTokens: number
  }
  lastUsage?: PiContextUsageSnapshot
  tokensBefore?: number
  tokensAfter?: number
  lastContextUsageRatio?: number
  maxToolResultTextChars: number
}

export interface PiContextDiagnostics {
  recordAssistantUsage: (usage: PiContextUsageInput | undefined) => void
  recordToolStart: () => void
  recordToolEnd: (isError: boolean, result?: unknown) => void
  recordCompactionStart: (reason: PiCompactionReason) => void
  recordCompactionEnd: (result: { success: boolean; estimatedTokensAfter?: number }) => void
  snapshot: () => PiContextDiagnosticsSnapshot
}

interface PiContextDiagnosticsOptions {
  model?: string
  contextWindow?: number
  now?: () => number
}

interface MutableUsage {
  inputTokens: number
  outputTokens: number
  cacheReadInputTokens: number
  cacheCreationInputTokens: number
}

function validTokenCount(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

function pickUsageValue(primary: number | undefined, legacy: number | undefined): number {
  return validTokenCount(primary ?? legacy)
}

function cloneUsage(usage: PiContextUsageSnapshot): PiContextUsageSnapshot {
  return { ...usage }
}

function getToolResultTextChars(result: unknown): number {
  if (!result || typeof result !== 'object') return 0
  const content = (result as { content?: unknown }).content
  if (!Array.isArray(content)) return 0
  return content.reduce((total, block) => {
    if (!block || typeof block !== 'object' || (block as { type?: unknown }).type !== 'text') return total
    const text = (block as { text?: unknown }).text
    return total + (typeof text === 'string' ? text.length : 0)
  }, 0)
}

export function createPiContextDiagnostics(
  options: PiContextDiagnosticsOptions = {},
): PiContextDiagnostics {
  const now = options.now ?? Date.now
  const totalUsage: MutableUsage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
  }
  const compactionReasons: Record<PiCompactionReason, number> = {
    manual: 0,
    threshold: 0,
    overflow: 0,
  }
  let assistantTurnCount = 0
  let toolCallCount = 0
  let toolErrorCount = 0
  let compactionCount = 0
  let compactionFailureCount = 0
  let compactionDurationMs = 0
  let compactionMaxDurationMs = 0
  let lastUsage: PiContextUsageSnapshot | undefined
  let compactionStartedAt: number | undefined
  let tokensBefore: number | undefined
  let tokensAfter: number | undefined
  let lastContextUsageRatio: number | undefined
  let maxToolResultTextChars = 0

  return {
    recordAssistantUsage(usage) {
      assistantTurnCount += 1
      const normalized: PiContextUsageSnapshot = {
        inputTokens: pickUsageValue(usage?.input, usage?.input_tokens),
        outputTokens: pickUsageValue(usage?.output, usage?.output_tokens),
        cacheReadInputTokens: pickUsageValue(usage?.cacheRead, usage?.cache_read_input_tokens),
        cacheCreationInputTokens: pickUsageValue(usage?.cacheWrite, usage?.cache_creation_input_tokens),
        usedContextTokens: 0,
      }
      normalized.usedContextTokens = normalized.inputTokens
        + normalized.cacheReadInputTokens
        + normalized.cacheCreationInputTokens
      totalUsage.inputTokens += normalized.inputTokens
      totalUsage.outputTokens += normalized.outputTokens
      totalUsage.cacheReadInputTokens += normalized.cacheReadInputTokens
      totalUsage.cacheCreationInputTokens += normalized.cacheCreationInputTokens
      lastUsage = normalized
      if (options.contextWindow && options.contextWindow > 0) {
        lastContextUsageRatio = normalized.usedContextTokens / options.contextWindow
      }
    },

    recordToolStart() {
      toolCallCount += 1
    },

    recordToolEnd(isError, result) {
      if (isError) toolErrorCount += 1
      maxToolResultTextChars = Math.max(maxToolResultTextChars, getToolResultTextChars(result))
    },

    recordCompactionStart(reason) {
      compactionCount += 1
      compactionReasons[reason] += 1
      compactionStartedAt = now()
      tokensBefore = lastUsage?.usedContextTokens
    },

    recordCompactionEnd(result) {
      if (compactionStartedAt !== undefined) {
        const durationMs = Math.max(0, now() - compactionStartedAt)
        compactionDurationMs += durationMs
        compactionMaxDurationMs = Math.max(compactionMaxDurationMs, durationMs)
      }
      compactionStartedAt = undefined
      if (!result.success) compactionFailureCount += 1
      if (typeof result.estimatedTokensAfter === 'number' && Number.isFinite(result.estimatedTokensAfter)) {
        tokensAfter = Math.max(0, result.estimatedTokensAfter)
        if (options.contextWindow && options.contextWindow > 0) {
          lastContextUsageRatio = tokensAfter / options.contextWindow
        }
      }
    },

    snapshot() {
      return {
        ...(options.model ? { model: options.model } : {}),
        ...(options.contextWindow ? { contextWindow: options.contextWindow } : {}),
        assistantTurnCount,
        toolCallCount,
        toolErrorCount,
        compactionCount,
        compactionFailureCount,
        compactionReasons: { ...compactionReasons },
        compactionDurationMs,
        compactionMaxDurationMs,
        usage: { ...totalUsage },
        ...(lastUsage ? { lastUsage: cloneUsage(lastUsage) } : {}),
        ...(tokensBefore !== undefined ? { tokensBefore } : {}),
        ...(tokensAfter !== undefined ? { tokensAfter } : {}),
        ...(lastContextUsageRatio !== undefined ? { lastContextUsageRatio } : {}),
        maxToolResultTextChars,
      }
    },
  }
}
