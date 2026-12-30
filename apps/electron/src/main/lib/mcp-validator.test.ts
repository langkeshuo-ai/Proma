import { describe, expect, mock, test } from 'bun:test'

// 本文件只验证配置诊断；Bun没有Electron原生API，且配置失败不得访问系统凭据或打开浏览器。
function rejectElectronAccess(): never {
  throw new Error('配置诊断不得访问 Electron 凭据或浏览器 API')
}

mock.module('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: rejectElectronAccess,
    encryptString: rejectElectronAccess,
    decryptString: rejectElectronAccess,
  },
  shell: { openExternal: rejectElectronAccess },
}))

const { validateMcpServer } = await import('./mcp-validator')

describe('MCP validator 健康诊断', () => {
  test('缺少 HTTP URL 时返回配置诊断', async () => {
    const result = await validateMcpServer('demo', { type: 'http', enabled: true })

    expect(result.valid).toBe(false)
    expect(result.diagnostic.stage).toBe('configuration')
    expect(result.diagnostic.status).toBe('invalid_config')
    expect(result.message).toBe(result.diagnostic.message)
  })

  test('缺少 stdio command 时不会启动进程且返回安全诊断', async () => {
    const result = await validateMcpServer('demo', { type: 'stdio', enabled: true })

    expect(result.valid).toBe(false)
    expect(result.diagnostic.stage).toBe('configuration')
    expect(result.diagnostic.message).not.toContain('undefined')
  })

  test('无效 URL 不把地址带入诊断', async () => {
    const result = await validateMcpServer('demo', { type: 'http', url: 'not-a-url', enabled: true })

    expect(result.valid).toBe(false)
    expect(result.diagnostic.status).toBe('invalid_config')
    expect(result.diagnostic.message).not.toContain('not-a-url')
  })
})
