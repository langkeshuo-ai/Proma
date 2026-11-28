import type { ReasoningCapability, AgentThinkingLevel } from '@proma/shared'

export const DEFAULT_COMPOSER_HEIGHT = 80
export const DEFAULT_COMPOSER_MAX_HEIGHT = 200
export const EXPANDED_COMPOSER_MAX_HEIGHT = 500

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
