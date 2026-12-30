/**
 * 独立主会话交接（Session Handoff）纯逻辑
 *
 * 用户在来源会话中明确要求“开新会话继续做”时，Agent 通过 SessionHandoff 工具
 * 创建一个普通 Agent 主会话并交接结构化任务。此处不依赖 Electron，便于单元测试。
 *
 * 与 collaboration 的委派子会话严格区分：
 * - 不写 parentSessionId / rootSessionId / sourceDelegationId / delegationDepth；
 * - 不进入协作树、等待屏障或子会话并发限制；
 * - 新会话使用自己的权限模式，不继承来源会话的 bypass 授权。
 */

import { PROMA_DEFAULT_PERMISSION_MODE } from '@proma/shared'
import type {
  AgentSessionHandoffStatus,
  AgentSessionMeta,
  PromaEvent,
  PromaPermissionMode,
} from '@proma/shared'

export const SESSION_HANDOFF_MAX_GOAL_CHARS = 4_000
export const SESSION_HANDOFF_MAX_DOCUMENT_CHARS = 20_000
export const SESSION_HANDOFF_MAX_ITEM_CHARS = 1_000
export const SESSION_HANDOFF_MAX_ITEMS = 50
export const SESSION_HANDOFF_MAX_TITLE_CHARS = 80

/** 交接启动等待窗口：过短会把正常启动误判为超时，过长会让来源会话长时间停在等待态。 */
export const SESSION_HANDOFF_START_TIMEOUT_MS = 30_000

/** 工具调用方必须提供的来源会话上下文。 */
export interface SessionHandoffToolContext {
  sessionId: string
  channelId: string
  modelId?: string
  workspaceId?: string
  triggeredBy?: 'user' | 'automation' | 'delegation' | 'external'
}

/** SessionHandoff 工具的输入参数。 */
export interface SessionHandoffInput {
  /** 新会话标题；未传时由任务目标生成。 */
  title?: string
  /** 任务目标（必填）。 */
  goal: string
  /** 已存在的交接文档路径；只作为引用交给新会话，不在这里读取。 */
  handoffDocumentPath?: string
  /** 内联交接文档正文；与路径可同时提供。 */
  handoffDocument?: string
  /** 已完成项。 */
  completed?: string[]
  /** 剩余工作。 */
  remaining?: string[]
  /** 验证记录。 */
  verification?: string[]
  /** 任务约束。 */
  constraints?: string[]
  /** 是否在新会话中立即启动交接任务；默认 true。 */
  start?: boolean
  /** 可选的目标模型 ID；未传时继承来源会话。 */
  modelId?: string
}

/** 校验并归一化后的交接输入。 */
export interface NormalizedSessionHandoff {
  title: string
  goal: string
  handoffDocumentPath?: string
  handoffDocument?: string
  completed: string[]
  remaining: string[]
  verification: string[]
  constraints: string[]
  start: boolean
  modelId?: string
}

/** 启动新会话交接任务的输入。 */
export interface SessionHandoffStartInput {
  sessionId: string
  userMessage: string
  channelId: string
  modelId?: string
  workspaceId?: string
}

/** 启动结果；timeout 表示等待窗口内未收到启动/失败信号，不能当作成功。 */
export type SessionHandoffStartStatus = 'running' | 'failed' | 'timeout'

export interface SessionHandoffStartResult {
  status: SessionHandoffStartStatus
  error?: string
}

/**
 * 新会话权限不得高于来源会话。
 *
 * Proma 目前只有 bypassPermissions 与 plan 两种模式：来源为 plan 时目标必须保持
 * plan；其余情况沿用来源模式，缺失时退回产品默认值。绝不能把 plan 来源写成
 * 默认的 bypassPermissions，否则交接等于替用户扩大授权。
 */
export function resolveHandoffPermissionMode(
  sourceMode: PromaPermissionMode | undefined,
): PromaPermissionMode {
  if (sourceMode === 'plan') return 'plan'
  return sourceMode ?? PROMA_DEFAULT_PERMISSION_MODE
}

