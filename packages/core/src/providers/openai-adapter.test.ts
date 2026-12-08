import { describe, expect, test } from 'bun:test'
import { OpenAIAdapter } from './openai-adapter.ts'
import { streamSSE } from './sse-reader.ts'

const adapter = new OpenAIAdapter()
const request = adapter.buildStreamRequest({
  baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'fixture-only', modelId: 'fixture',
  history: [], userMessage: 'fixture', readImageAttachments: () => [],
})

function fetchResponse(response: Response): typeof fetch {
  return Object.assign(
    async (_input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => response,
    { preconnect: fetch.preconnect },
  )
}

describe('OpenAI-compatible streams', () => {
  for (const [finishReason, stopReason] of [['length', 'length'], ['content_filter', 'content_filter'], ['function_call', 'tool_use']]) {
    test(`preserves ${finishReason} without presenting partial text as complete`, async () => {
      const body = `data: ${JSON.stringify({ choices: [{ delta: { content: 'partial' }, finish_reason: finishReason }] })}\n\ndata: [DONE]\n\n`
      const result = await streamSSE({
        request, adapter, onEvent: () => {},
        fetchFn: fetchResponse(new Response(body, { headers: { 'content-type': 'text/event-stream' } })),
      })
      expect(result.content).toBe('partial')
      expect(result.stopReason).toBe(stopReason)
    })
  }

  test('does not retry a transient 503 when disabled', async () => {
    let attempts = 0
    await expect(streamSSE({
      request, adapter, onEvent: () => {}, retry: false,
      fetchFn: Object.assign(async (_input: RequestInfo | URL, _init?: RequestInit) => {
        attempts++
        return new Response('unavailable', { status: 503 })
      }, { preconnect: fetch.preconnect }),
    })).rejects.toThrow('(503)')
    expect(attempts).toBe(1)
  })
})
