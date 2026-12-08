import { describe, expect, mock, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import type { Channel, FeishuBotConfig } from '@proma/shared'

if (process.env.PROMA_BRIDGE_MODEL_CHILD !== '1') {
  test('模型命令生产路径隔离回放', () => {
    const run = spawnSync(process.execPath, ['test', import.meta.filename], { env: { ...process.env, PROMA_BRIDGE_MODEL_CHILD: '1' }, stdio: 'inherit' })
    expect(run.status).toBe(0)
  })
} else {
  const baselineRoot = new URL('../../../../../.refactor-backups/20261201-before-minimal-refactor-1/files/apps/electron/src/main/lib/', import.meta.url)
  const hostMock = (name: string, factory: Parameters<typeof mock.module>[1]): void => {
    mock.module(name, factory)
    if (process.env.PROMA_BRIDGE_MODEL_BASELINE === '1') mock.module(fileURLToPath(new URL(name.slice(2) + '.ts', baselineRoot)), factory)
  }
  let channels = [{ id: 'channel', name: '渠道', enabled: true, provider: 'custom', models: [{ id: 'disabled', name: '停用', enabled: false }, { id: 'model', name: '模型', enabled: true }] }] as Channel[]
  mock.module('electron', () => ({ app: { isPackaged: true, getPath: () => '' }, BrowserWindow: class {}, powerSaveBlocker: {}, nativeImage: {}, shell: {} }))
  hostMock('./channel-manager', () => ({ listChannels: () => channels, getChannelById: (id: string) => channels.find(c => c.id === id) }))
  hostMock('./agent-service', () => ({ agentEventBus: { on: () => () => {} }, runAgentHeadless: async () => {}, stopAgent: () => {}, isAgentSessionActive: () => false }))
  hostMock('./settings-service', () => ({ getSettings: () => ({ agentChannelId: 'channel', agentModelId: 'model', agentWorkspaceId: 'workspace' }) }))
  hostMock('./agent-session-manager', () => ({ createAgentSession: () => ({ id: 'session', title: '会话' }), listAgentSessions: () => [], getAgentSessionMeta: () => ({ id: 'session', workspaceId: 'workspace' }) }))
  hostMock('./agent-workspace-manager', () => ({ listAgentWorkspacesByUpdatedAt: () => [{ id: 'workspace' }], getAgentWorkspace: () => ({ id: 'workspace' }), getProjectFilesPath: () => '', getWorkspaceCapabilities: () => ({ skills: [], mcpServers: [] }) }))
  hostMock('./main-window-store', () => ({ getMainWindow: () => undefined }))
  hostMock('./feishu-config', () => ({ getDecryptedBotAppSecret: () => { throw new Error('测试禁止凭据读取') } }))
  hostMock('./config-paths', () => ({ getFeishuBotBindingsPath: () => 'unused', getFeishuBotMetadataPath: () => 'unused', getAgentSessionWorkspacePath: () => '', getProjectFilesPath: () => '', getPromaConfigDir: () => '', getSettingsPath: () => '' }))
  hostMock('./bridge-attachment-utils', () => ({ buildAttachedFilesBlock: () => '', buildSessionFileTree: () => [], buildFileTree: () => [], inferImageMediaType: () => '', saveImageToSession: () => '', saveFileToSession: () => '', inferExtension: () => '' }))
  const { BridgeCommandHandler } = await import(process.env.PROMA_BRIDGE_MODEL_BASELINE === '1' ? new URL('bridge-command-handler.ts', baselineRoot).href : './bridge-command-handler')
  const { FeishuBridge } = await import(process.env.PROMA_BRIDGE_MODEL_BASELINE === '1' ? new URL('feishu-bridge.ts', baselineRoot).href : './feishu-bridge')
  const { resolveBridgeModelCommand } = await import('./bridge-model-utils')

  describe('共享模型命令业务与平台生产呈现', () => {
    test('序号过滤停用模型、越界错误与多余参数兼容', () => {
      expect(resolveBridgeModelCommand('  ')).toMatchObject({ kind: 'channels' })
      expect(resolveBridgeModelCommand('1')).toMatchObject({ kind: 'models', channelIndex: 1 })
      expect(resolveBridgeModelCommand('1 1 ignored')).toMatchObject({ kind: 'switch', model: { id: 'model' } })
      expect(resolveBridgeModelCommand('0')).toEqual({ kind: 'error', message: '未找到渠道 "0"。使用 /model 查看可用渠道。' })
      expect(resolveBridgeModelCommand('1 2')).toEqual({ kind: 'error', message: '未找到模型 "2"。使用 /model 1 查看该渠道的模型。' })
    })

    for (const platformName of ['钉钉', '微信']) {
      test(`${platformName} 生产命令入口保留文本回复和绑定存储字段`, async () => {
        const replies: string[] = []
        let saved: unknown
        const handler = new BridgeCommandHandler({ platformName, adapter: { sendText: async (_id: string, text: string) => { replies.push(text) } }, bindingStore: { load: () => [], save: (rows: import('./bridge-command-handler').BridgeChatBinding[]) => { saved = structuredClone(rows) } } })
        await handler.handleIncomingMessage('chat', '/model 1 1')
        expect(replies).toEqual(['✅ 已切换模型: 渠道 / 模型\n（注：重启应用后会恢复默认渠道设置）'])
        expect(saved).toEqual([{ chatId: 'chat', sessionId: 'session', workspaceId: 'workspace', channelId: 'channel', modelId: 'model' }])
        await handler.handleIncomingMessage('chat', '/model 1 2')
        expect(replies[1]).toBe('未找到模型 "2"。使用 /model 1 查看该渠道的模型。')
      })
    }

    test('飞书生产模型命令保留卡片与完整绑定元数据，仅改模型字段', async () => {
      const bridge = new FeishuBridge({ id: 'bot' } as FeishuBotConfig)
      // 飞书没有公开离线消息入口；跨内部命令 seam 回放，网络/存储边界替换，不复写命令算法。
      const target = bridge as unknown as { handleCommand: (ctx: { chatId: string }, text: string) => Promise<void>; chatBindings: Map<string, Record<string, unknown>>; sendCardMessage: (id: string, card: unknown) => Promise<void>; sendMessage: (id: string, text: string) => Promise<void>; saveBindings: () => void }
      const binding = { chatId: 'chat', sessionId: 'session', botId: 'bot', userId: 'user', source: 'feishu', chatType: 'group', groupName: '群', createdAt: 1, lastUsedAt: 2, workspaceId: 'workspace', channelId: 'old', modelId: 'old' }
      target.chatBindings.set('chat', binding)
      const cards: unknown[] = []; const replies: string[] = []; let saved: unknown
      target.sendCardMessage = async (_id, card) => { cards.push(card) }
      target.sendMessage = async (_id, text) => { replies.push(text) }
      target.saveBindings = () => { saved = structuredClone(binding) }
      await target.handleCommand({ chatId: 'chat' }, '/m 1 1')
      expect(saved).toEqual({ ...binding, channelId: 'channel', modelId: 'model' })
      expect(JSON.stringify(cards[0])).toContain('模型')
      expect(replies).toEqual([])
      await target.handleCommand({ chatId: 'chat' }, '/model 1 2')
      expect(replies).toEqual(['未找到模型 "2"。使用 /model 1 查看该渠道的模型。'])
      expect(cards).toHaveLength(1)
    })
  })
}
