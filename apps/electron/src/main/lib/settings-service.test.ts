import { describe, expect, test } from 'bun:test'
import { SettingsSaveError } from './settings-save-error'

// 错误保真类位于独立模块，不导入 config-paths / safe-file，
// 避免与其他测试文件的 mock.module 在同一测试进程互相覆盖。
describe('SettingsSaveError 错误保真', () => {
  test('Given 写入阶段的 Node 文件系统错误 When 构造错误 Then 保留 stage、cause 与 FS 字段', () => {
    const fsError = Object.assign(new Error('EACCES: permission denied'), {
      code: 'EACCES',
      errno: -13,
      syscall: 'open',
      path: 'C:/Users/test-user/.proma/settings.json',
    })

    const error = new SettingsSaveError('write', '写入应用设置失败', fsError)

    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe('SettingsSaveError')
    expect(error.stage).toBe('write')
    expect(error.message).toBe('写入应用设置失败')
    expect(error.cause).toBe(fsError)
    expect(error.code).toBe('EACCES')
    expect(error.errno).toBe(-13)
    expect(error.syscall).toBe('open')
    expect(error.path).toBe(fsError.path)
  })

  test('Given 序列化阶段的 TypeError When 构造错误 Then 标记 serialize 且不伪造 FS 字段', () => {
    const cause = new TypeError('circular structure')

    const error = new SettingsSaveError('serialize', '序列化应用设置失败', cause)

    expect(error.stage).toBe('serialize')
    expect(error.message).toBe('序列化应用设置失败')
    expect(error.cause).toBe(cause)
    expect(error.code).toBeUndefined()
    expect(error.errno).toBeUndefined()
    expect(error.syscall).toBeUndefined()
    expect(error.path).toBeUndefined()
  })
})
