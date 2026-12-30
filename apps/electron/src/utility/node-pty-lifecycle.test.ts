import { describe, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { runInNewContext } from 'node:vm'

// Native/worker boundaries are simulated here; the Electron integration uses real PTYs.
const require = createRequire(import.meta.url)
const root = dirname(require.resolve('node-pty/package.json'))

function fixture(useConpty: boolean, useConptyDll = false) {
  const timers = new Map<number, () => void>()
  let timerId = 0
  const sockets: Socket[] = []
  const workers: Worker[] = []
  class Socket extends EventEmitter {
    destroyed = false
    readable = true
    constructor() { super(); sockets.push(this) }
    setEncoding() {}
    connect() {}
    destroy() {
      if (this.destroyed) return
      this.destroyed = true
      this.emit('close')
    }
  }
  class Worker extends EventEmitter {
    terminations = 0
    constructor() { super(); workers.push(this) }
    async terminate() { this.terminations++; this.emit('exit', 1); return 1 }
  }
  const native = {
    startProcess: () => ({ pid: 123, innerPid: 456, pty: 1, fd: 1, conout: 'synthetic', conin: 'synthetic' }),
    connect: () => ({ pid: 456 }),
    kill: () => {},
    getProcessList: () => [],
  }
  const modules: Record<string, unknown> = {
    fs: { openSync: () => 1 },
    os: { release: () => '10.0.26100' },
    path: require('node:path'),
    child_process: { fork: () => new EventEmitter() },
    net: { Socket },
    worker_threads: { Worker },
    './shared/conout': { getWorkerPipeName: () => 'synthetic' },
    './utils': { loadNativeModule: () => ({ module: native }) },
    './eventEmitter2': require(join(root, 'lib/eventEmitter2.js')),
  }
  function load(file: string): Record<string, unknown> {
    const exports: Record<string, unknown> = {}
    runInNewContext(readFileSync(join(root, 'lib', file), 'utf8'), {
      exports, __dirname: join(root, 'lib'), console,
      require: (id: string) => {
        if (!(id in modules)) throw new Error(`Unexpected dependency: ${id}`)
        return modules[id]
      },
      setTimeout: (fn: () => void) => { timers.set(++timerId, fn); return timerId },
      clearTimeout: (id: number) => timers.delete(id),
    })
    return exports
  }
  modules['./windowsConoutConnection'] = load('windowsConoutConnection.js')
  const Agent = load('windowsPtyAgent.js').WindowsPtyAgent as new (
    file: string, args: string[], env: string[], cwd: string, cols: number, rows: number,
    debug: boolean, conpty: boolean, dll: boolean,
  ) => { inSocket: Socket; outSocket: Socket }
  const agent = new Agent('synthetic.exe', [], [], root, 80, 24, false, useConpty, useConptyDll)
  return {
    agent, workers,
    drain: async () => {
      const pending = [...timers.values()]; timers.clear()
      for (const timer of pending) timer()
      await Promise.resolve()
    },
  }
}

describe('node-pty Windows output-close lifecycle patch', () => {
  for (const [name, conpty, dll] of [
    ['ConPTY', true, false], ['WinPTY', false, false], ['ConPTY DLL', true, true],
  ] as const) {
    test(`${name}: output close drains worker before destroying input, once`, async () => {
      const { agent, workers, drain } = fixture(conpty, dll)
      agent.outSocket.destroy()
      agent.outSocket.emit('close')
      expect(agent.inSocket.destroyed).toBe(false)
      expect(workers[0]!.terminations).toBe(0)
      await drain()
      expect(workers[0]!.terminations).toBe(1)
      expect(agent.inSocket.destroyed).toBe(true)
      await drain()
      expect(workers[0]!.terminations).toBe(1)
    })
  }
})