/**
 * 交接事件只需要侧栏/卡片字段；剥离仅供主进程 fork/rewind 使用的 piEntryBindings，
 * 避免长会话把整份 entry 映射复制到每一条交接事件。
 */
export function toHandoffEventSession(
  meta: AgentSessionMeta | undefined,
): AgentSessionMeta | undefined {
  if (!meta) return undefined
  const { piEntryBindings: _piEntryBindings, ...session } = meta
  return session
}

/** 工具返回给 Agent 的结果。 */
export interface SessionHandoffToolResult {
  handoffId: string
  sourceSessionId: string
  sessionId: string
  title: string
  workspaceId?: string
  status: AgentSessionHandoffStatus
  started: boolean
  reused: boolean
  retried: boolean
  canRetry: boolean
  error?: string
  handoffDocumentPath?: string
  open: { sessionId: string; title: string }
  note: string
}

/** 交接调用的去重/排队选项。 */
export interface SessionHandoffHandleOptions {
  /**
   * 调用方定义的任务键（建议传 toolCallId）。
   * 同一来源下相同键复用同一个 Promise；不同键串行执行，绝不静默丢弃。
   */
  requestKey?: string
}

export interface SessionHandoffWorkspaceInfo {
  slug: string
  /** 用户项目根目录；未设置 Proma 托管项目时为 undefined。 */
  projectDirectory?: string
}

/** 可注入依赖，避免纯逻辑模块依赖 Electron 与磁盘。 */
export interface SessionHandoffDeps {
  createId(): string
  getSessionMeta(id: string): AgentSessionMeta | undefined
  createSession(input: {
    title: string
    channelId: string
    workspaceId: string
    modelId?: string
  }): AgentSessionMeta
  updateSessionMeta(id: string, updates: Partial<AgentSessionMeta>): void
  getWorkspaceInfo(workspaceId: string): SessionHandoffWorkspaceInfo | undefined
  writeHandoffDocument(input: {
    sessionId: string
    handoffId: string
    workspaceSlug: string
    content: string
  }): string
  startSession(input: SessionHandoffStartInput): Promise<SessionHandoffStartResult>
  emitEvent(sourceSessionId: string, event: PromaEvent): void
}

function trimToLimit(value: string | undefined, limit: number, field: string): string | undefined {
  const trimmed = value?.trim()
  if (!trimmed) return undefined
  if (trimmed.length > limit) {
    throw new Error(`${field} 超过 ${limit} 字符限制`)
  }
  return trimmed
}

function normalizeItems(value: string[] | undefined, field: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    throw new Error(`${field} 必须是字符串数组`)
  }
  if (value.length > SESSION_HANDOFF_MAX_ITEMS) {
    throw new Error(`${field} 最多 ${SESSION_HANDOFF_MAX_ITEMS} 项`)
  }
  const normalized: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') {
      throw new Error(`${field} 必须是字符串数组`)
    }
    const trimmed = item.trim()
    if (!trimmed) continue
    if (trimmed.length > SESSION_HANDOFF_MAX_ITEM_CHARS) {
      throw new Error(`${field} 单项超过 ${SESSION_HANDOFF_MAX_ITEM_CHARS} 字符限制`)
    }
    if (!normalized.includes(trimmed)) normalized.push(trimmed)
  }
  return normalized
}

/** 校验并归一化 SessionHandoff 输入；空白目标直接拒绝。 */
export function normalizeSessionHandoffInput(input: SessionHandoffInput): NormalizedSessionHandoff {
  const goal = trimToLimit(input.goal, SESSION_HANDOFF_MAX_GOAL_CHARS, '任务目标')
  if (!goal) throw new Error('任务目标（goal）不能为空')

  const title = trimToLimit(input.title, SESSION_HANDOFF_MAX_TITLE_CHARS, '新会话标题')
  const handoffDocument = trimToLimit(
    input.handoffDocument,
    SESSION_HANDOFF_MAX_DOCUMENT_CHARS,
    '交接文档正文',
  )
  const handoffDocumentPath = trimToLimit(input.handoffDocumentPath, 2_000, '交接文档路径')
  const modelId = trimToLimit(input.modelId, 200, '目标模型 ID')

  return {
    title: title ?? `继续：${goal.slice(0, 60)}`,
    goal,
    ...(handoffDocumentPath ? { handoffDocumentPath } : {}),
    ...(handoffDocument ? { handoffDocument } : {}),
    completed: normalizeItems(input.completed, '已完成项（completed）'),
    remaining: normalizeItems(input.remaining, '剩余工作（remaining）'),
    verification: normalizeItems(input.verification, '验证记录（verification）'),
    constraints: normalizeItems(input.constraints, '任务约束（constraints）'),
    start: input.start !== false,
    ...(modelId ? { modelId } : {}),
  }
}

