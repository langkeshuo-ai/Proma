/**
 * Agent headless runner 注册表
 *
 * 用于主进程内置工具在不直接 import agent-service.ts 的情况下启动/停止真实 Agent 会话，
 * 避免 AgentOrchestrator 与 agent-service 形成难以维护的循环依赖。
 */

import type {
  AgentExternalRunSource,
  AgentMessage,
  AgentSendInput,
  PromaEvent,
} from '@proma/shared'
import type { SessionHandoffStartInput, SessionHandoffStartResult } from './agent-session-handoff'

export interface HeadlessAgentRunCallbacks {
  onError: (error: string) => void
  onComplete: (messages?: AgentMessage[]) => void
  onTitleUpdated: (title: string) => void
  source?: AgentExternalRunSource
  /** 发起此次 headless 运行的可见会话，用于将事件路由回其 renderer。 */
  originSessionId?: string
}

export type HeadlessAgentRunner = (
  input: AgentSendInput,
  callbacks: HeadlessAgentRunCallbacks,
) => Promise<void>

export type AgentStopper = (sessionId: string) => void

let headlessRunner: HeadlessAgentRunner | null = null
let agentStopper: AgentStopper | null = null
let independentSessionStarter: IndependentSessionStarter | null = null
let sessionHandoffEventEmitter: SessionHandoffEventEmitter | null = null

/**
 * 在可见主窗口中启动一个独立主会话的首轮运行。
 * 与 headless 委派不同：这里由用户明确指令触发，新会话按普通桌面会话权限运行。
 */
export type IndependentSessionStarter = (
  input: SessionHandoffStartInput,
) => Promise<SessionHandoffStartResult>

/** 把交接状态事件送回来源会话 renderer；主进程只转发，不伪造交接完成。 */
export type SessionHandoffEventEmitter = (sessionId: string, event: PromaEvent) => void

export function setHeadlessAgentRunner(runner: HeadlessAgentRunner): void {
  headlessRunner = runner
}

export function setAgentStopper(stopper: AgentStopper): void {
  agentStopper = stopper
}

export function setIndependentSessionStarter(starter: IndependentSessionStarter): void {
  independentSessionStarter = starter
}

export function setSessionHandoffEventEmitter(emitter: SessionHandoffEventEmitter): void {
  sessionHandoffEventEmitter = emitter
}

export async function runRegisteredHeadlessAgent(
  input: AgentSendInput,
  callbacks: HeadlessAgentRunCallbacks,
): Promise<void> {
  if (!headlessRunner) {
    throw new Error('Agent headless runner 尚未初始化')
  }
  await headlessRunner(input, callbacks)
}

export function stopRegisteredAgent(sessionId: string): void {
  if (!agentStopper) {
    throw new Error('Agent stopper 尚未初始化')
  }
  agentStopper(sessionId)
}

export async function startRegisteredIndependentSession(
  input: SessionHandoffStartInput,
): Promise<SessionHandoffStartResult> {
  if (!independentSessionStarter) {
    return { status: 'failed', error: '独立会话启动器尚未初始化' }
  }
  return independentSessionStarter(input)
}

export function emitRegisteredSessionHandoff(sessionId: string, event: PromaEvent): void {
  sessionHandoffEventEmitter?.(sessionId, event)
}
