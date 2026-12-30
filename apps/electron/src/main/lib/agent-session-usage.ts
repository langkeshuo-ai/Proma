/**
 * 读取一个 Agent session 当前的上下文占用率。
 *
 * 用途：automation 调度器在 daily 模式下决定是否要切到新会话——
 * 同一自然日内即便上次运行成功，如果上下文已经接近窗口上限，
 * 继续往里塞会导致本次运行刚开始就触发 SDK 自动压缩，得不偿失。
 *
 * 数据来源：~/.proma/agent-sessions/{id}.jsonl 里最后一条带 usage 的消息。
 * 优先级：
 * 1. SDK result 消息（subtype=success/error_*）：usage + modelUsage[?].contextWindow
 * 2. SDK assistant 消息：message.usage + 按 message.model 推断 contextWindow
 * 3. 都拿不到：返回 undefined（占用率未知），调度器按"保守复用"处理
 *
 * 已用 token 口径与渲染层（useGlobalAgentListeners / SDKMessageRenderer）保持一致：
 * input_tokens + cache_read_input_tokens + cache_creation_input_tokens。
 * 开启 prompt caching 后上下文绝大部分落在 cache_read 上，只取 input_tokens 会把
 * 真实占用率严重低估、令 daily 安全阀几乎无法触发。
 *
 * 性能：从文件尾部反向逐行惰性解析，命中第一条带 usage 的消息即返回，
 * 避免对整份会话 JSONL 全量 JSON.parse（高频 daily 任务一天可触发数百次）。
 */

import { calculateContextUsageRatio, inferContextWindow } from '@proma/shared'
import type { SDKAssistantMessage, SDKResultMessage } from '@proma/shared'
import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { getAgentSessionMessagesPath } from './config-paths'

interface UsageTokens {
  input_tokens: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}

/**
 * 与渲染层一致的"已用上下文 token"口径：base input + 两类 cache token。
 */
function sumUsedTokens(usage: UsageTokens): number {
  return (
    usage.input_tokens +
    (usage.cache_read_input_tokens ?? 0) +
    (usage.cache_creation_input_tokens ?? 0)
  )
}

const JSONL_READ_CHUNK_BYTES = 64 * 1024

/**
 * 从 JSONL 文件尾部逐行读取，避免为了找到最后一条 usage 消息而把整个文件
 * 读入内存并 split 成完整的行数组。回调返回 true 时立即停止读取。
 */
function readJsonlFromEnd(filePath: string, onLine: (line: string) => boolean): boolean {
  let fd: number
  try {
    fd = openSync(filePath, 'r')
  } catch {
    return false
  }

  const pendingParts: Buffer[] = []
  const chunk = Buffer.allocUnsafe(JSONL_READ_CHUNK_BYTES)

  try {
    let fileOffset = fstatSync(fd).size
    while (fileOffset > 0) {
      const readLength = Math.min(JSONL_READ_CHUNK_BYTES, fileOffset)
      fileOffset -= readLength
      const bytesRead = readSync(fd, chunk, 0, readLength, fileOffset)
      if (bytesRead === 0) break

      const current = chunk.subarray(0, bytesRead)
      let segmentEnd = bytesRead
      for (let index = bytesRead - 1; index >= 0; index--) {
        if (current[index] !== 0x0a) continue

        const currentPart = current.subarray(index + 1, segmentEnd)
        if (currentPart.length > 0 || pendingParts.length > 0) {
          const line = Buffer.concat([currentPart, ...pendingParts]).toString('utf-8')
          pendingParts.length = 0
          if (line.trim() && onLine(line)) return true
        }
        segmentEnd = index
      }

      if (segmentEnd > 0) {
        // `chunk` 会在下一轮 readSync 中复用，待跨块拼接的片段必须复制。
        pendingParts.unshift(Buffer.from(current.subarray(0, segmentEnd)))
      }
    }

    if (pendingParts.length > 0) {
      const line = Buffer.concat(pendingParts).toString('utf-8')
      return Boolean(line.trim() && onLine(line))
    }
    return false
  } catch {
    return false
  } finally {
    closeSync(fd)
  }
}

export function getSessionContextUsageRatio(sessionId: string): number | undefined {
  const filePath = getAgentSessionMessagesPath(sessionId)

  let usageRatio: number | undefined
  readJsonlFromEnd(filePath, (line) => {
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      return false
    }

    const msg = parsed as { type?: string }

    if (msg.type === 'result') {
      const result = parsed as SDKResultMessage
      if (!result.usage) return false
      const usedTokens = sumUsedTokens(result.usage)
      const contextWindow = pickResultContextWindow(result)
      usageRatio = calculateContextUsageRatio(usedTokens, contextWindow)
      return true
    }

    if (msg.type === 'assistant') {
      const asst = parsed as SDKAssistantMessage
      const usage = asst.message?.usage
      if (!usage) return false
      const usedTokens = sumUsedTokens(usage)
      const modelId = asst._channelModelId ?? asst.message?.model
      const contextWindow = inferContextWindow(modelId)
      usageRatio = calculateContextUsageRatio(usedTokens, contextWindow)
      return true
    }

    return false
  })

  return usageRatio
}

/**
 * 从 SDK result.modelUsage 多 entry 中选择代表性的 contextWindow。
 *
 * SDK 0.3.142+ Task 工具默认启用后，单次 result 可能包含多个模型（主对话 + 子 agent），
 * modelUsage 会有多个 entry。result.usage 是聚合值，其中大头通常属于主模型，
 * 所以用**最大** contextWindow 作为分母最接近"主模型视角的占用率"——这样：
 *   - 单 entry（常态）：行为与从前一致
 *   - 多 entry：避免被子 agent 的小窗口拉低、过早误触发 daily 切换阈值
 *
 * 每个 entry 优先用 SDK 实测的 contextWindow，缺失时按本次 Agent provider 的运行窗口推断。
 */
function pickResultContextWindow(result: SDKResultMessage): number | undefined {
  if (!result.modelUsage) return undefined
  let best: number | undefined
  for (const [modelId, info] of Object.entries(result.modelUsage)) {
    const fallbackModelId = result._channelModelId ?? modelId
    const fallbackWindow = inferContextWindow(fallbackModelId)
    const win = Math.max(info?.contextWindow ?? 0, fallbackWindow ?? 0) || undefined
    if (win === undefined) continue
    if (best === undefined || win > best) best = win
  }
  return best
}