/**
 * 工具注入边界：只有绑定项目的真实桌面用户主会话才注入 SessionHandoff。
 * 自动化、协作子代理和外部 Bridge 连工具都不会看到，避免误用和递归创建。
 */
export function isSessionHandoffToolAvailable(input: {
  workspaceId?: string
  triggeredBy?: 'user' | 'automation' | 'delegation' | 'external'
  /** 当前会话本身由交接创建时不再注入工具，避免递归交接。 */
  handoffBlocked?: boolean
}): boolean {
  return !input.handoffBlocked
    && !!input.workspaceId?.trim()
    && (input.triggeredBy === undefined || input.triggeredBy === 'user')
}

/**
 * 权限边界：只有真实桌面用户主会话可以发起独立会话交接。
 * 自动化、协作子代理和外部 Bridge 无法取得用户当次明确指令，必须拒绝。
 */
export function assertSessionHandoffAllowed(
  ctx: SessionHandoffToolContext,
  sourceMeta: AgentSessionMeta | undefined,
): void {
  if (ctx.triggeredBy === 'automation' || ctx.triggeredBy === 'delegation' || ctx.triggeredBy === 'external') {
    throw new Error('只有用户主会话可以创建独立会话交接；自动化、协作子代理和外部桥接不能调用此工具')
  }
  if (!ctx.channelId?.trim()) {
    throw new Error('创建独立会话需要可用的 channelId')
  }
  if (!ctx.workspaceId?.trim()) {
    throw new Error('创建独立会话需要绑定项目，无法确定项目目录')
  }
  if (sourceMeta?.delegationDepth != null && sourceMeta.delegationDepth > 0) {
    throw new Error('协作子会话不能创建独立会话交接')
  }
  if (sourceMeta?.handoffFromSessionId) {
    throw new Error('该会话本身由交接创建，不能再次发起交接，避免递归创建会话')
  }
}

function renderList(title: string, items: string[]): string {
  if (items.length === 0) return `## ${title}\n\n（无）\n`
  return `## ${title}\n\n${items.map((item) => `- ${item}`).join('\n')}\n`
}

/** 生成写入目标会话工作台的交接文档；只包含结构化交接信息，不复制来源会话历史。 */
export function buildHandoffDocument(input: {
  handoffId: string
  sourceSessionId: string
  projectDirectory?: string
  createdAt: number
  request: NormalizedSessionHandoff
}): string {
  const { handoffId, sourceSessionId, projectDirectory, createdAt, request } = input
  const header = [
    '# 独立会话交接',
    '',
    `- 交接 ID：${handoffId}`,
    `- 来源会话：${sourceSessionId}`,
    `- 创建时间：${new Date(createdAt).toISOString()}`,
    `- 项目目录：${projectDirectory ?? '（未提供）'}`,
    `- 交接状态：${request.start ? '已请求启动' : '仅创建，未启动'}`,
    '',
    '## 任务目标',
    '',
    request.goal,
    '',
  ].join('\n')
  const documentReference = request.handoffDocumentPath
    ? `## 原交接文档路径\n\n${request.handoffDocumentPath}\n`
    : ''
  const inlineDocument = request.handoffDocument
    ? `## 交接文档正文\n\n${request.handoffDocument}\n`
    : ''
  return [
    header,
    renderList('已完成', request.completed),
    renderList('剩余工作', request.remaining),
    renderList('验证记录', request.verification),
    renderList('任务约束', request.constraints),
    documentReference,
    inlineDocument,
    '## 说明\n\n本文档只包含结构化交接信息，不包含来源会话的完整历史。执行前请核对工作树现状和未提交改动。',
    '',
  ].filter((part) => part.length > 0).join('\n')
}

