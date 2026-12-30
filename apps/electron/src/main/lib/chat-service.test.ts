import { expect, mock, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { createFallbackTitle } from './title-generation'

if (process.env.PROMA_CHAT_TITLE_CHILD !== '1') {
  test('Chat 标题日志在隔离进程验证，不读取宿主配置', () => {
    const run = spawnSync(process.execPath, ['test', import.meta.filename], {
      env: { ...process.env, PROMA_CHAT_TITLE_CHILD: '1' }, stdio: 'inherit',
    })
    expect(run.status).toBe(0)
  })
} else {
  let provider = 'custom'
  let title = ''
  let error: Error | null = null
  mock.module('./channel-manager', () => ({
    listChannels: () => [{ id: 'synthetic', provider, baseUrl: 'https://invalid.test' }],
    resolveChannelRuntimeApiKey: async () => 'synthetic-not-a-secret',
  }))
  mock.module('./conversation-manager', () => ({ appendMessage: () => {}, updateConversationMeta: () => {}, getConversationMessages: () => [] }))
  mock.module('./attachment-service', () => ({ readAttachmentAsBase64: () => '', isImageAttachment: () => false }))
  mock.module('./document-parser', () => ({ extractTextFromAttachment: () => '', isDocumentAttachment: () => false }))
  mock.module('./proxy-fetch', () => ({ getFetchFn: () => undefined }))
  mock.module('./proxy-settings-service', () => ({ getEffectiveProxyUrl: async () => undefined }))
  mock.module('./chat-tool-registry', () => ({ getEnabledTools: () => [] }))
  mock.module('./chat-tool-executor', () => ({ executeToolCalls: () => [] }))
  mock.module('@proma/core', () => ({
    getAdapter: () => ({ buildTitleRequest: () => ({}) }), streamSSE: () => {},
    fetchTitle: async () => { if (error) throw error; return title },
  }))
  const { generateTitle } = await import('./chat-service')

  test.each(['short', 'oauth', 'generated', 'failure'])('实际 Chat 标题路径不记录正文或派生标题：%s', async (path) => {
    const sentinel = path === 'short' ? 'P7X' : 'PRIV_CHAT_LONG_7X_' + 'synthetic '.repeat(12)
    provider = path === 'oauth' ? 'openai-codex' : 'custom'
    title = 'PRIV_GENERATED_7X'
    error = path === 'failure' ? new Error(sentinel) : null
    const output: string[] = []
    const original = { log: console.log, warn: console.warn, error: console.error }
    const capture = (...args: unknown[]) => output.push(args.map(value => value instanceof Error ? value.message : typeof value === 'object' ? JSON.stringify(value) : String(value)).join(' '))
    try {
      console.log = console.warn = console.error = capture
      const result = await generateTitle({ channelId: 'synthetic', modelId: 'synthetic', userMessage: sentinel })
      expect(result).toBe(path === 'generated' ? title : createFallbackTitle(sentinel))
    } finally { Object.assign(console, original) }
    expect(output.join('\n')).not.toContain(path === 'short' ? sentinel : 'PRIV_CHAT_')
    expect(output.join('\n')).not.toContain('PRIV_CHAT_LONG_')
    expect(output.join('\n')).not.toContain(title)
  })
}
