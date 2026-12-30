/** MCP 连接健康诊断的非敏感共享模型。 */

export type McpHealthStage =
  | 'configuration'
  | 'authorization'
  | 'connection'
  | 'handshake'
  | 'tool_discovery'
  | 'tool_execution'

export type McpHealthStatus =
  | 'connected'
  | 'empty_tools'
  | 'invalid_config'
  | 'auth_required'
  | 'unauthorized'
  | 'unreachable'
  | 'handshake_failed'
  | 'tool_discovery_failed'
  | 'tool_execution_failed'

export interface McpHealthDiagnostic {
  stage: McpHealthStage
  status: McpHealthStatus
  message: string
  action: string
  timestamp: number
  toolCount?: number
}

export interface McpHealthFailureInput {
  stage?: McpHealthStage
  message?: string
  httpStatus?: number
  timestamp?: number
}

const SENSITIVE_TEXT_PATTERN = /(authorization|bearer|token|api[-_ ]?key|client[-_ ]?secret|access[-_ ]?token|refresh[-_ ]?token)/i
const URL_PATTERN = /https?:\/\/[^\s)]+/gi
const PATH_QUERY_PATTERN = /([?&](?:token|key|secret|code|authorization|access_token|refresh_token)=)[^\s&]*/gi

function safeMessage(message: string | undefined, fallback: string): string {
  if (!message || SENSITIVE_TEXT_PATTERN.test(message)) return fallback
  const sanitized = message
    .replace(URL_PATTERN, '[远程地址]')
    .replace(PATH_QUERY_PATTERN, '$1[已隐藏]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180)
  return sanitized || fallback
}

function createDiagnostic(
  stage: McpHealthStage,
  status: McpHealthStatus,
  message: string,
  action: string,
  input: McpHealthFailureInput,
  toolCount?: number,
): McpHealthDiagnostic {
  return {
    stage,
    status,
    message,
    action,
    timestamp: input.timestamp ?? Date.now(),
    ...(toolCount === undefined ? {} : { toolCount }),
  }
}

/** 创建成功的 MCP 诊断。 */
export function createMcpConnectedDiagnostic(toolCount: number, timestamp?: number): McpHealthDiagnostic {
  return createDiagnostic(
    toolCount === 0 ? 'tool_discovery' : 'connection',
    toolCount === 0 ? 'empty_tools' : 'connected',
    toolCount === 0 ? '握手成功，但服务器没有发现工具' : `MCP 握手成功，发现 ${toolCount} 个工具`,
    toolCount === 0 ? '检查服务器是否正确暴露 MCP 工具' : '可以使用该 MCP 工具',
    { timestamp },
    toolCount,
  )
}

/** 将验证阶段的错误归类为可展示、且不包含凭据的诊断。 */
export function classifyMcpFailure(input: McpHealthFailureInput): McpHealthDiagnostic {
  const message = input.message ?? ''
  const lowerMessage = message.toLocaleLowerCase()

  if (
    input.httpStatus === 401 ||
    input.httpStatus === 403 ||
    lowerMessage.includes('missing required authorization header') ||
    lowerMessage.includes('authorization') ||
    lowerMessage.includes('api key') ||
    lowerMessage.includes('credential') ||
    lowerMessage.includes('no credentials') ||
    lowerMessage.includes('not authenticated') ||
    lowerMessage.includes('unauthenticated')
  ) {
    return createDiagnostic(
      'authorization',
      input.httpStatus === 403 ? 'unauthorized' : 'auth_required',
      input.httpStatus === 403 ? '服务器拒绝了当前授权' : '需要完成 MCP 授权',
      '请在 MCP 设置中完成授权，然后重新测试连接',
      input,
    )
  }

  if (lowerMessage.includes('timeout') || lowerMessage.includes('timed out') || lowerMessage.includes('econnrefused') || lowerMessage.includes('network') || lowerMessage.includes('fetch failed')) {
    if (input.stage === 'tool_discovery') {
      return createDiagnostic('tool_discovery', 'tool_discovery_failed', 'MCP 工具发现超时', '检查服务器的 tools/list 实现和响应时间后重新测试', input)
    }
    if (input.stage === 'tool_execution') {
      return createDiagnostic('tool_execution', 'tool_execution_failed', 'MCP 工具执行超时', '检查工具参数和服务器状态后重试', input)
    }
    return createDiagnostic(
      'connection',
      'unreachable',
      '无法连接到 MCP 服务器',
      '检查服务器地址、网络和代理设置，然后重新测试',
      input,
    )
  }

  const stage = input.stage ?? 'handshake'
  if (stage === 'configuration') {
    return createDiagnostic('configuration', 'invalid_config', safeMessage(message, 'MCP 配置不完整或格式无效'), '补充必填配置后重新测试', input)
  }
  if (stage === 'tool_discovery') {
    return createDiagnostic('tool_discovery', 'tool_discovery_failed', 'MCP 工具发现失败', '检查服务器的 tools/list 实现后重新测试', input)
  }
  if (stage === 'tool_execution') {
    return createDiagnostic('tool_execution', 'tool_execution_failed', 'MCP 工具执行失败', '检查工具参数和服务器状态后重试', input)
  }
  return createDiagnostic('handshake', 'handshake_failed', 'MCP 握手失败', '检查 MCP 协议版本和服务器状态后重新测试', input)
}

/** 将旧验证结果转换为健康诊断，供旧配置和渐进升级使用。 */
export function createMcpDiagnosticFromValidation(
  success: boolean,
  message: string | undefined,
  timestamp: number,
  toolCount?: number,
): McpHealthDiagnostic {
  if (success) return createMcpConnectedDiagnostic(toolCount ?? 0, timestamp)
  return classifyMcpFailure({ message, timestamp })
}
