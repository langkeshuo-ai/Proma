import { describe, expect, test } from 'bun:test'
import { join, resolve } from 'node:path'
import { isPathInsideRoot, resolveInsideRoot } from './config-paths'

// 根目录用 cwd 下的假想目录，纯字符串运算，不触碰真实文件系统
const root = resolve(process.cwd(), 'proma-root-test')

describe('resolveInsideRoot', () => {
  test('正常拼接始终落在根目录内', () => {
    expect(resolveInsideRoot(root, join('a', 'b.jsonl'))).toBe(join(root, 'a', 'b.jsonl'))
    expect(resolveInsideRoot(root, '')).toBe(root)
  })

  test('拒绝 ../ 越界', () => {
    expect(() => resolveInsideRoot(root, join('..', 'evil.jsonl'))).toThrow(/越出允许的根目录/)
    expect(() => resolveInsideRoot(root, join('a', '..', '..', 'evil.jsonl'))).toThrow(/越出允许的根目录/)
  })

  test('拒绝绝对路径', () => {
    expect(() => resolveInsideRoot(root, resolve(root, '..', 'outside', 'evil.jsonl'))).toThrow(/相对路径/)
  })

  test('拒绝同前缀兄弟目录', () => {
    expect(() => resolveInsideRoot(root, join('..', 'proma-root-test-evil', 'a.jsonl'))).toThrow(/越出允许的根目录/)
  })

  test('根目录内以 .. 开头的文件名仍可解析', () => {
    expect(resolveInsideRoot(root, '..foo.jsonl')).toBe(join(root, '..foo.jsonl'))
  })
})

describe('isPathInsideRoot', () => {
  test('根目录自身与子路径都在范围内', () => {
    expect(isPathInsideRoot(root, root)).toBe(true)
    expect(isPathInsideRoot(root, join(root, 'a', 'b.txt'))).toBe(true)
  })

  test('同前缀兄弟目录不在范围内', () => {
    expect(isPathInsideRoot(root, `${root}-evil`)).toBe(false)
    expect(isPathInsideRoot(root, join(`${root}-evil`, 'secret.txt'))).toBe(false)
  })

  test('父目录与越界路径不在范围内', () => {
    expect(isPathInsideRoot(root, resolve(root, '..'))).toBe(false)
    expect(isPathInsideRoot(root, resolve(root, '..', 'x.txt'))).toBe(false)
  })
})
