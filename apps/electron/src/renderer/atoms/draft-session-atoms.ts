/**
 * Draft Session Atoms
 *
 * 追踪"草稿"会话 ID。草稿会话是真实的会话（拥有有效 ID），
 * 但尚未发送任何消息，因此不在侧边栏中显示。
 * 当用户发送第一条消息后，会话从 draft 集合中移除，出现在侧边栏。
 */

import { atom } from 'jotai'

/** 草稿会话 ID 集合（Chat + Agent 共用） */
export const draftSessionIdsAtom = atom<Set<string>>(new Set<string>())

/**
 * “新建任务”尚未发送时的纯渲染草稿。
 *
 * 这里故意不保存 sessionId 对应的后端会话；id 只是当前渲染树的临时宿主，
 * 首条任务发送时才会换成真正的 Agent session。
 */
export interface NewAgentTaskDraft {
  id: string
  workspaceId?: string
}

export const newAgentTaskDraftAtom = atom<NewAgentTaskDraft | null>(null)

export function createNewAgentTaskDraftId(): string {
  return `new-agent-task:${Date.now()}:${Math.random().toString(36).slice(2)}`
}

export function isNewAgentTaskDraftId(sessionId: string): boolean {
  return sessionId.startsWith('new-agent-task:')
}
