import * as React from 'react'
import { useAtom } from 'jotai'
import { appModeAtom } from '../atoms/app-mode'
import type { AppMode } from '../atoms/app-mode'

export interface ConversationModeScope {
  mode: AppMode
  onModeChange?: (mode: AppMode) => void
}

const ConversationModeContext = React.createContext<ConversationModeScope | null>(null)
export const ConversationModeProvider = ConversationModeContext.Provider

/** 嵌入视图不得回退到全局模式；侧边聊天可继承容器提供的局部切换。 */
export function EmbeddedConversationMode({ mode, children }: { mode: AppMode; children: React.ReactNode }): React.ReactElement {
  const scope = React.useContext(ConversationModeContext)
  return <ConversationModeProvider value={scope ?? { mode }}>{children}</ConversationModeProvider>
}

export function useConversationMode() {
  const scope = React.useContext(ConversationModeContext)
  const [globalMode] = useAtom(appModeAtom)
  const changeMode = React.useCallback((mode: AppMode): void => {
    scope?.onModeChange?.(mode)
  }, [scope])
  return {
    mode: scope?.mode ?? globalMode,
    embedded: Boolean(scope),
    canSwitch: Boolean(scope?.onModeChange),
    changeMode,
  }
}
