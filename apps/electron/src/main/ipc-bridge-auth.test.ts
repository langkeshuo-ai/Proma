import { describe, expect, test } from 'bun:test'
import { assertMainRendererSender } from './ipc-sender-auth'

interface FakeWindow {
  isDestroyed(): boolean
  webContents: { id: number }
}

function fakeWindow(id: number, destroyed = false): FakeWindow {
  return { isDestroyed: () => destroyed, webContents: { id } }
}

describe('IPC bridge/queue sender 授权', () => {
  test('Given 合法主窗口 renderer When 调用 Then 放行', () => {
    expect(() => assertMainRendererSender(fakeWindow(7), 7)).not.toThrow()
  })

  test('Given 错误 sender（次要窗口或伪造 id）When 调用 Then 拒绝', () => {
    expect(() => assertMainRendererSender(fakeWindow(7), 99)).toThrow('仅主窗口可以访问 Agent 桥接与队列接口。')
  })

  test('Given 主窗口引用缺失 When 调用 Then 拒绝', () => {
    expect(() => assertMainRendererSender(null, 7)).toThrow('仅主窗口可以访问 Agent 桥接与队列接口。')
  })

  test('Given 主窗口已销毁 When 调用 Then 拒绝', () => {
    expect(() => assertMainRendererSender(fakeWindow(7, true), 7)).toThrow('仅主窗口可以访问 Agent 桥接与队列接口。')
  })

  test('Given 跨 session 请求来自非主窗口 sender When 调用队列/桥接接口 Then 同样被 sender 校验拒绝', () => {
    // 资源级跨 session 校验依赖 sender 身份先行：非主窗口 sender 一律拒绝。
    expect(() => assertMainRendererSender(fakeWindow(7), 8)).toThrow()
  })
})
