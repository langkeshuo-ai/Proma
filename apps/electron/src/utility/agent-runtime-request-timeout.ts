import { AGENT_RUNTIME_METHODS } from '@proma/shared'

const DEFAULT_PARENT_REQUEST_TIMEOUT_MS = 120_000
// AskUserQuestion 属于用户主导的自由文本交互；两分钟不足以完成输入。
export const ASK_USER_QUESTION_TIMEOUT_MS = 15 * 60_000

/**
 * 协作等待类自定义工具的跨进程等待上限。
 *
 * 这些工具在主进程内自带受控等待屏障（等待协作子会话收敛），预期执行时间可达
 * 小时级；沿用 120s 默认上限会让 Utility Process 在工具仍在正常等待时误判为
 * 超时并取消主进程执行（上游 issue #2049）。
 *
 * - mcp__collaboration__wait_for_delegations：timeoutSeconds 最大
 *   MAX_DELEGATION_WAIT_SECONDS = 7200s（main/lib/agent-collaboration-utils.ts）
 * - mcp__collaboration__continue_delegation：追加指令后内部最多等待
 *   DEFAULT_DELEGATION_WAIT_SECONDS = 3600s
 *
 * 统一放宽到 2h5m，覆盖两者并留出协议往返余量；工具名定义见
 * main/lib/agent-collaboration-tools.ts 的 buildPiCollaborationTools。
 */
export const COLLABORATION_WAIT_TOOL_TIMEOUT_MS = 125 * 60_000
const LONG_RUNNING_CUSTOM_TOOLS = new Set([
  'mcp__collaboration__wait_for_delegations',
  'mcp__collaboration__continue_delegation',
])

/**
 * Utility Process 请求主进程的等待时间。
 * 按「方法 + 工具名」覆盖：AskUserQuestion（用户交互）与协作等待类工具
 * （长执行屏障）延长，其余跨进程能力调用保持 120s 故障检测。
 */
export function getParentRequestTimeoutMs(method: string, payload: unknown): number {
  const toolName = (payload as { toolName?: unknown } | null)?.toolName
  if (
    method === AGENT_RUNTIME_METHODS.CAPABILITY_CAN_USE_TOOL
    && toolName === 'AskUserQuestion'
  ) {
    return ASK_USER_QUESTION_TIMEOUT_MS
  }
  if (
    method === AGENT_RUNTIME_METHODS.CAPABILITY_CUSTOM_TOOL
    && typeof toolName === 'string'
    && LONG_RUNNING_CUSTOM_TOOLS.has(toolName)
  ) {
    return COLLABORATION_WAIT_TOOL_TIMEOUT_MS
  }
  return DEFAULT_PARENT_REQUEST_TIMEOUT_MS
}
