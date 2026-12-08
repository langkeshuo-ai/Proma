/**
 * MCP 服务器验证器
 *
 * 在将 MCP 服务器配置传递给 Agent SDK 之前，验证其可用性：
 * - stdio 类型：检查命令是否存在
 * - http/sse 类型：可选地 ping URL
 *
 * 避免配置错误的 MCP 服务器导致整个 Agent SDK 无法启动。
 */

import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createManagedProxyFetch } from './proxy-fetch'
import { getEffectiveProxyUrl } from './proxy-settings-service'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  classifyMcpFailure,
  createMcpConnectedDiagnostic,
  normalizeMcpTransportType,
} from '@proma/shared'
import type { McpHealthDiagnostic, McpServerEntry } from '@proma/shared'
import { getMcpApiKeyEnvironment, getMcpOAuthHeaders } from './mcp-oauth-service'

/**
 * MCP 验证结果
 */
export interface McpValidationResult {
  /** 服务器名称 */
  name: string
  /** 是否验证通过 */
  valid: boolean
  /** 成功或失败的安全可读结果 */
  message?: string
  /** 失败原因（兼容旧调用方；只包含安全摘要） */
  reason?: string
  /** 统一的非敏感健康诊断 */
  diagnostic: McpHealthDiagnostic
}

function getHttpStatus(error: unknown): number | undefined {
  if (error instanceof StreamableHTTPError) return error.code
  if (!error || typeof error !== 'object') return undefined
  const status = (error as { status?: unknown; statusCode?: unknown }).status
    ?? (error as { statusCode?: unknown }).statusCode
  return typeof status === 'number' && Number.isInteger(status) ? status : undefined
}

function failureResult(name: string, diagnostic: McpHealthDiagnostic): McpValidationResult {
  return {
    name,
    valid: false,
    reason: diagnostic.message,
    message: diagnostic.message,
    diagnostic,
  }
}

/**
 * 验证单个 MCP 服务器配置
 *
 * @param name 服务器名称
 * @param entry MCP 服务器配置
 * @returns 验证结果
 */
export async function validateMcpServer(
  name: string,
  entry: McpServerEntry,
  workspaceSlug?: string,
): Promise<McpValidationResult> {
  const type = normalizeMcpTransportType((entry as { type?: unknown }).type)

  if (!type) {
    return failureResult(name, classifyMcpFailure({ stage: 'configuration', message: '未知的 MCP 传输类型' }))
  }

  if (type === 'stdio' && (!entry.command || !(await isCommandAvailable(entry.command)))) {
    return failureResult(name, classifyMcpFailure({
      stage: 'configuration',
      message: entry.command ? 'MCP command 不存在或不可执行' : '缺少 command 字段',
    }))
  }

  if ((type === 'http' || type === 'sse') && !entry.url) {
    return failureResult(name, classifyMcpFailure({ stage: 'configuration', message: '缺少 url 字段' }))
  }

  if (type === 'http' || type === 'sse') {
    try {
      new URL(entry.url!)
    } catch {
      return failureResult(name, classifyMcpFailure({ stage: 'configuration', message: 'MCP URL 格式无效' }))
    }
  }

  const client = new Client({ name: 'Proma MCP validator', version: '1.0.0' }, { capabilities: {} })
  let transport: StdioClientTransport | SSEClientTransport | StreamableHTTPClientTransport | undefined
  const timeoutMs = Math.max(1, entry.timeout ?? 30) * 1000

  let proxyFetch: ReturnType<typeof createManagedProxyFetch> | undefined

  let connected = false
  try {
    proxyFetch = (type === 'http' || type === 'sse')
      ? createManagedProxyFetch(await getEffectiveProxyUrl())
      : undefined

    if (type === 'stdio') {
      const credentialEnv = workspaceSlug ? getMcpApiKeyEnvironment(workspaceSlug, name, entry) : undefined
      const env = {
        ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
        ...(entry.env ?? {}),
        ...(credentialEnv ?? {}),
      }
      transport = new StdioClientTransport({ command: entry.command!, args: entry.args, env, stderr: 'pipe' })
    } else {
      const oauthHeaders = workspaceSlug ? await getMcpOAuthHeaders(workspaceSlug, name, entry.url!) : undefined
      const headers = { ...(entry.headers ?? {}), ...(oauthHeaders ?? {}) }
      const requestInit = Object.keys(headers).length > 0 ? { headers } : undefined
      if (type === 'http') transport = new StreamableHTTPClientTransport(new URL(entry.url!), { requestInit, fetch: proxyFetch?.fetch })
      else transport = new SSEClientTransport(new URL(entry.url!), { requestInit, fetch: proxyFetch?.fetch })
    }

    await client.connect(transport, { timeout: timeoutMs })
    connected = true
    const result = await client.listTools(undefined, { timeout: timeoutMs })
    const diagnostic = createMcpConnectedDiagnostic(result.tools.length)
    return { name, valid: true, message: diagnostic.message, diagnostic }
  } catch (error) {
    const diagnostic = classifyMcpFailure({
      stage: connected ? 'tool_discovery' : 'handshake',
      httpStatus: getHttpStatus(error),
      message: error instanceof Error ? error.message : undefined,
    })
    return failureResult(name, diagnostic)
  } finally {
    try { await transport?.close() } catch { /* 验证结束时忽略关闭错误 */ }
    await proxyFetch?.close()
  }
}

/**
 * 检查命令是否可用
 *
 * 策略：
 * 1. 如果是绝对路径，检查文件是否存在
 * 2. 如果是相对命令（如 npx），使用 which 查找
 */
async function isCommandAvailable(command: string): Promise<boolean> {
  // 绝对路径
  if (command.startsWith('/') || command.startsWith('\\') || /^[A-Z]:/i.test(command)) {
    return existsSync(command)
  }

  // 相对命令：使用 which 查找。使用参数数组，避免 MCP 配置中的命令名进入 shell。
  try {
    const whichCommand = process.platform === 'win32' ? 'where' : 'which'
    execFileSync(whichCommand, [command], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/**
 * 批量验证 MCP 服务器配置
 *
 * @param servers MCP 服务器配置对象
 * @returns 验证结果数组
 */
export async function validateMcpServers(
  servers: Record<string, McpServerEntry>,
  workspaceSlug?: string,
): Promise<McpValidationResult[]> {
  const results: McpValidationResult[] = []

  for (const [name, entry] of Object.entries(servers)) {
    // 跳过未启用的服务器
    if (!entry.enabled) continue

    const result = await validateMcpServer(name, entry, workspaceSlug)
    results.push(result)
  }

  return results
}
