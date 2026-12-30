/**
 * Agent 权限服务
 *
 * 核心职责：
 * - 管理 pending 权限请求（Promise + Map 模式）
 * - 为非 bypass 模式的破坏性操作保留单次确认
 * - 在会话结束或中断时收敛 pending 请求
 *
 * 参考 Craft Agents OSS 的 Promise + Map 异步等待模式。
 */

import { randomUUID } from 'node:crypto'
import type {
  PromaPermissionMode,
  PermissionRequest,
  DangerLevel,
} from '@proma/shared'
import {
  isDangerousCommand,
  hasDangerousStructure,
} from '@proma/shared'

/** SDK PermissionBehavior */
type PermissionBehavior = 'allow' | 'deny'

/** SDK PermissionUpdateDestination */
type PermissionUpdateDestination = 'userSettings' | 'projectSettings' | 'localSettings' | 'session' | 'cliArg'

/** SDK 权限规则值 */
interface PermissionRuleValue {
  toolName: string
  ruleContent?: string
}

/** SDK PermissionUpdate（匹配 SDK 0.2.63） */
export type PermissionUpdate = {
  type: 'addRules' | 'replaceRules' | 'removeRules'
  rules: PermissionRuleValue[]
  behavior: PermissionBehavior
  destination: PermissionUpdateDestination
} | {
  type: 'setMode'
  mode: string
  destination: PermissionUpdateDestination
} | {
  type: 'addDirectories' | 'removeDirectories'
  directories: string[]
  destination: PermissionUpdateDestination
}

/** SDK PermissionDecisionClassification（匹配 SDK 0.2.120） */
type PermissionDecisionClassification = 'user_temporary' | 'user_permanent' | 'user_reject'

/** SDK PermissionResult（匹配 SDK 0.2.120） */
export type PermissionResult = {
  behavior: 'allow'
  updatedInput?: Record<string, unknown>
  updatedPermissions?: PermissionUpdate[]
  toolUseID?: string
  decisionClassification?: PermissionDecisionClassification
} | {
  behavior: 'deny'
  message: string
  interrupt?: boolean
  toolUseID?: string
  decisionClassification?: PermissionDecisionClassification
}

/** canUseTool 回调的 options 参数（匹配 SDK CanUseTool） */
export interface CanUseToolOptions {
  signal: AbortSignal
  suggestions?: PermissionUpdate[]
  blockedPath?: string
  decisionReason?: string
  decisionReasonType?: string
  classifierApprovable?: boolean
  toolUseID: string
  agentID?: string
  title?: string
  displayName?: string
  description?: string
}

/** 待处理的权限请求 */
interface PendingPermission {
  resolve: (result: PermissionResult) => void
  request: PermissionRequest
  /** 移除本次请求挂在该 AbortSignal 上的监听器；请求结束时必须调用。 */
  detachAbort?: () => void
}

/**
 * Agent 权限服务
 *
 * 单例模式，管理所有会话的权限状态。
 */
export class AgentPermissionService {
  /** 待处理的权限请求 Map（requestId → PendingPermission） */
  private pendingPermissions = new Map<string, PendingPermission>()

  /**
   * 为破坏性操作创建不可白名单化的单次确认请求。
   * 即使会话处于 bypassPermissions，调用方也可用此入口保留最后的用户确认边界。
   */
  requestSingleApproval(
    sessionId: string,
    toolName: string,
    input: Record<string, unknown>,
    options: CanUseToolOptions,
    sendToRenderer: (request: PermissionRequest) => void,
  ): Promise<PermissionResult> {
    const request: PermissionRequest = {
      ...this.buildPermissionRequest(sessionId, toolName, input, options),
      dangerLevel: 'dangerous',
      allowAlways: false,
    }
    return this.waitForPermissionDecision(request, options.signal, sendToRenderer)
  }

