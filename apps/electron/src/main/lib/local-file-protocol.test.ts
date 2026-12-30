import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import {
  decodePromaFileRelativePath,
  handlePromaFileRequest,
  registerPromaDirectoryPath,
  registerPromaFilePath,
  resolvePromaFileTarget,
} from './local-file-protocol'

let parentDir: string
let rootDir: string

beforeAll(() => {
  parentDir = mkdtempSync(join(tmpdir(), 'proma-file-protocol-'))
  rootDir = join(parentDir, 'root')
  mkdirSync(join(rootDir, 'nested'), { recursive: true })
  writeFileSync(join(rootDir, 'nested', 'notes.txt'), 'hello')
  // 根目录外的文件，用于验证越界访问被拒绝。
  writeFileSync(join(parentDir, 'secret.txt'), 'secret')
})

afterAll(() => {
  rmSync(parentDir, { recursive: true, force: true })
})

function fileToken(): string {
  return new URL(registerPromaFilePath(join(rootDir, 'nested', 'notes.txt'))).hostname
}

function directoryToken(): string {
  return new URL(registerPromaDirectoryPath(rootDir)).hostname
}

describe('decodePromaFileRelativePath', () => {
  test('解码普通相对路径和百分号编码的多字节字符', () => {
    expect(decodePromaFileRelativePath('/nested/notes.txt')).toEqual({
      ok: true,
      path: 'nested/notes.txt',
    })
    expect(decodePromaFileRelativePath(`/${encodeURIComponent('中文 目录/a.txt')}`)).toEqual({
      ok: true,
      path: '中文 目录/a.txt',
    })
  })

  test('畸形百分号序列返回失败而不是抛 URIError', () => {
    expect(decodePromaFileRelativePath('/%E0%A4%A')).toEqual({ ok: false, reason: 'malformed' })
    expect(decodePromaFileRelativePath('/%')).toEqual({ ok: false, reason: 'malformed' })
    // 单次调用不得冒泡异常。
    expect(() => decodePromaFileRelativePath('/%ZZ')).not.toThrow()
  })

  test('超长路径在解码前被拒绝', () => {
    expect(decodePromaFileRelativePath(`/${'a'.repeat(5000)}`)).toEqual({
      ok: false,
      reason: 'too-long',
    })
  })
})

describe('resolvePromaFileTarget', () => {
  test('畸形百分号路径返回 400', () => {
    const resolution = resolvePromaFileTarget(`proma-file://${directoryToken()}/%E0%A4%A`)
    expect(resolution.kind).toBe('response')
    if (resolution.kind === 'response') expect(resolution.response.status).toBe(400)
  })

  test('超长路径返回 400', () => {
    const resolution = resolvePromaFileTarget(`proma-file://${directoryToken()}/${'a'.repeat(5000)}`)
    expect(resolution.kind).toBe('response')
    if (resolution.kind === 'response') expect(resolution.response.status).toBe(400)
  })

  test('无法解析的 URL 返回 400', () => {
    const resolution = resolvePromaFileTarget('not a url')
    expect(resolution.kind).toBe('response')
    if (resolution.kind === 'response') expect(resolution.response.status).toBe(400)
  })

  test('未注册 token 返回 404', () => {
    const resolution = resolvePromaFileTarget(
      'proma-file://00000000-0000-0000-0000-000000000000/nested/notes.txt',
    )
    expect(resolution.kind).toBe('response')
    if (resolution.kind === 'response') expect(resolution.response.status).toBe(404)
  })

  test('目录 token 正常解析子路径为可读文件', () => {
    const resolution = resolvePromaFileTarget(`proma-file://${directoryToken()}/nested/notes.txt`)
    expect(resolution.kind).toBe('target')
    if (resolution.kind === 'target') {
      expect(basename(resolution.target)).toBe('notes.txt')
      expect(resolution.target).toBe(realpathSync(join(rootDir, 'nested', 'notes.txt')))
    }
  })

  test('目录 token 越界路径（编码斜杠）返回 403', () => {
    const resolution = resolvePromaFileTarget(`proma-file://${directoryToken()}/%2E%2E%2Fsecret.txt`)
    expect(resolution.kind).toBe('response')
    if (resolution.kind === 'response') expect(resolution.response.status).toBe(403)
  })

  test('目录 token 下不存在的路径返回 404', () => {
    const resolution = resolvePromaFileTarget(`proma-file://${directoryToken()}/nested/missing.txt`)
    expect(resolution.kind).toBe('response')
    if (resolution.kind === 'response') expect(resolution.response.status).toBe(404)
  })

  test('文件 token 附带子路径返回 404', () => {
    const resolution = resolvePromaFileTarget(`proma-file://${fileToken()}/extra`)
    expect(resolution.kind).toBe('response')
    if (resolution.kind === 'response') expect(resolution.response.status).toBe(404)
  })

  test('文件 token 无子路径时直接指向该文件', () => {
    const resolution = resolvePromaFileTarget(`proma-file://${fileToken()}/`)
    expect(resolution.kind).toBe('target')
    if (resolution.kind === 'target') expect(basename(resolution.target)).toBe('notes.txt')
  })
})

describe('handlePromaFileRequest', () => {
  test('错误分支直接返回响应，不触碰 Electron net', async () => {
    const response = await handlePromaFileRequest(
      new Request(`proma-file://${directoryToken()}/%E0%A4%A`),
    )
    expect(response.status).toBe(400)
    expect(await response.text()).toBe('Bad Request')
  })
})
