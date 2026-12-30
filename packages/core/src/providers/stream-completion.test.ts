import { describe, expect, test } from 'bun:test'
import { OpenAIAdapter } from './openai-adapter.ts'
import { GoogleAdapter } from './google-adapter.ts'
import { OpenAIResponsesAdapter } from './openai-responses-adapter.ts'
import { streamSSE } from './sse-reader.ts'
import type { ProviderAdapter } from './types.ts'

const openai = new OpenAIAdapter()
const google = new GoogleAdapter()
const responses = new OpenAIResponsesAdapter()
const request = openai.buildStreamRequest({
  baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'fixture-only', modelId: 'fixture',
  history: [], userMessage: 'fixture', readImageAttachments: () => [],
})
const event = (value: unknown): string => `data: ${JSON.stringify(value)}\n\n`

function read(adapter: ProviderAdapter, body: string, requireComplete = true) {
  return streamSSE({
    request, adapter, onEvent: () => {}, retry: false, requireComplete,
    fetchFn: Object.assign(async () => new Response(body), { preconnect: fetch.preconnect }),
  })
}

// Removing the completion guard must make these early-EOF assertions fail.
describe('draft rewrites require an explicit stream completion', () => {
  test('rejects nonempty text followed by early EOF', async () => {
    await expect(read(openai, event({ choices: [{ delta: { content: 'partial' } }] })))
      .rejects.toThrow('未完整结束')
  })

  test('does not change ordinary chat EOF behavior by default', async () => {
    const result = await read(openai, event({ choices: [{ delta: { content: 'partial' } }] }), false)
    expect(result.content).toBe('partial')
    expect(result.stopReason).toBeUndefined()
  })

  test('accepts OpenAI stop without a DONE sentinel', async () => {
    const result = await read(openai, event({ choices: [{ delta: { content: 'complete' }, finish_reason: 'stop' }] }))
    expect(result.content).toBe('complete')
  })

  test('accepts a compatible provider explicit DONE sentinel', async () => {
    const result = await read(openai, event({ choices: [{ delta: { content: 'complete' } }] }) + 'data: [DONE]\n\n')
    expect(result.content).toBe('complete')
  })

  test('accepts a completed OpenAI Responses event', async () => {
    const result = await read(responses, event({ type: 'response.output_text.delta', delta: 'complete' })
      + event({ type: 'response.completed', response: { status: 'completed' } }))
    expect(result.content).toBe('complete')
    expect(result.stopReason).toBeUndefined()
  })
})

// Dropping Google's finish-only chunk must lose these failure reasons.
describe('Google terminal chunks preserve rewrite safety', () => {
  for (const [finishReason, expected] of [['MAX_TOKENS', 'length'], ['SAFETY', 'content_filter'], ['RECITATION', 'content_filter'], ['OTHER', 'content_filter']]) {
    test(`reports ${finishReason} after text without terminal content.parts`, async () => {
      const result = await read(google,
        event({ candidates: [{ content: { parts: [{ text: 'partial' }] } }] })
        + event({ candidates: [{ finishReason }] }))
      expect(result.content).toBe('partial')
      expect(result.stopReason).toBe(expected)
    })
  }

  test('accepts a successful finish-only chunk', async () => {
    const result = await read(google,
      event({ candidates: [{ content: { parts: [{ text: 'complete' }] } }] })
      + event({ candidates: [{ finishReason: 'STOP' }] }))
    expect(result.content).toBe('complete')
  })

  test('still infers tool_use when STOP accompanies a function call', async () => {
    const result = await read(google, event({ candidates: [{
      content: { parts: [{ functionCall: { name: 'search', args: { q: 'fixture' } } }] }, finishReason: 'STOP',
    }] }))
    expect(result.stopReason).toBe('tool_use')
    expect(result.toolCalls).toHaveLength(1)
  })
})
