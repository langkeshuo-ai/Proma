import { describe, expect, it } from 'bun:test'
import type { ReasoningCapability } from '@proma/shared'
import { getSelectableThinkingLevels, normalizeSelectableThinkingLevel } from '@/lib/composer-layout'

describe('模型选择器中的思考档位', () => {
  it('模型切换后将不支持的旧档位归一到模型默认档位', () => {
    const capability: ReasoningCapability = {
      source: 'pi-catalog',
      levels: ['off', 'medium', 'high'],
      defaultLevel: 'medium',
    }
    expect(getSelectableThinkingLevels(capability)).not.toContain('low')
    expect(normalizeSelectableThinkingLevel(capability, 'low')).toBe('medium')
  })
})
