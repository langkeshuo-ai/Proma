import { afterAll, expect, mock, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import * as os from 'node:os'
import { join } from 'node:path'

if (process.env.PROMA_PERSIST_TITLE_CHILD !== '1') {
  test('标题持久化日志在独立合成存储验证', () => {
    const result = spawnSync(process.execPath, ['test', import.meta.filename], {
      env: { ...process.env, PROMA_PERSIST_TITLE_CHILD: '1' }, stdio: 'inherit',
    })
    expect(result.status).toBe(0)
  })
} else {
  const home = mkdtempSync(join(os.tmpdir(), 'proma-title-privacy-'))
  const previousDev = process.env.PROMA_DEV
  afterAll(() => {
    if (previousDev === undefined) delete process.env.PROMA_DEV
    else process.env.PROMA_DEV = previousDev
    rmSync(home, { recursive: true, force: true })
  })
  mock.module('node:os', () => ({ ...os, homedir: () => home }))
  mock.module('electron', () => ({
    app: { isPackaged: true, getPath: () => join(home, 'app-support') },
    BrowserWindow: class {}, clipboard: {}, dialog: {},
    nativeImage: { createFromPath: () => ({}) }, nativeTheme: {},
    powerMonitor: {}, powerSaveBlocker: {}, screen: {}, shell: {},
    safeStorage: { isEncryptionAvailable: () => false },
  }))
  process.env.PROMA_DEV = '0'
  const agent = await import('./agent-session-manager')
  const chat = await import('./conversation-manager')
  const config = await import('./config-paths')
  test.each(['agent', 'chat'] as const)('%s 标题原样保存但不进入更新日志', (kind) => {
    const sentinel = 'PRIVATE_PERSIST_TITLE_75'
    const created = kind === 'agent'
      ? agent.createAgentSession('新 Agent 会话') : chat.createConversation('新对话')
    const output: string[] = []
    const original = { log: console.log, warn: console.warn, error: console.error }
    try {
      console.log = console.warn = console.error = (...args: unknown[]) => output.push(args.map(String).join(' '))
      const updated = kind === 'agent'
        ? agent.updateAgentSessionMeta(created.id, { title: sentinel })
        : chat.updateConversationMeta(created.id, { title: sentinel })
      expect(updated.title).toBe(sentinel)
      const path = kind === 'agent' ? config.getAgentSessionsIndexPath() : config.getConversationsIndexPath()
      expect(readFileSync(path, 'utf-8')).toContain(sentinel)
      expect(output.join('\n')).not.toContain(sentinel)
    } finally { Object.assign(console, original) }
  })
}
