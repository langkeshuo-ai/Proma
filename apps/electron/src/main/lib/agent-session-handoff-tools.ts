/**
 * SessionHandoff Pi 工具桥接
 *
 * 明确区分「独立 Agent 主会话」与「collaboration 协作子代理」：
 * - 本工具创建普通会话，不写委派父子字段；
 * - 仅用户主会话可用，自动化/子代理/外部桥接被拒绝；
 * - 新会话在自己的权限模式下运行，不继承来源会话授权。
 */

import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { PromaPermissionMode } from '@proma/shared'
import {
  createAgentSession,
  getAgentSessionMeta,
  updateAgentSessionMeta,
} from './agent-session-manager'
import { getAgentWorkspace, getProjectFilesPath } from './agent-workspace-manager'
import { getAgentSessionWorkspacePath } from './config-paths'
import { assertEnabledModelForChannel } from './agent-model-selection'
import { writeTextFileAtomic } from './safe-file'
import {
  createSessionHandoffService,
  type SessionHandoffDeps,
  type SessionHandoffInput,
  type SessionHandoffToolContext,
} from './agent-session-handoff'
import {
  emitRegisteredSessionHandoff,
  startRegisteredIndependentSession,
} from './agent-headless-runner-registry'
import { serializePiToolResultPayload } from './adapters/pi-tool-result-json'

export interface SessionHandoffToolsContext {
  sessionId: string
  channelId: string
  modelId?: string
  workspaceId?: string
  permissionMode?: PromaPermissionMode
  triggeredBy?: 'user' | 'automation' | 'delegation' | 'external'
}

function buildDeps(): SessionHandoffDeps {
  return {
    createId: () => randomUUID(),
    getSessionMeta: (id) => getAgentSessionMeta(id),
    createSession: ({ title, channelId, workspaceId, modelId }) =>
      createAgentSession(title, channelId, workspaceId, modelId),
    updateSessionMeta: (id, updates) => {
      updateAgentSessionMeta(id, updates)
    },
    getWorkspaceInfo: (workspaceId) => {
      const workspace = getAgentWorkspace(workspaceId)
      if (!workspace) return undefined
      return {
        slug: workspace.slug,
        projectDirectory: workspace.projectRootPath ?? getProjectFilesPath(workspace.slug),
      }
    },
    writeHandoffDocument: ({ sessionId, handoffId, workspaceSlug, content }) => {
      const sessionDir = getAgentSessionWorkspacePath(workspaceSlug, sessionId)
      const documentPath = join(sessionDir, `handoff-${handoffId}.md`)
      writeTextFileAtomic(documentPath, content)
      return documentPath
    },
    startSession: (input) => startRegisteredIndependentSession(input),
    emitEvent: (sourceSessionId, event) => emitRegisteredSessionHandoff(sourceSessionId, event),
  }
}

const service = createSessionHandoffService(buildDeps())

function toToolContext(ctx: SessionHandoffToolsContext): SessionHandoffToolContext {
  return {
    sessionId: ctx.sessionId,
    channelId: ctx.channelId,
    ...(ctx.modelId ? { modelId: ctx.modelId } : {}),
    ...(ctx.workspaceId ? { workspaceId: ctx.workspaceId } : {}),
    ...(ctx.triggeredBy ? { triggeredBy: ctx.triggeredBy } : {}),
  }
}

function assertInput(input: unknown): SessionHandoffInput {
  if (!input || typeof input !== 'object') {
    throw new Error('SessionHandoff 参数必须是对象')
  }
  const record = input as Record<string, unknown>
  if (typeof record.goal !== 'string') {
    throw new Error('SessionHandoff 缺少任务目标（goal）')
  }
  const stringArray = (field: string): string[] | undefined => {
    const value = record[field]
    if (value === undefined) return undefined
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
      throw new Error(`SessionHandoff 的 ${field} 必须是字符串数组`)
    }
    return value as string[]
  }
  const completed = stringArray('completed')
  const remaining = stringArray('remaining')
  const verification = stringArray('verification')
  const constraints = stringArray('constraints')
  return {
    goal: record.goal,
    ...(typeof record.title === 'string' ? { title: record.title } : {}),
    ...(typeof record.handoffDocumentPath === 'string' ? { handoffDocumentPath: record.handoffDocumentPath } : {}),
    ...(typeof record.handoffDocument === 'string' ? { handoffDocument: record.handoffDocument } : {}),
    ...(typeof record.modelId === 'string' ? { modelId: record.modelId } : {}),
    ...(typeof record.start === 'boolean' ? { start: record.start } : {}),
    ...(completed ? { completed } : {}),
    ...(remaining ? { remaining } : {}),
    ...(verification ? { verification } : {}),
    ...(constraints ? { constraints } : {}),
  }
}

type PiSdk = typeof import('@earendil-works/pi-coding-agent')

export function buildPiSessionHandoffTools(sdk: PiSdk, ctx: SessionHandoffToolsContext): unknown[] {
  const { Type } = require('typebox') as typeof import('typebox')

  return [
    sdk.defineTool({
      name: 'SessionHandoff',
      label: '交接到独立新会话',
      description: [
        '当用户明确说“开新会话继续做/新建会话接着做”时使用：创建一个独立 Agent 主会话并交接任务。',
        '这不是 collaboration 协作子代理：新会话出现在正常会话列表，没有父子委派关系。',
        '必须提供任务目标 goal；建议同时提供项目目录对应的 workspace 交接信息、已完成 completed、剩余 remaining、验证记录 verification。不要复制全部历史，只交结构化的当前状态。',
        '工具会写入交接文档并默认在新会话中启动任务。若已有运行中的交接目标会复用，不会重复创建。',
        '仅用户主会话可调用；自动化、协作子代理和外部桥接会被拒绝。',
      ].join('\n'),
      parameters: Type.Object({
        goal: Type.String({ description: '交接任务目标（必填）' }),
        title: Type.Optional(Type.String({ description: '新会话标题' })),
        handoffDocumentPath: Type.Optional(Type.String({ description: '已有交接文档路径，供新会话读取' })),
        handoffDocument: Type.Optional(Type.String({ description: '内联交接文档正文' })),
        completed: Type.Optional(Type.Array(Type.String(), { description: '已完成项' })),
        remaining: Type.Optional(Type.Array(Type.String(), { description: '剩余工作' })),
        verification: Type.Optional(Type.Array(Type.String(), { description: '验证记录' })),
        constraints: Type.Optional(Type.Array(Type.String(), { description: '任务约束' })),
        start: Type.Optional(Type.Boolean({ description: '是否立即在新会话中启动交接任务，默认 true' })),
        modelId: Type.Optional(Type.String({ description: '可选目标模型 ID；不传继承来源会话' })),
      }),
      async execute(toolCallId: string, params: unknown) {
        const input = assertInput(params)
        if (input.modelId) {
          assertEnabledModelForChannel({
            channelId: ctx.channelId,
            modelId: input.modelId,
            purpose: '创建独立会话',
          })
        }
        // 同一次工具调用重复投递只复用结果；不同 toolCallId 的交接在同一来源内串行执行。
        const result = await service.handle(toToolContext(ctx), input, { requestKey: toolCallId })
        const serialized = serializePiToolResultPayload(result)
        return {
          content: [{ type: 'text' as const, text: serialized.text }],
          details: serialized.details,
        }
      },
    }),
  ]
}