/** 生成新会话首条用户消息；文档路径用于完整交接内容。 */
export function buildHandoffPrompt(input: {
  handoffId: string
  sourceSessionId: string
  targetSessionId?: string
  handoffDocumentPath?: string
  projectDirectory?: string
  request: NormalizedSessionHandoff
}): string {
  const { handoffId, sourceSessionId, targetSessionId, handoffDocumentPath, projectDirectory, request } = input
  const lines = [
    '你是由 Proma 独立主会话交接创建的新 Agent 主会话，不是协作子代理，也没有父子委派关系。',
    '',
    '## 交接信息',
    '',
    `- 交接 ID：${handoffId}`,
    `- 来源会话：${sourceSessionId}`,
    `- 项目目录：${projectDirectory ?? '（未提供）'}`,
    ...(targetSessionId ? [`- 本会话：${targetSessionId}`] : []),
    ...(handoffDocumentPath ? [`- 交接文档：${handoffDocumentPath}`] : []),
    '',
    '## 任务目标',
    '',
    request.goal,
    '',
  ]

  const appendList = (title: string, items: string[]): void => {
    if (items.length === 0) return
    lines.push(`## ${title}`, '', ...items.map((item) => `- ${item}`), '')
  }
  appendList('已完成', request.completed)
  appendList('剩余工作', request.remaining)
  appendList('验证记录', request.verification)
  appendList('任务约束', request.constraints)

  if (request.handoffDocumentPath) {
    lines.push('## 原交接文档', '', request.handoffDocumentPath, '')
  }
  if (request.handoffDocument) {
    lines.push('## 交接文档正文', '', request.handoffDocument, '')
  }

  lines.push(
    '## 工作边界',
    '',
    '- 你是该任务从当前时刻起的唯一执行者；先核对项目目录、工作树和未提交改动，避免覆盖既有修改。',
    '- 不要创建协作子代理，也不要再次调用 SessionHandoff 创建递归会话；需要另开独立会话时请让用户在上级主会话发起。',
    '- 权限按本会话默认策略执行，不继承、不复制、不扩大来源会话的授权。',
    '- 如果交接信息不足，直接列出缺口并询问用户，不要编造已完成项或验证结果。',
    '',
    '## 开始',
    '',
    '根据交接内容继续执行剩余工作；完成后说明实际修改、验证结果和仍存在的限制。',
  )
  return lines.join('\n')
}

/**
 * 交接后来源会话在目标运行期间进入只读模式。
 *
 * 这里使用白名单而不是“已知写工具黑名单”：任何未知工具、MCP 工具或未来新增的
 * 副作用工具都会被保守拒绝，避免两个会话同时修改同一任务。
 */
const HANDOFF_READ_ONLY_TOOLS = new Set([
  'Read',
  'Grep',
  'Glob',
  'WebFetch',
  'WebSearch',
  'TaskGet',
  'TaskList',
  'TodoRead',
  'TerminalList',
  'TerminalRead',
  'BrowserObserve',
  'BrowserFind',
  'BrowserExtract',
  'BrowserScreenshot',
  'BrowserListTabs',
  'BrowserWaitFor',
  'BrowserScroll',
  'BrowserHover',
  'BrowserPreviewOpen',
  'AskUserQuestion',
  'SessionHandoff',
  'mcp__planning__list_todos',
  'mcp__planning__get_todo',
  'mcp__planning__list_calendar_events',
  'mcp__planning__get_calendar_event',
  'mcp__planning__list_groups',
  'mcp__planning__list_tags',
  'mcp__planning__list_active_reminders',
])

export function isHandoffBlockedTool(toolName: string): boolean {
  return !HANDOFF_READ_ONLY_TOOLS.has(toolName)
}

