/**
 * 提示词助手服务。
 *
 * 提示词整理和分组使用真实的 Agent 子会话执行，但结果只通过 IPC 返回，
 * 不会把辅助请求混入当前 Chat 会话的消息历史。
 */

import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import type { AgentMessage, PromptAssistantInput, PromptAssistantResult } from '@proma/shared'
import {
  createManualDelegation,
} from './agent-collaboration-tools'
import { getAgentSessionMessages, getAgentSessionMeta, getAgentSessionSDKMessages } from './agent-session-manager'
import { getAgentWorkspace, readWorkspaceSkillContent } from './agent-workspace-manager'
import { getDefaultSkillsDir } from './config-paths'
import { getSystemPromptConfig, updateSystemPrompt } from './system-prompt-manager'
import type { SystemPrompt } from '@proma/shared'
import { validatePromptGroupAssignments } from './prompt-assistant-validation'

const MAX_CONTENT_LENGTH = 12_000
const MAX_CONTEXT_LENGTH = 16_000
const MAX_SKILL_LENGTH = 35_000
const MAX_WAIT_MS = 120_000
const POLL_INTERVAL_MS = 150

function clip(value: string | undefined, limit: number): string {
  const text = value?.trim() ?? ''
  return text.length > limit ? `${text.slice(0, limit)}\n...[内容已截断]` : text
}

function readSkillCreator(workspaceId?: string): string {
  const workspace = workspaceId ? getAgentWorkspace(workspaceId) : undefined
  if (workspace) {
    return clip(readWorkspaceSkillContent(workspace.slug, 'skill-creator'), MAX_SKILL_LENGTH)
  }
  const bundledPath = join(getDefaultSkillsDir(), 'skill-creator', 'SKILL.md')
  return clip(readFileSync(bundledPath, 'utf-8'), MAX_SKILL_LENGTH)
}

function extractAssistantText(childSessionId: string): string {
  const messages = getAgentSessionMessages(childSessionId)
  const legacy = [...messages]
    .reverse()
    .find((message: AgentMessage) => message.role === 'assistant' && message.content.trim())
  if (legacy) return legacy.content.trim()

  const parts: string[] = []
  for (const message of getAgentSessionSDKMessages(childSessionId)) {
    const record = message as Record<string, unknown>
    if (record.type !== 'assistant' || !record.message || typeof record.message !== 'object') continue
    const content = (record.message as Record<string, unknown>).content
    if (!Array.isArray(content)) continue
    for (const block of content) {
      if (!block || typeof block !== 'object') continue
      const blockRecord = block as Record<string, unknown>
      if (blockRecord.type === 'text' && typeof blockRecord.text === 'string') parts.push(blockRecord.text)
    }
  }
  return parts.join('\n\n').trim()
}

function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)?.[1]
  const candidate = (fenced ?? text).trim()
  try {
    return JSON.parse(candidate) as unknown
  } catch {
    const start = Math.min(...[candidate.indexOf('{'), candidate.indexOf('[')].filter((index) => index >= 0))
    if (!Number.isFinite(start)) return undefined
    const end = Math.max(candidate.lastIndexOf('}'), candidate.lastIndexOf(']'))
    if (end <= start) return undefined
    try {
      return JSON.parse(candidate.slice(start, end + 1)) as unknown
    } catch {
      return undefined
    }
  }
}

async function waitForChild(childSessionId: string): Promise<void> {
  const deadline = Date.now() + MAX_WAIT_MS
  while (Date.now() < deadline) {
    const meta = getAgentSessionMeta(childSessionId)
    if (meta?.delegationStatus && meta.delegationStatus !== 'running') {
      if (meta.delegationStatus === 'failed') throw new Error('提示词子代理执行失败')
      return
    }
    await new Promise<void>((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
  throw new Error('提示词子代理执行超时，请打开“子代理”查看详情')
}

function buildTask(input: PromptAssistantInput, skill: string, prompts: SystemPrompt[]): string {
  const context = clip(input.conversationContext, MAX_CONTEXT_LENGTH) || '（没有提供会话上下文）'
  const content = clip(input.content, MAX_CONTENT_LENGTH) || '（没有提供当前输入）'
  const assetText = prompts
    .filter((prompt) => !prompt.isBuiltin)
    .map((prompt) => `- id=${prompt.id}\n  name=${prompt.name}\n  group=${prompt.group ?? '未分组'}\n  content=${clip(prompt.content, 2_000)}`)
    .join('\n') || '（没有可整理的自定义提示词资产）'

  if (input.mode === 'organize') {
    return [
      '你是 Proma 的提示词整理子代理。请依据 skill-creator 的方法，把用户当前输入改写成清晰、可执行、保留原意的提示词。',
      '只返回 JSON，不要 Markdown，不要解释。格式必须是：{"content":"整理后的提示词"}。',
      '如果原输入为空，返回空 content。不要编造用户没有给出的目标、约束或事实。',
      `当前输入：\n${content}`,
      `当前会话的受限上下文：\n${context}`,
      `skill-creator/SKILL.md：\n${skill}`,
    ].join('\n\n')
  }

  return [
    '你是 Proma 的提示词资产分组子代理。请根据提示词的用途、目标和内容为每项选择简短稳定的中文分组。',
    '只返回 JSON 数组，不要 Markdown，不要解释。每项格式必须是：{"promptId":"原始 id","group":"分组名"}。',
    '必须覆盖每个自定义提示词一次，不能修改 promptId，分组名不超过 20 个汉字。',
    `提示词资产：\n${assetText}`,
    `当前会话的受限上下文：\n${context}`,
    `skill-creator/SKILL.md：\n${skill}`,
  ].join('\n\n')
}

export async function assistPrompt(input: PromptAssistantInput): Promise<PromptAssistantResult> {
  if (!input || !input.parentSessionId?.trim()) throw new Error('提示词助手缺少父会话 ID')
  if (input.mode !== 'organize' && input.mode !== 'group') throw new Error('提示词助手模式无效')
  if (input.mode === 'organize' && !input.content?.trim()) throw new Error('整理提示词需要先输入内容')

  const prompts = getSystemPromptConfig().prompts
  const skill = readSkillCreator(input.workspaceId)
  const task = buildTask(input, skill, prompts)
  const created = createManualDelegation({
    parentSessionId: input.parentSessionId,
    title: input.mode === 'organize' ? '整理提示词' : '智能分组提示词',
    role: 'custom',
    task,
    permissionMode: 'plan',
  })

  await waitForChild(created.childSessionId)
  const output = extractAssistantText(created.childSessionId)
  if (!output) throw new Error('提示词子代理没有返回结果')

  if (input.mode === 'organize') {
    const parsed = extractJson(output)
    const content = parsed && typeof parsed === 'object' && typeof (parsed as { content?: unknown }).content === 'string'
      ? (parsed as { content: string }).content.trim()
      : ''
    if (!content) throw new Error('提示词整理结果格式无效')
    return { content, childSessionId: created.childSessionId }
  }

  const parsed = extractJson(output)
  const validIds = new Set(prompts.filter((prompt) => !prompt.isBuiltin).map((prompt) => prompt.id))
  const assignments = validatePromptGroupAssignments(parsed, validIds)
  if (!assignments) throw new Error('提示词分组结果未完整覆盖资产或包含非法分组，未写入任何变更')
  for (const assignment of assignments) updateSystemPrompt(assignment.promptId, { group: assignment.group })
  return {
    groups: assignments,
    childSessionId: created.childSessionId,
  }
}
