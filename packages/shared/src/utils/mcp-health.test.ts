import { describe, expect, test } from 'bun:test'
import {
  classifyMcpFailure,
  createMcpConnectedDiagnostic,
} from './mcp-health'

describe('MCP 健康诊断', () => {
  test('将缺少 Authorization header 归类为需要授权', () => {
    const diagnostic = classifyMcpFailure({ message: 'Streamable HTTP error: missing required Authorization header' })

    expect(diagnostic.stage).toBe('authorization')
    expect(diagnostic.status).toBe('auth_required')
    expect(diagnostic.message).toContain('授权')
    expect(diagnostic.message).not.toContain('Authorization')
  })

  test('将超时归类为连接不可达', () => {
    const diagnostic = classifyMcpFailure({ message: 'Request timed out while connecting' })

    expect(diagnostic.stage).toBe('connection')
    expect(diagnostic.status).toBe('unreachable')
  })

  test('保留工具发现失败阶段并清洗远程地址', () => {
    const diagnostic = classifyMcpFailure({
      stage: 'tool_discovery',
      message: 'listTools failed at https://example.test/mcp?token=secret',
    })

    expect(diagnostic.stage).toBe('tool_discovery')
    expect(diagnostic.status).toBe('tool_discovery_failed')
    expect(diagnostic.message).not.toContain('example.test')
    expect(diagnostic.message).not.toContain('secret')
  })

  test('工具发现超时时保留工具发现阶段', () => {
    const diagnostic = classifyMcpFailure({ stage: 'tool_discovery', message: 'request timed out' })

    expect(diagnostic.stage).toBe('tool_discovery')
    expect(diagnostic.status).toBe('tool_discovery_failed')
  })

  test('成功发现零个工具时给出空工具状态', () => {
    const diagnostic = createMcpConnectedDiagnostic(0)

    expect(diagnostic.status).toBe('empty_tools')
    expect(diagnostic.stage).toBe('tool_discovery')
    expect(diagnostic.toolCount).toBe(0)
  })

  test('成功发现工具时给出已连接状态', () => {
    const diagnostic = createMcpConnectedDiagnostic(2)

    expect(diagnostic.status).toBe('connected')
    expect(diagnostic.toolCount).toBe(2)
  })

  test('查询参数中的密钥值会被清洗', () => {
    const diagnostic = classifyMcpFailure({ stage: 'configuration', message: '配置失败?token=very-secret' })

    expect(diagnostic.message).not.toContain('very-secret')
  })

  test('敏感错误文本不会进入诊断消息', () => {
    const diagnostic = classifyMcpFailure({ message: 'Authorization: Bearer very-secret-token' })

    expect(diagnostic.message).not.toContain('very-secret-token')
    expect(diagnostic.message).toContain('授权')
  })
})
