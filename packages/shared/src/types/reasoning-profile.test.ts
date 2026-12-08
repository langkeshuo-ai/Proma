import { describe, expect, it } from 'bun:test'
import { resolveReasoningProfile } from './reasoning-profile'
import type { ReasoningTransport } from './reasoning-profile'

const ANTHROPIC: ReasoningTransport = 'anthropic-messages'

function profileId(modelId: string | undefined, transport: ReasoningTransport = ANTHROPIC): string | undefined {
  return resolveReasoningProfile({ modelId, transport })?.id
}

describe('思考档位 profile 匹配', () => {
  it('裸模型 ID 命中已验证的家族 profile', () => {
    expect(profileId('deepseek-v4-flash')).toBe('deepseek-v4-flash')
    expect(profileId('deepseek-v4-pro')).toBe('deepseek-v4-pro')
    expect(profileId('kimi-k3')).toBe('kimi-k3')
    expect(profileId('glm-5.3-flash')).toBe('glm-5.3')
  })

  it('带 vendor 前缀的模型 ID 先剥离前缀再匹配', () => {
    expect(profileId('hiyo-ds/deepseek-v4.1-flash-1017')).toBe('deepseek-v4-flash')
    expect(profileId('hiyo-glm/glm-5.3-flash')).toBe('glm-5.3')
    expect(profileId('autoclaw-cn/zai_glm-5.3-flash')).toBe('glm-5.3')
    expect(profileId('0/deepseek/deepseek-v4.1-flash-1017-free')).toBe('deepseek-v4-flash')
  })

  it('同一家族的版本写法（v4.1 / v4-1 / 4.1）都命中', () => {
    expect(profileId('deepseek-v4.1-flash-1017')).toBe('deepseek-v4-flash')
    expect(profileId('deepseek-v4-1-flash-1017')).toBe('deepseek-v4-flash')
    expect(profileId('deepseek-4.1-flash-1017')).toBe('deepseek-v4-flash')
    expect(profileId('deepseek-v4.1-pro-highspeed')).toBe('deepseek-v4-pro')
  })

  it('GPT-6 小版本写法归一到官方家族 ID', () => {
    expect(profileId('gpt-6.1-sol', 'openai-completions')).toBe('openai-reasoning-sol-luna')
    expect(profileId('qq/gpt-6.1-sol', 'openai-completions')).toBe('openai-reasoning-sol-luna')
  })

  it('transport 没有已验证编码时不给档位', () => {
    // GPT-6 家族只有 [OI] 协议编码，走 anthropic-messages 的中转渠道不暴露档位。
    expect(profileId('qq/gpt-6.1-sol')).toBeUndefined()
    expect(profileId('gpt-6.1-sol', 'openai-responses')).toBe('openai-reasoning-sol-luna')
  })

  it('无法识别的模型与空 ID 返回 undefined', () => {
    expect(profileId('qoder-cn/hmodel')).toBeUndefined()
    expect(profileId('11/jev-1.13-free')).toBeUndefined()
    expect(profileId(undefined)).toBeUndefined()
    expect(profileId('   ')).toBeUndefined()
  })
})
