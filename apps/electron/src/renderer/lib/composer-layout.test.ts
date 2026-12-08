import { describe, expect, it } from 'bun:test'
import type { ReasoningCapability } from '@proma/shared'
import {
  clampComposerHeight,
  COMPOSER_EDITOR_MIN_HEIGHT,
  DEFAULT_COMPOSER_HEIGHT,
  getCenteredMinimapOffset,
  getSelectableThinkingLevels,
  normalizeSelectableThinkingLevel,
} from './composer-layout'

describe('输入框与消息导航布局', () => {
  it('将输入框限制在默认高度和最大高度之间', () => {
    expect(clampComposerHeight(12)).toBe(80)
    expect(clampComposerHeight(121)).toBe(121)
    expect(clampComposerHeight(999)).toBe(200)
  })

  it('编辑器最小高度与默认高度一致，空态不裁剪也不跳变', () => {
    // 空输入时编辑器内容高度就是最小高度，夹取后仍是默认高度 → 不会裁剪、不会首字跳变。
    expect(COMPOSER_EDITOR_MIN_HEIGHT).toBe(DEFAULT_COMPOSER_HEIGHT)
    expect(clampComposerHeight(COMPOSER_EDITOR_MIN_HEIGHT)).toBe(DEFAULT_COMPOSER_HEIGHT)
    // 内容真正超出一行后才增长，且仍受最大值限制。
    expect(clampComposerHeight(COMPOSER_EDITOR_MIN_HEIGHT + 40)).toBe(COMPOSER_EDITOR_MIN_HEIGHT + 40)
  })

  it('只根据不含输入框的消息可视区计算导航条中心', () => {
    expect(getCenteredMinimapOffset(600, 160)).toBe(220)
    expect(getCenteredMinimapOffset(80, 160)).toBe(0)
  })

  it('只暴露模型 capability 支持的思考档位，并归一化旧值', () => {
    const capability: ReasoningCapability = {
      source: 'profile',
      levels: ['off', 'low', 'high'],
      defaultLevel: 'high',
    }
    expect(getSelectableThinkingLevels(capability)).toEqual(['off', 'low', 'high'])
    expect(normalizeSelectableThinkingLevel(capability, 'medium')).toBe('high')
    expect(normalizeSelectableThinkingLevel(capability, 'low')).toBe('low')
    expect(getSelectableThinkingLevels(undefined)).toEqual([])
  })
})