function buildResultNote(result: {
  status: AgentSessionHandoffStatus
  started: boolean
  reused: boolean
  retried: boolean
  error?: string
}): string {
  if (result.error) {
    return `新会话已创建，但启动失败：${result.error}。可打开该会话查看，并重试交接启动。`
  }
  if (result.status === 'running') {
    const prefix = result.retried ? '已重试并启动' : result.reused ? '已复用现有' : '已创建并启动'
    return `${prefix}独立主会话。来源会话已停止继续修改该任务；新会话完成首轮前不会重复创建会话。`
  }
  if (result.status === 'created') {
    return '已创建独立主会话并写入交接文档，但尚未确认任务启动。需要时可在新会话中继续。'
  }
  if (result.status === 'completed') {
    return '交接的新会话已完成首轮执行。'
  }
  return '交接新会话当前不可用。'
}

/**
 * 启动时收敛遗留交接状态。
 *
 * 交接目标的运行态只在主进程内存中维护，应用退出后无法续跑：
 * - 目标 running → failed，允许来源会话重新交接；
 * - 目标 created 且已经尝试启动 → failed（启动超时或进程退出）；
 * - 目标 created 且从未启动 → 保持 created，用户可稍后启动；
 * - 来源会话状态按目标真实状态同步，避免永久停在 running。
 *
 * 直接修改传入的会话元数据，返回变更数量；调用方负责持久化索引。
 */
export function reconcileInterruptedHandoffs(sessions: AgentSessionMeta[], now: number): number {
  const byId = new Map(sessions.map((session) => [session.id, session]))
  let changed = 0

  for (const session of sessions) {
    if (!session.handoffFromSessionId) continue
    const shouldFail = session.handoffStatus === 'running'
      || (session.handoffStatus === 'created' && session.handoffStartAttempted === true)
    if (shouldFail) {
      session.handoffStatus = 'failed'
      session.updatedAt = now
      changed += 1
    }
  }

  for (const session of sessions) {
    if (!session.handoffTargetSessionId) continue
    const target = byId.get(session.handoffTargetSessionId)
    const next: AgentSessionHandoffStatus = target?.handoffStatus === 'completed'
      ? 'completed'
      : target?.handoffStatus === 'failed'
        ? 'failed'
        : target?.handoffStatus === 'created'
          ? 'created'
          : 'failed'
    if (session.handoffStatus !== next) {
      session.handoffStatus = next
      session.updatedAt = now
      changed += 1
    }
  }

  return changed
}

/**
 * 创建 SessionHandoff 服务。
 *
 * 同一来源会话的交接请求串行化；运行中的目标会话会被复用而不是重复创建。
 */
