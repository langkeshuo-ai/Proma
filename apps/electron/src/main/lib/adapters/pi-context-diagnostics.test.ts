import { describe, expect, test } from 'bun:test'
import { createPiContextDiagnostics } from './pi-context-diagnostics'

describe('Pi context diagnostics', () => {
  test('aggregates usage without retaining message content', () => {
    const diagnostics = createPiContextDiagnostics({
      model: 'test-model',
      contextWindow: 100_000,
    })

    diagnostics.recordAssistantUsage({
      input_tokens: 8_000,
      output_tokens: 1_000,
      cache_read_input_tokens: 2_000,
      cache_creation_input_tokens: 500,
    })
    diagnostics.recordAssistantUsage({ input_tokens: 3_000, output_tokens: 400 })

    expect(diagnostics.snapshot()).toEqual({
      model: 'test-model',
      contextWindow: 100_000,
      assistantTurnCount: 2,
      toolCallCount: 0,
      toolErrorCount: 0,
      compactionCount: 0,
      compactionFailureCount: 0,
      compactionReasons: { manual: 0, threshold: 0, overflow: 0 },
      compactionDurationMs: 0,
      compactionMaxDurationMs: 0,
      usage: {
        inputTokens: 11_000,
        outputTokens: 1_400,
        cacheReadInputTokens: 2_000,
        cacheCreationInputTokens: 500,
      },
      lastUsage: {
        inputTokens: 3_000,
        outputTokens: 400,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
        usedContextTokens: 3_000,
      },
      lastContextUsageRatio: 0.03,
      maxToolResultTextChars: 0,
    })
  })

  test('tracks tool errors and compaction timing by reason', () => {
    let now = 1_000
    const diagnostics = createPiContextDiagnostics({ now: () => now })

    diagnostics.recordToolStart()
    diagnostics.recordToolEnd(false, {
      content: [{ type: 'text', text: 'short result' }],
    })
    diagnostics.recordToolStart()
    diagnostics.recordToolEnd(true, {
      content: [
        { type: 'text', text: 'longer result' },
        { type: 'image', data: 'ignored' },
      ],
    })
    diagnostics.recordCompactionStart('threshold')
    now = 1_250
    diagnostics.recordCompactionEnd({ success: true })
    diagnostics.recordCompactionStart('overflow')
    now = 1_400
    diagnostics.recordCompactionEnd({ success: false })

    expect(diagnostics.snapshot()).toMatchObject({
      toolCallCount: 2,
      maxToolResultTextChars: 13,
      toolErrorCount: 1,
      compactionCount: 2,
      compactionFailureCount: 1,
      compactionReasons: { manual: 0, threshold: 1, overflow: 1 },
      compactionDurationMs: 400,
      compactionMaxDurationMs: 250,
    })
  })

  test('returns a defensive snapshot and ignores invalid token values', () => {
    const diagnostics = createPiContextDiagnostics()
    diagnostics.recordAssistantUsage({
      input_tokens: -1,
      output_tokens: Number.NaN,
      cache_read_input_tokens: Number.POSITIVE_INFINITY,
    })

    const first = diagnostics.snapshot()
    first.usage.inputTokens = 99
    const second = diagnostics.snapshot()

    expect(second.assistantTurnCount).toBe(1)
    expect(second.usage.inputTokens).toBe(0)
    expect(second.usage.outputTokens).toBe(0)
    expect(second.lastUsage?.usedContextTokens).toBe(0)
    expect(second.maxToolResultTextChars).toBe(0)
    expect(JSON.stringify(second)).not.toContain('prompt')
  })
})
