import type { ReasoningCapability, AgentThinkingLevel } from '@proma/shared'

export const DEFAULT_COMPOSER_HEIGHT = 80
export const DEFAULT_COMPOSER_MAX_HEIGHT = 200
export const EXPANDED_COMPOSER_MAX_HEIGHT = 500
/**
 * 编辑器（ProseMirror）最小高度：必须与默认高度一致。
 * 历史上这里是 101px 而容器默认 80px，导致空态被裁剪 21px、输入首字时高度跳变，
 * 并在空输入时就出现内部滚动条。
 */
export const COMPOSER_EDITOR_MIN_HEIGHT = DEFAULT_COMPOSER_HEIGHT

export function clampComposerHeight(
  contentHeight: number,
  minHeight = DEFAULT_COMPOSER_HEIGHT,
  maxHeight = DEFAULT_COMPOSER_MAX_HEIGHT,
): number {
  if (!Number.isFinite(contentHeight)) return minHeight
  return Math.min(maxHeight, Math.max(minHeight, Math.ceil(contentHeight)))
}

export function getCenteredMinimapOffset(
  viewportHeight: number,
  minimapHeight: number,
): number {
  const safeViewportHeight = Math.max(0, viewportHeight)
  const safeMinimapHeight = Math.max(0, minimapHeight)
  return Math.max(0, (safeViewportHeight - safeMinimapHeight) / 2)
}

export function getSelectableThinkingLevels(
  capability: ReasoningCapability | undefined,
): readonly AgentThinkingLevel[] {
  return capability?.levels ?? []
}

export function normalizeSelectableThinkingLevel(
  capability: ReasoningCapability | undefined,
  level: AgentThinkingLevel | undefined,
): AgentThinkingLevel | undefined {
  if (!capability) return undefined
  if (level && capability.levels.includes(level)) return level
  return capability.defaultLevel
}