  /**
   * 发送权限请求并等待用户决定。
   *
   * abort 监听只服务本次请求：用户响应、会话结束或中断都必须移除监听器，
   * 避免长期运行的主进程在同一个 AbortSignal 上不断累积监听器。
   */
  private waitForPermissionDecision(
    request: PermissionRequest,
    signal: AbortSignal,
    sendToRenderer: (request: PermissionRequest) => void,
  ): Promise<PermissionResult> {
    sendToRenderer(request)
    return new Promise<PermissionResult>((resolve) => {
      const onAbort = (): void => {
        this.settlePending(request.requestId, { behavior: 'deny' as const, message: '操作已中止' })
      }
      const detachAbort = (): void => signal.removeEventListener('abort', onAbort)
      this.pendingPermissions.set(request.requestId, { resolve, request, detachAbort })
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  /** 结束单个待处理请求：移除 abort 监听后 resolve，保证只结算一次。 */
  private settlePending(requestId: string, result: PermissionResult): boolean {
    const pending = this.pendingPermissions.get(requestId)
    if (!pending) return false
    this.pendingPermissions.delete(requestId)
    pending.detachAbort?.()
    pending.resolve(result)
    return true
  }

  /**
   * 响应权限请求（由 IPC handler 调用）
   *
   * @returns 对应的 sessionId，用于向渲染进程发送 resolved 事件；未找到请求时返回 null
   */
  respondToPermission(requestId: string, behavior: 'allow' | 'deny', alwaysAllow: boolean): string | null {
    const pending = this.pendingPermissions.get(requestId)
    if (!pending) return null

    const sessionId = pending.request.sessionId

    this.settlePending(
      requestId,
      behavior === 'allow'
        ? { behavior: 'allow' as const, updatedInput: pending.request.toolInput }
        : { behavior: 'deny' as const, message: '用户拒绝了此操作' }
    )
    return sessionId
  }

  /**
   * 清除指定会话的所有待处理请求（会话结束或中止时调用）
   */
  clearSessionPending(sessionId: string): void {
    for (const [requestId, pending] of [...this.pendingPermissions]) {
      if (pending.request.sessionId === sessionId) {
        this.settlePending(requestId, { behavior: 'deny' as const, message: '会话已结束' })
      }
    }
  }

  /**
   * 获取当前所有待处理的权限请求（用于渲染进程重载后恢复状态）
   */
  getPendingRequests(): PermissionRequest[] {
    return [...this.pendingPermissions.values()].map((p) => p.request)
  }

  /**
   * 构建权限请求对象
   */
  private buildPermissionRequest(
    sessionId: string,
    toolName: string,
    input: Record<string, unknown>,
    options: CanUseToolOptions,
  ): PermissionRequest {
    const command = (toolName === 'Bash' || toolName === 'PowerShell') && typeof input.command === 'string'
      ? input.command
      : undefined

    return {
      requestId: randomUUID(),
      sessionId,
      toolName,
      toolInput: input,
      description: this.buildDescription(toolName, input),
      command,
      dangerLevel: this.assessDangerLevel(toolName, input),
      decisionReason: options.decisionReason,
      decisionReasonType: options.decisionReasonType,
      classifierApprovable: options.classifierApprovable,
      sdkDisplayName: options.displayName,
      sdkTitle: options.title,
      sdkDescription: options.description,
      // PowerShell 目前没有 Bash 等价的命令级白名单和危险分类；每次都要求明确批准。
      ...(toolName === 'PowerShell' ? { allowAlways: false } : {}),
    }
  }

  /**
   * 生成人类可读的操作描述
   */
  private buildDescription(toolName: string, input: Record<string, unknown>): string {
    switch (toolName) {
      case 'Bash':
        return typeof input.command === 'string'
          ? `执行命令: ${input.command.slice(0, 200)}`
          : '执行 Bash 命令'
      case 'PowerShell':
        return typeof input.command === 'string'
          ? `执行 PowerShell 命令: ${input.command.slice(0, 200)}`
          : '执行 PowerShell 命令'
      case 'Write':
        return typeof input.file_path === 'string'
          ? `写入文件: ${input.file_path}`
          : '写入文件'
      case 'Edit':
        return typeof input.file_path === 'string'
          ? `编辑文件: ${input.file_path}`
          : '编辑文件'
      case 'NotebookEdit':
        return typeof input.notebook_path === 'string'
          ? `编辑 Notebook: ${input.notebook_path}`
          : '编辑 Notebook'
      case 'Task':
        return typeof input.description === 'string'
          ? `启动子任务: ${input.description}`
          : '启动子任务'
      case 'REPL':
        return typeof input.description === 'string'
          ? `执行 REPL: ${input.description}`
          : '执行 REPL 代码'
      case 'Workflow':
        return typeof input.name === 'string'
          ? `运行工作流: ${input.name}`
          : '运行工作流'
      case 'ScheduleWakeup':
        return typeof input.reason === 'string'
          ? `安排会话唤醒: ${input.reason}`
          : '安排会话唤醒'
      case 'Monitor':
        return typeof input.description === 'string'
          ? `启动监控任务: ${input.description}`
          : '启动监控任务'
      case 'PushNotification':
        return typeof input.message === 'string'
          ? `发送通知: ${input.message}`
          : '发送通知'
      default:
        return `使用工具: ${toolName}`
    }
  }

  /**
   * 评估操作的危险等级
   */
  private assessDangerLevel(toolName: string, input: Record<string, unknown>): DangerLevel {
    if (toolName === 'Bash') {
      const command = typeof input.command === 'string' ? input.command : ''
      if (isDangerousCommand(command)) return 'dangerous'
      if (hasDangerousStructure(command)) return 'normal'
      return 'normal'
    }

    // 文件写入操作默认为 normal
    if (['Write', 'Edit', 'NotebookEdit'].includes(toolName)) return 'normal'

    // Task 工具默认为 normal
    if (toolName === 'Task') return 'normal'

    // 新 SDK 的后台/定时/通知/脚本能力都可能产生会话外影响，需要明确审批
    if (['REPL', 'Workflow', 'ScheduleWakeup', 'Monitor', 'PushNotification', 'CronCreate', 'CronDelete', 'RemoteTrigger'].includes(toolName)) {
      return 'normal'
    }

    return 'normal'
  }
}

/** 全局权限服务实例 */
export const permissionService = new AgentPermissionService()
