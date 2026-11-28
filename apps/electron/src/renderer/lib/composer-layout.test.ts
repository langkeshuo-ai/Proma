import { describe, expect, it } from 'bun:test'
import type { ReasoningCapability } from '@proma/shared'
import {
  clampComposerHeight,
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
