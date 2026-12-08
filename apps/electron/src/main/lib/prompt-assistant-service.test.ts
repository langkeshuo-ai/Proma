import { describe, expect, test } from 'bun:test'
import {
  normalizePromptGroup,
  validatePromptGroupAssignments,
} from './prompt-assistant-validation'

describe('提示词智能分组结果校验', () => {
  const validIds = new Set(['prompt-a', 'prompt-b'])

  test('given 子代理覆盖全部资产 when 校验 then 返回可持久化分组', () => {
    const result = validatePromptGroupAssignments([
      { promptId: 'prompt-a', group: '代码开发' },
      { promptId: 'prompt-b', group: '内容写作' },
    ], validIds)

    expect(result).toEqual([
      { promptId: 'prompt-a', group: '代码开发' },
      { promptId: 'prompt-b', group: '内容写作' },
    ])
  })

  test('given 缺少资产、未知 ID 或重复 ID when 校验 then 拒绝整批结果', () => {
    expect(validatePromptGroupAssignments([{ promptId: 'prompt-a', group: '代码开发' }], validIds)).toBeNull()
    expect(validatePromptGroupAssignments([
      { promptId: 'prompt-a', group: '代码开发' },
      { promptId: 'prompt-b', group: '内容写作' },
      { promptId: 'prompt-c', group: '其他' },
    ], validIds)).toBeNull()
    expect(validatePromptGroupAssignments([
      { promptId: 'prompt-a', group: '代码开发' },
      { promptId: 'prompt-a', group: '其他' },
    ], validIds)).toBeNull()
  })

  test('given 空白或超长分组 when 归一化 then 拒绝非法分组', () => {
    expect(normalizePromptGroup('  代码   开发  ')).toBe('代码 开发')
    expect(normalizePromptGroup('')).toBeNull()
    expect(normalizePromptGroup('a'.repeat(21))).toBeNull()
  })
})
