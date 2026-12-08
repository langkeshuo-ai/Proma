/**
 * 渠道预设模型常量与一次性候选更新。
 *
 * 这里是纯数据与纯函数，由 channel-manager 的渠道读取、迁移和连接测试复用。
 * 单独成文件，避免预设模型内容与渠道 CRUD 逻辑混在一起。
 */

import type { ChannelModel, ProviderType } from '@proma/shared'

export const DEEPSEEK_PRESET_MODELS: ChannelModel[] = [
  { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', enabled: true },
  { id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash', enabled: true },
  { id: 'deepseek-flash', name: 'DeepSeek Flash', enabled: true },
  { id: 'deepseek-v4-flash-vision-exp', name: 'DeepSeek V4 Flash Vision Exp', enabled: true },
]
export const KIMI_PRESET_MODELS: ChannelModel[] = [
  { id: 'kimi-k3', name: 'Kimi K3', enabled: true },
  { id: 'kimi-k2.6', name: 'Kimi K2.6', enabled: true },
]
export const XIAOMI_PRESET_MODELS: ChannelModel[] = [
  { id: 'mimo-v2.6-pro', name: 'MiMo V2.6 Pro', enabled: true },
  { id: 'mimo-v2.6-flash', name: 'MiMo V2.6 Flash', enabled: true },
  // 官方限流为定制服务，默认不勾选，用户按需启用。
  { id: 'mimo-v2.6-pro-ultraspeed', name: 'MiMo V2.6 Pro UltraSpeed', enabled: false },
]
export const QWEN_TOKEN_PLAN_PRESET_MODELS: ChannelModel[] = [
  { id: 'qwen3.8-max-preview', name: 'Qwen3.8 Max Preview', enabled: true },
  { id: 'qwen3.7-max', name: 'Qwen3.7 Max', enabled: true },
  { id: 'qwen3.7-flash', name: 'Qwen3.7 Flash', enabled: true },
  { id: 'qwen3.6-flash', name: 'Qwen3.6 Flash', enabled: true },
]
/**
 * 一次性模型候选更新。每个更新使用独立 ID，避免新增模型时重新加入用户已删除的旧候选。
 * 更新独立于 config schema version，商业版等更高版本配置也能安全收到 OSS 新模型。
 */
export const PRESET_MODEL_CANDIDATE_UPDATES: readonly {
  id: string
  candidates?: Partial<Record<ProviderType, readonly ChannelModel[]>>
  nameCorrections?: Partial<Record<ProviderType, readonly {
    id: string
    from: string
    to: string
  }[]>>
}[] = [
  {
    id: 'deepseek-flash-v1',
    candidates: {
      deepseek: [
        { id: 'deepseek-flash', name: 'DeepSeek Flash', enabled: false },
      ],
    },
  },
  {
    id: 'model-candidates-v3',
    candidates: {
      deepseek: [
        { id: 'deepseek-v4-flash-vision-exp', name: 'DeepSeek V4 Flash Vision Exp', enabled: false },
      ],
      zhipu: [
        { id: 'glm-5.3', name: 'GLM-5.3', enabled: false },
        { id: 'glm-5.3-flash', name: 'GLM-5.3-Flash', enabled: false },
      ],
      'zhipu-coding': [
        { id: 'glm-5.3', name: 'GLM-5.3', enabled: false },
        { id: 'glm-5.3-flash', name: 'GLM-5.3-Flash', enabled: false },
      ],
      'zhipu-coding-team': [
        { id: 'glm-5.3', name: 'GLM-5.3', enabled: false },
        { id: 'glm-5.3-flash', name: 'GLM-5.3-Flash', enabled: false },
      ],
    },
  },
  {
    // 已应用 model-candidates-v3 的存量渠道也必须收到 FlashX。
    id: 'model-candidates-v4',
    candidates: {
      zhipu: [
        { id: 'glm-5.3-flashx', name: 'GLM-5.3-FlashX', enabled: false },
      ],
      'zhipu-coding': [
        { id: 'glm-5.3-flashx', name: 'GLM-5.3-FlashX', enabled: false },
      ],
      'zhipu-coding-team': [
        { id: 'glm-5.3-flashx', name: 'GLM-5.3-FlashX', enabled: false },
      ],
    },
  },
  {
    id: 'openai-codex-gpt-6-astra-v1',
    candidates: {
      // Codex 登录/拉取会启用全部精选模型；存量渠道迁移保持同一语义。
      'openai-codex': [
        { id: 'gpt-6-astra', name: 'GPT-6 Astra', enabled: true },
      ],
    },
  },
  {
    id: 'openai-codex-gpt-6-astra-display-name-v1',
    nameCorrections: {
      // 只修正曾发布过的错误默认名，保留用户自定义名称和 enabled 状态。
      'openai-codex': [
        { id: 'gpt-6-astra', from: 'GPT-6-Astra', to: 'GPT-6 Astra' },
      ],
    },
  },
  {
    id: 'openai-codex-gpt-6-sol-luna-v1',
    candidates: {
      'openai-codex': [
        { id: 'gpt-6-sol', name: 'GPT-6 Sol', enabled: true },
        { id: 'gpt-6-luna', name: 'GPT-6 Luna', enabled: true },
      ],
    },
  },
  {
    // 小米 MiMo-V2.6 系列（2026-09-22 发布，1M 上下文）；v2.5 系列于 2026-10-21 下线，
    // 仅以候选形式补充新模型，不改动存量渠道已启用的旧模型。
    id: 'xiaomi-mimo-v2-6-v1',
    candidates: {
      xiaomi: [
        { id: 'mimo-v2.6-pro', name: 'MiMo V2.6 Pro', enabled: true },
        { id: 'mimo-v2.6-flash', name: 'MiMo V2.6 Flash', enabled: true },
        { id: 'mimo-v2.6-pro-ultraspeed', name: 'MiMo V2.6 Pro UltraSpeed', enabled: false },
      ],
      'xiaomi-token-plan': [
        { id: 'mimo-v2.6-pro', name: 'MiMo V2.6 Pro', enabled: true },
        { id: 'mimo-v2.6-flash', name: 'MiMo V2.6 Flash', enabled: true },
        { id: 'mimo-v2.6-pro-ultraspeed', name: 'MiMo V2.6 Pro UltraSpeed', enabled: false },
      ],
    },
  },
]

export function resolveFirstTestModelId(models?: ChannelModel[]): string | undefined {
  return models?.find((model) => model.enabled)?.id ?? models?.[0]?.id
}

export function resolveDeepSeekTestModelId(modelId?: string, models?: ChannelModel[]): string {
  const explicitModelId = modelId?.trim()
  if (explicitModelId) return explicitModelId
  return resolveFirstTestModelId(models) ?? DEEPSEEK_PRESET_MODELS[0]!.id
}

export function resolveKimiTestModelId(modelId?: string, models?: ChannelModel[]): string {
  const explicitModelId = modelId?.trim()
  if (explicitModelId) return explicitModelId
  return resolveFirstTestModelId(models) ?? KIMI_PRESET_MODELS[0]!.id
}

export function resolveXiaomiTestModelId(modelId?: string, models?: ChannelModel[]): string {
  const explicitModelId = modelId?.trim()
  if (explicitModelId) return explicitModelId
  return resolveFirstTestModelId(models) ?? XIAOMI_PRESET_MODELS[0]!.id
}

export function resolveQwenTokenPlanTestModelId(modelId?: string, models?: ChannelModel[]): string {
  const explicitModelId = modelId?.trim()
  if (explicitModelId) return explicitModelId
  return resolveFirstTestModelId(models) ?? QWEN_TOKEN_PLAN_PRESET_MODELS[0]!.id
}
