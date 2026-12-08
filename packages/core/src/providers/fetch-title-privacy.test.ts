import { expect, test } from 'bun:test'
import { OpenAIAdapter } from './openai-adapter'
import { fetchTitle } from './sse-reader'

test.each(['success', 'http-error', 'exception'] as const)('标题传输 %s 保留结果但不记录请求或响应正文', async (mode) => {
  const body = 'PRIVATE_REQUEST_73'
  const title = 'PRIVATE_TITLE_74'
  const adapter = new OpenAIAdapter()
  const request = adapter.buildTitleRequest({ baseUrl: `https://synthetic.invalid/${body}`, apiKey: 'synthetic', modelId: 'synthetic', prompt: body })
  const output: string[] = []
  const original = { log: console.log, warn: console.warn, error: console.error }
  const fakeFetch = (async (_url, init) => {
    expect(init?.body).toBe(request.body)
    if (mode === 'exception') throw new Error(body + title)
    if (mode === 'http-error') return new Response(body + title, { status: 400 })
    return Response.json({ choices: [{ message: { content: title } }] }, { statusText: body })
  }) as typeof fetch
  try {
    console.log = console.warn = console.error = (...args: unknown[]) => output.push(args.map(value => value instanceof Error ? value.message : typeof value === 'object' ? JSON.stringify(value) : String(value)).join(' '))
    expect(await fetchTitle(request, adapter, fakeFetch)).toBe(mode === 'success' ? title : null)
    expect(output.join('\n')).not.toContain(body)
    expect(output.join('\n')).not.toContain(title)
  } finally { Object.assign(console, original) }
})
