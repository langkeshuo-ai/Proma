/**
 * 崩溃安全的 JSON 文件读写工具
 *
 * 解决系统强制关机/崩溃时 JSON 索引文件被截断导致数据丢失的问题。
 * - 写入：写入同目录的独占临时文件 → rename（POSIX 原子操作）+ .bak 备份
 * - 读取：主文件 → .tmp 残留 → .bak 回退，多层容错
 *
 * 所有写路径共用同一套「随机临时文件 + wx 独占 + rename」实现：临时文件名必须不可预测，
 * 否则同目录攻击者可以先创建 `<目标>.tmp` 并指向任意文件，让写入跟随该链接改写目标之外的文件。
 */

import { closeSync, copyFileSync, existsSync, linkSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { basename, dirname, join } from 'node:path'

/**
 * 把内容写进目标文件同目录下名字不可预测的临时文件，返回临时文件路径。
 *
 * `wx` 保证创建的是全新文件：即使临时名被人抢先占用也只会 EEXIST 并重试，
 * 不会打开（更不会跟随）他人预置的符号链接。调用方成功后必须 rename，失败后必须删除。
 */
function writePrivateTempSibling(filePath: string, content: string): string {
  const parent = dirname(filePath)
  const stem = basename(filePath)

  for (let attempt = 0; attempt < 16; attempt++) {
    const candidate = join(parent, `.${stem}.proma-${randomBytes(12).toString('hex')}.tmp`)
    let descriptor: number
    try {
      descriptor = openSync(candidate, 'wx', 0o600)
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST') continue
      throw error
    }

    try {
      writeFileSync(descriptor, content, 'utf-8')
    } catch (error) {
      try { closeSync(descriptor) } catch { /* 保留原始写入错误 */ }
      try { unlinkSync(candidate) } catch { /* best-effort cleanup */ }
      throw error
    }

    closeSync(descriptor)
    return candidate
  }

  throw new Error(`无法为原子写入创建临时文件: ${filePath}`)
}

/**
 * 把当前文件保留为 `.bak`。
 *
 * 优先硬链接：后续 rename 只切换目录项，旧 inode 的内容保持不变，因此
 * 「备份 = 上一版内容」的语义与整文件复制等价，但不需要再复制一遍整个文件。
 * FAT/exFAT/部分网络盘不支持硬链接，回退到 copyFileSync。
 */
function backupCurrentFile(filePath: string, bakPath: string): void {
  // 目标已存在时 linkSync 会 EEXIST；删除失败说明备份本来就不可写，交给下面的复制重试。
  try { unlinkSync(bakPath) } catch { /* 没有旧备份 */ }
  try {
    linkSync(filePath, bakPath)
    return
  } catch {
    copyFileSync(filePath, bakPath)
  }
}

interface AtomicWriteOptions {
  /** 写入前把当前文件保留为 `.bak`（默认关闭：JSON 索引需要，文本重写不需要）。 */
  keepBackup?: boolean
}

/**
 * 原子覆盖写入：随机临时文件 → rename。
 * rename 成功后目标文件要么是旧内容、要么是新内容，不存在截断态。
 */
function writeFileAtomic(filePath: string, content: string, options: AtomicWriteOptions = {}): void {
  if (options.keepBackup && existsSync(filePath)) {
    try {
      backupCurrentFile(filePath, `${filePath}.bak`)
    } catch {
      // 备份失败不阻塞写入
    }
  }

  const tmpPath = writePrivateTempSibling(filePath, content)
  try {
    renameSync(tmpPath, filePath)
  } catch (error) {
    try { unlinkSync(tmpPath) } catch { /* best-effort cleanup */ }
    throw error
  }
}

/**
 * 原子写入 JSON 文件：write-to-temp → rename
 * 写入前自动保留 .bak 备份（skipBackup 用于「从 .bak 恢复主文件」这类场景）
 */
export function writeJsonFileAtomic(
  filePath: string,
  data: object,
  skipBackup = false,
  compact = false,
): void {
  // 会话索引是内部大文件，紧凑 JSON 可减少约三成字节；其余配置保持可读缩进。
  writeFileAtomic(filePath, JSON.stringify(data, null, compact ? 0 : 2), { keepBackup: !skipBackup })
}

/**
 * 原子重写文本文件（用于 JSONL 会话等非单个 JSON 文档）。
 */
export function writeTextFileAtomic(filePath: string, content: string): void {
  writeFileAtomic(filePath, content)
}

function isRegularFile(path: string): boolean {
  try {
    return lstatSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * 安全读取 JSON 索引文件
 * 优先读主文件，损坏则尝试 .tmp / .bak，都失败返回 null
 *
 * `.tmp` / `.bak` 只接受普通文件：本地攻击者若预置同名 symlink，读取不能跟随到
 * 任意目标文件，否则会把攻击者内容当成索引恢复。
 */
export function readJsonFileSafe<T>(filePath: string): T | null {
  const tmpPath = `${filePath}.tmp`
  const bakPath = `${filePath}.bak`

  // 1. 尝试读取主文件
  if (existsSync(filePath)) {
    try {
      const raw = readFileSync(filePath, 'utf-8')
      if (raw.trim().length > 0) {
        return JSON.parse(raw) as T
      }
    } catch {
      console.warn(`[数据恢复] 主索引文件损坏: ${filePath}`)
    }
  }

  // 2. 检查是否有未完成的 .tmp 文件（旧版本实现留下的固定名临时文件）
  if (isRegularFile(tmpPath)) {
    try {
      const raw = readFileSync(tmpPath, 'utf-8')
      if (raw.trim().length > 0) {
        const parsed = JSON.parse(raw) as T
        // .tmp 有效 → 提升为主文件
        renameSync(tmpPath, filePath)
        console.log(`[数据恢复] 从 .tmp 文件恢复: ${filePath}`)
        return parsed
      }
    } catch {
      // .tmp 也损坏，继续 fallback
    }
    // 清理无效的 .tmp
    try { unlinkSync(tmpPath) } catch { /* ignore */ }
  }

  // 3. Fallback 到 .bak
  if (isRegularFile(bakPath)) {
    try {
      const raw = readFileSync(bakPath, 'utf-8')
      if (raw.trim().length > 0) {
        const parsed = JSON.parse(raw) as T
        // 用 .bak 恢复主文件（跳过备份，避免用损坏的主文件覆盖好的 .bak）
        writeJsonFileAtomic(filePath, parsed as object, true)
        console.log(`[数据恢复] 从 .bak 文件恢复: ${filePath}`)
        return parsed
      }
    } catch {
      console.error(`[数据恢复] .bak 文件也损坏: ${bakPath}`)
    }
  }

  return null // 全部失败，需要上层从 JSONL 重建
}
