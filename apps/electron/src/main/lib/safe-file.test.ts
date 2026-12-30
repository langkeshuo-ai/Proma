import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import * as os from 'node:os'
import { join } from 'node:path'
import { readJsonFileSafe, writeJsonFileAtomic, writeTextFileAtomic } from './safe-file'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(os.tmpdir(), 'proma-safe-file-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** 列出原子写入可能残留的随机临时文件。 */
function listTempResidue(directory: string): string[] {
  return readdirSync(directory).filter((name) => name.includes('.proma-') && name.endsWith('.tmp'))
}

describe('safe-file 原子写入', () => {
  test('Given 已有 JSON 索引 When 再次原子写入 Then 主文件为新内容、.bak 保存上一版且无临时文件残留', () => {
    const target = join(dir, 'agent-sessions.json')

    writeJsonFileAtomic(target, { version: 1, sessions: [] })
    writeJsonFileAtomic(target, { version: 2, sessions: ['a'] })

    expect(JSON.parse(readFileSync(target, 'utf-8'))).toEqual({ version: 2, sessions: ['a'] })
    expect(JSON.parse(readFileSync(`${target}.bak`, 'utf-8'))).toEqual({ version: 1, sessions: [] })
    expect(listTempResidue(dir)).toEqual([])
  })

  test('Given skipBackup When 原子写 JSON Then 不从损坏主文件覆盖已有 .bak', () => {
    const target = join(dir, 'agent-sessions.json')
    writeJsonFileAtomic(target, { version: 1 })
    writeJsonFileAtomic(target, { version: 2 })

    writeJsonFileAtomic(target, { version: 3 }, true)

    expect(JSON.parse(readFileSync(target, 'utf-8'))).toEqual({ version: 3 })
    expect(JSON.parse(readFileSync(`${target}.bak`, 'utf-8'))).toEqual({ version: 1 })
  })

  test('Given 目录里已有固定名 <目标>.tmp When 原子写 JSON Then 不写该文件且写入成功', () => {
    // 旧实现把写入落到可预测的 `<目标>.tmp`；这里确保该名字不再参与写入。
    const target = join(dir, 'agent-sessions.json')
    const squatted = `${target}.tmp`
    writeFileSync(squatted, '占位内容', 'utf-8')

    writeJsonFileAtomic(target, { version: 1 })

    expect(readFileSync(squatted, 'utf-8')).toBe('占位内容')
    expect(JSON.parse(readFileSync(target, 'utf-8'))).toEqual({ version: 1 })
  })

  test('Given <目标>.tmp 是指向其他文件的符号链接 When 原子写 JSON Then 不跟随链接改写链接目标', () => {
    const target = join(dir, 'agent-sessions.json')
    const victim = join(dir, 'victim.txt')
    writeFileSync(victim, '原文', 'utf-8')

    try {
      symlinkSync(victim, `${target}.tmp`)
    } catch {
      // Windows 未开启开发者模式时普通用户无法创建符号链接，此时由上一条固定名用例覆盖同一风险。
      console.warn('[safe-file 测试] 当前系统不允许创建符号链接，跳过链接攻击断言')
      return
    }

    writeJsonFileAtomic(target, { version: 1 })

    expect(readFileSync(victim, 'utf-8')).toBe('原文')
    expect(JSON.parse(readFileSync(target, 'utf-8'))).toEqual({ version: 1 })
  })

  test('Given rename 无法完成 When 原子写 JSON Then 抛错且不残留临时文件', () => {
    const target = join(dir, 'busy.json')
    mkdirSync(target)

    expect(() => writeJsonFileAtomic(target, { version: 1 })).toThrow()
    expect(listTempResidue(dir)).toEqual([])
  })

  test('Given 已有 JSONL 会话 When 原子重写文本 Then 内容被完整替换且不生成 .bak', () => {
    const target = join(dir, 'session.jsonl')

    writeTextFileAtomic(target, '第一行\n第二行\n')
    writeTextFileAtomic(target, '只剩一行\n')

    expect(readFileSync(target, 'utf-8')).toBe('只剩一行\n')
    expect(existsSync(`${target}.bak`)).toBe(false)
    expect(listTempResidue(dir)).toEqual([])
  })
})

describe('safe-file 读取恢复', () => {
  test('Given 主文件损坏 When 安全读取 JSON Then 回退 .bak 并用它重建主文件', () => {
    const target = join(dir, 'agent-sessions.json')
    writeJsonFileAtomic(target, { version: 1 })
    writeJsonFileAtomic(target, { version: 2 })
    writeFileSync(target, '{ 截断的 JSON', 'utf-8')

    expect(readJsonFileSafe<{ version: number }>(target)).toEqual({ version: 1 })
    expect(JSON.parse(readFileSync(target, 'utf-8'))).toEqual({ version: 1 })
  })

  test('Given 只有旧版本固定名 .tmp 残留 When 安全读取 JSON Then 把它提升为主文件', () => {
    const target = join(dir, 'legacy.json')
    writeFileSync(`${target}.tmp`, JSON.stringify({ version: 3 }), 'utf-8')

    expect(readJsonFileSafe<{ version: number }>(target)).toEqual({ version: 3 })
    expect(existsSync(`${target}.tmp`)).toBe(false)
    expect(JSON.parse(readFileSync(target, 'utf-8'))).toEqual({ version: 3 })
  })
})
