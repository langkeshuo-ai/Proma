import { describe, expect, test } from 'bun:test'
import {
  DEEPSEEK_PRESET_MODELS,
  KIMI_PRESET_MODELS,
  PRESET_MODEL_CANDIDATE_UPDATES,
  QWEN_TOKEN_PLAN_PRESET_MODELS,
  XIAOMI_PRESET_MODELS,
  resolveDeepSeekTestModelId,
  resolveFirstTestModelId,
  resolveKimiTestModelId,
  resolveQwenTokenPlanTestModelId,
  resolveXiaomiTestModelId,
} from './channel-presets'

describe('渠道预设模型常量', () => {
  test('预设模型列表非空且模型 ID 唯一', () => {
    for (const models of [
      DEEPSEEK_PRESET_MODELS,
      KIMI_PRESET_MODELS,
      XIAOMI_PRESET_MODELS,
      QWEN_TOKEN_PLAN_PRESET_MODELS,
    ]) {
      expect(models.length).toBeGreaterThan(0)
      expect(new Set(models.map((model) => model.id)).size).toBe(models.length)
    }
  })

  test('一次性候选更新 ID 唯一，避免重复应用', () => {
    const ids = PRESET_MODEL_CANDIDATE_UPDATES.map((update) => update.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('连接测试默认模型解析', () => {
  test('未显式指定时回退到第一个预设模型', () => {
    expect(resolveDeepSeekTestModelId()).toBe(DEEPSEEK_PRESET_MODELS[0]!.id)
    expect(resolveKimiTestModelId()).toBe(KIMI_PRESET_MODELS[0]!.id)
    expect(resolveXiaomiTestModelId()).toBe(XIAOMI_PRESET_MODELS[0]!.id)
    expect(resolveQwenTokenPlanTestModelId()).toBe(QWEN_TOKEN_PLAN_PRESET_MODELS[0]!.id)
  })

  test('显式模型 ID 优先并去除空白', () => {
    expect(resolveDeepSeekTestModelId('  custom-model  ')).toBe('custom-model')
    expect(resolveKimiTestModelId(' kimi-k3 ')).toBe('kimi-k3')
  })

  test('渠道已有模型时优先使用第一个启用项', () => {
    const models = [
      { id: 'disabled-first', name: 'Disabled', enabled: false },
      { id: 'enabled-second', name: 'Enabled', enabled: true },
    ]
    expect(resolveFirstTestModelId(models)).toBe('enabled-second')
    expect(resolveXiaomiTestModelId(undefined, models)).toBe('enabled-second')
  })

  test('渠道模型全部禁用时回退到第一个模型', () => {
    const models = [{ id: 'only-disabled', name: 'Only', enabled: false }]
    expect(resolveFirstTestModelId(models)).toBe('only-disabled')
    expect(resolveFirstTestModelId([])).toBeUndefined()
  })
})
