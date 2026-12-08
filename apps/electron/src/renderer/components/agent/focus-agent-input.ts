import { rememberStopGenerationTarget } from '@/lib/stop-generation-target'

/** 聚焦已打开的侧边 Agent，不调用主会话导航。 */
export function focusEmbeddedAgentInput(sessionId: string): void {
  rememberStopGenerationTarget({ kind: 'agent', sessionId })
  const selector = `[data-input-mode="agent"][data-session-id="${CSS.escape(sessionId)}"] .ProseMirror`
  const focus = (attemptsLeft: number): void => {
    const editor = document.querySelector<HTMLElement>(selector)
    if (editor) editor.focus()
    else if (attemptsLeft > 0) requestAnimationFrame(() => focus(attemptsLeft - 1))
  }
  requestAnimationFrame(() => focus(1))
}