export function createSessionHandoffService(deps: SessionHandoffDeps): {
  handle(
    ctx: SessionHandoffToolContext,
    input: SessionHandoffInput,
    options?: SessionHandoffHandleOptions,
  ): Promise<SessionHandoffToolResult>
} {
  const inFlight = new Map<string, { key: string; promise: Promise<SessionHandoffToolResult> }>()

  const perform = async (
    ctx: SessionHandoffToolContext,
    input: SessionHandoffInput,
  ): Promise<SessionHandoffToolResult> => {
    const sourceMeta = deps.getSessionMeta(ctx.sessionId)
    if (!sourceMeta) throw new Error(`来源会话不存在或已删除: ${ctx.sessionId}`)
    assertSessionHandoffAllowed(ctx, sourceMeta)
    const workspaceId = ctx.workspaceId
    if (!workspaceId) throw new Error('创建独立会话需要绑定项目')

    const workspace = deps.getWorkspaceInfo(workspaceId)
    if (!workspace) throw new Error(`项目不存在或已删除: ${workspaceId}`)

    const request = normalizeSessionHandoffInput(input)
    const previousTargetId = sourceMeta?.handoffTargetSessionId
    const previousTarget = previousTargetId ? deps.getSessionMeta(previousTargetId) : undefined

    // “仅创建”的目标允许在用户后来要求启动时复用并补启动；启动超时的目标不能
    // 再次启动，避免同一会话中出现两轮重叠执行。
    const canStartExisting = !!previousTarget
      && previousTarget.handoffStatus === 'created'
      && request.start
      && previousTarget.handoffStartAttempted !== true

    // 已有运行中的交接，或已尝试启动但仍未确认的交接：直接复用，绝不创建第二个会话。
    if (
      previousTarget
      && (previousTarget.handoffStatus === 'running'
        || (previousTarget.handoffStatus === 'created' && !canStartExisting))
    ) {
      const status = previousTarget.handoffStatus
      deps.emitEvent(ctx.sessionId, {
        type: 'session_handoff',
        handoffId: previousTarget.handoffId ?? '',
        sourceSessionId: ctx.sessionId,
        targetSessionId: previousTarget.id,
        title: previousTarget.title,
        status,
        session: toHandoffEventSession(previousTarget),
      })
      return {
        handoffId: previousTarget.handoffId ?? '',
        sourceSessionId: ctx.sessionId,
        sessionId: previousTarget.id,
        title: previousTarget.title,
        workspaceId,
        status,
        started: status === 'running',
        reused: true,
        retried: false,
        canRetry: false,
        ...(previousTarget.handoffDocumentPath ? { handoffDocumentPath: previousTarget.handoffDocumentPath } : {}),
        open: { sessionId: previousTarget.id, title: previousTarget.title },
        note: buildResultNote({ status, started: status === 'running', reused: true, retried: false }),
      }
    }

    // 目标创建成功但首轮启动失败：复用同一个会话重试，避免堆积空会话。
    // 仅创建的目标在本次要求启动时也复用同一个会话，不新建第二个。
    const retrying = previousTarget?.handoffStatus === 'failed'
    const reusedExisting = !!previousTarget && (retrying || canStartExisting)
    const handoffId = reusedExisting && previousTarget.handoffId ? previousTarget.handoffId : deps.createId()
    const projectDirectory = workspace.projectDirectory
    const effectiveModelId = request.modelId ?? ctx.modelId

    const target = reusedExisting && previousTarget
      ? previousTarget
      : deps.createSession({
          title: request.title,
          channelId: ctx.channelId,
          workspaceId,
          ...(effectiveModelId ? { modelId: effectiveModelId } : {}),
        })

    let handoffDocumentPath: string | undefined
    let prompt = ''
    try {
      const document = buildHandoffDocument({
        handoffId,
        sourceSessionId: ctx.sessionId,
        projectDirectory,
        createdAt: Date.now(),
        request,
      })
      handoffDocumentPath = deps.writeHandoffDocument({
        sessionId: target.id,
        handoffId,
        workspaceSlug: workspace.slug,
        content: document,
      })
      prompt = buildHandoffPrompt({
        handoffId,
        sourceSessionId: ctx.sessionId,
        targetSessionId: target.id,
        handoffDocumentPath,
        projectDirectory,
        request,
      })
    } catch (error) {
      // 文档写入失败也必须留下可追溯的失败会话，不能静默留下一个无交接记录的孤儿会话。
      const message = error instanceof Error ? error.message : '交接文档写入失败'
      const failedFields = {
        handoffFromSessionId: ctx.sessionId,
        handoffId,
        handoffStatus: 'failed' as const,
        handoffGoal: request.goal,
        ...(handoffDocumentPath ? { handoffDocumentPath } : {}),
      }
      deps.updateSessionMeta(target.id, {
        ...failedFields,
        permissionMode: resolveHandoffPermissionMode(sourceMeta.permissionMode),
      })
      deps.updateSessionMeta(ctx.sessionId, {
        handoffId,
        handoffStatus: 'failed',
        handoffTargetSessionId: target.id,
        handoffGoal: request.goal,
        ...(handoffDocumentPath ? { handoffDocumentPath } : {}),
      })
      const failedMeta = deps.getSessionMeta(target.id)
      deps.emitEvent(ctx.sessionId, {
        type: 'session_handoff',
        handoffId,
        sourceSessionId: ctx.sessionId,
        targetSessionId: target.id,
        title: target.title,
        status: 'failed',
        error: message,
        ...(failedMeta ? { session: toHandoffEventSession(failedMeta) } : {}),
      })
      return {
        handoffId,
        sourceSessionId: ctx.sessionId,
        sessionId: target.id,
        title: target.title,
        workspaceId,
        status: 'failed',
        started: false,
        reused: reusedExisting,
        retried: retrying,
        canRetry: true,
        error: message,
        ...(handoffDocumentPath ? { handoffDocumentPath } : {}),
        open: { sessionId: target.id, title: target.title },
        note: buildResultNote({ status: 'failed', started: false, reused: reusedExisting, retried: retrying, error: message }),
      }
    }

    const pendingStatus: AgentSessionHandoffStatus = request.start ? 'running' : 'created'
    deps.updateSessionMeta(target.id, {
      handoffFromSessionId: ctx.sessionId,
      handoffId,
      handoffStatus: pendingStatus,
      handoffGoal: request.goal,
      ...(handoffDocumentPath ? { handoffDocumentPath } : {}),
      ...(request.start ? { handoffStartAttempted: true } : {}),
      // 新会话权限不高于来源：plan 来源保持 plan，其余沿用来源模式。
      permissionMode: resolveHandoffPermissionMode(sourceMeta.permissionMode),
    })
    deps.updateSessionMeta(ctx.sessionId, {
      handoffId,
      handoffStatus: pendingStatus,
      handoffTargetSessionId: target.id,
      handoffGoal: request.goal,
      ...(handoffDocumentPath ? { handoffDocumentPath } : {}),
    })

    if (!request.start) {
      deps.emitEvent(ctx.sessionId, {
        type: 'session_handoff',
        handoffId,
        sourceSessionId: ctx.sessionId,
        targetSessionId: target.id,
        title: target.title,
        status: 'created',
        session: toHandoffEventSession(deps.getSessionMeta(target.id)),
      })
      return {
        handoffId,
        sourceSessionId: ctx.sessionId,
        sessionId: target.id,
        title: target.title,
        workspaceId,
        status: 'created',
        started: false,
        reused: reusedExisting,
        retried: retrying,
        canRetry: false,
        handoffDocumentPath,
        open: { sessionId: target.id, title: target.title },
        note: buildResultNote({ status: 'created', started: false, reused: reusedExisting, retried: retrying }),
      }
    }

    let startResult: SessionHandoffStartResult
    try {
      startResult = await deps.startSession({
        sessionId: target.id,
        userMessage: prompt,
        channelId: ctx.channelId,
        workspaceId,
        ...(effectiveModelId ? { modelId: effectiveModelId } : {}),
      })
    } catch (error) {
      startResult = {
        status: 'failed',
        error: error instanceof Error ? error.message : '未知启动错误',
      }
    }

    if (startResult.status === 'failed') {
      const error = startResult.error ?? '启动失败'
      deps.updateSessionMeta(target.id, { handoffStatus: 'failed' })
      deps.updateSessionMeta(ctx.sessionId, { handoffStatus: 'failed' })
      const failedMeta = deps.getSessionMeta(target.id)
      deps.emitEvent(ctx.sessionId, {
        type: 'session_handoff',
        handoffId,
        sourceSessionId: ctx.sessionId,
        targetSessionId: target.id,
        title: target.title,
        status: 'failed',
        error,
        ...(failedMeta ? { session: toHandoffEventSession(failedMeta) } : {}),
      })
      return {
        handoffId,
        sourceSessionId: ctx.sessionId,
        sessionId: target.id,
        title: target.title,
        workspaceId,
        status: 'failed',
        started: false,
        reused: reusedExisting,
        retried: retrying,
        canRetry: true,
        error,
        handoffDocumentPath,
        open: { sessionId: target.id, title: target.title },
        note: buildResultNote({ status: 'failed', started: false, reused: reusedExisting, retried: retrying, error }),
      }
    }

    if (startResult.status === 'timeout') {
      // 未确认启动时保持 created，来源仍被锁定到该目标；重复调用只复用，不再建会话。
      deps.updateSessionMeta(target.id, { handoffStatus: 'created' })
      deps.updateSessionMeta(ctx.sessionId, { handoffStatus: 'created' })
      const createdMeta = deps.getSessionMeta(target.id)
      deps.emitEvent(ctx.sessionId, {
        type: 'session_handoff',
        handoffId,
        sourceSessionId: ctx.sessionId,
        targetSessionId: target.id,
        title: target.title,
        status: 'created',
        ...(createdMeta ? { session: toHandoffEventSession(createdMeta) } : {}),
      })
      return {
        handoffId,
        sourceSessionId: ctx.sessionId,
        sessionId: target.id,
        title: target.title,
        workspaceId,
        status: 'created',
        started: false,
        reused: reusedExisting,
        retried: retrying,
        canRetry: false,
        handoffDocumentPath,
        open: { sessionId: target.id, title: target.title },
        note: '新会话已创建并写入交接文档，但等待窗口内未确认启动。请打开新会话确认状态，不要重复创建。',
      }
    }

    // 启动确认与运行终态之间可能发生竞态：若目标已在这些微任务间隙完成或失败，
    // 绝不能把最终状态重新覆盖回 running。
    const currentTarget = deps.getSessionMeta(target.id)
    const finalStatus: AgentSessionHandoffStatus = currentTarget?.handoffStatus === 'completed'
      ? 'completed'
      : currentTarget?.handoffStatus === 'failed'
        ? 'failed'
        : 'running'
    const finalError = finalStatus === 'failed' ? '交接任务在启动确认前失败' : undefined
    if (finalStatus !== 'running') {
      deps.updateSessionMeta(ctx.sessionId, { handoffStatus: finalStatus })
    }
    const finalMeta = deps.getSessionMeta(target.id)
    deps.emitEvent(ctx.sessionId, {
      type: 'session_handoff',
      handoffId,
      sourceSessionId: ctx.sessionId,
      targetSessionId: target.id,
      title: target.title,
      status: finalStatus,
      ...(finalError ? { error: finalError } : {}),
      ...(finalMeta ? { session: toHandoffEventSession(finalMeta) } : {}),
    })
    return {
      handoffId,
      sourceSessionId: ctx.sessionId,
      sessionId: target.id,
      title: target.title,
      workspaceId,
      status: finalStatus,
      started: finalStatus !== 'failed',
      reused: reusedExisting,
      retried: retrying,
      canRetry: finalStatus === 'failed',
      ...(finalError ? { error: finalError } : {}),
      handoffDocumentPath,
      open: { sessionId: target.id, title: target.title },
      note: finalStatus === 'running' && canStartExisting
        ? '已复用之前仅创建的独立主会话并启动交接任务。来源会话已停止继续修改该任务。'
        : buildResultNote({
            status: finalStatus,
            started: finalStatus !== 'failed',
            reused: reusedExisting,
            retried: retrying,
            ...(finalError ? { error: finalError } : {}),
          }),
    }
  }

  const run = (
    ctx: SessionHandoffToolContext,
    input: SessionHandoffInput,
    key: string,
    waitFor?: Promise<unknown>,
  ): Promise<SessionHandoffToolResult> => {
    const started = waitFor
      ? waitFor.then(() => perform(ctx, input), () => perform(ctx, input))
      : perform(ctx, input)
    let pending: Promise<SessionHandoffToolResult>
    pending = started.finally(() => {
      const current = inFlight.get(ctx.sessionId)
      if (current?.promise === pending) inFlight.delete(ctx.sessionId)
    })
    inFlight.set(ctx.sessionId, { key, promise: pending })
    return pending
  }

  return {
    handle(ctx, input, options) {
      const key = options?.requestKey ?? ''
      const existing = inFlight.get(ctx.sessionId)
      if (!existing) return run(ctx, input, key)
      // 同一任务键的重复调用直接复用；不同任务必须排队串行，不能静默返回第一次的结果。
      if (existing.key === key) return existing.promise
      return run(ctx, input, key, existing.promise)
    },
  }
}
