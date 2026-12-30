/**
 * Token-gated local file protocol support for inline previews.
 *
 * The renderer never receives raw proma-file:// absolute paths. Main process
 * code registers an already-authorized file or directory and gets back an
 * opaque URL that the protocol handler can resolve.
 */

import { randomUUID } from 'node:crypto'
import { existsSync, realpathSync, statSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

type RegisteredEntry = {
  root: string
  isDirectory: boolean
  createdAt: number
}

const registeredEntries = new Map<string, RegisteredEntry>()
const ENTRY_TTL_MS = 60 * 60 * 1000
const MAX_ENTRIES = 500
// 相对路径上限：既限制畸形输入的解码开销，也避免超长路径穿透到 realpath。
const MAX_RELATIVE_PATH_LENGTH = 4096

function pruneEntries(): void {
  const now = Date.now()
  for (const [token, entry] of registeredEntries) {
    if (now - entry.createdAt > ENTRY_TTL_MS) {
      registeredEntries.delete(token)
    }
  }

  while (registeredEntries.size > MAX_ENTRIES) {
    const oldest = registeredEntries.keys().next().value
    if (!oldest) break
    registeredEntries.delete(oldest)
  }
}

function realpathExisting(path: string): string {
  const resolved = realpathSync(resolve(path))
  if (!existsSync(resolved)) {
    throw new Error(`文件不存在: ${path}`)
  }
  return resolved
}

function isInsideDirectory(target: string, root: string): boolean {
  return target === root || target.startsWith(root.endsWith(sep) ? root : root + sep)
}

function registerEntry(path: string, isDirectory: boolean): string {
  pruneEntries()
  const root = realpathExisting(path)
  const st = statSync(root)
  if (isDirectory && !st.isDirectory()) {
    throw new Error(`不是目录: ${path}`)
  }
  if (!isDirectory && !st.isFile()) {
    throw new Error(`不是文件: ${path}`)
  }

  const token = randomUUID()
  registeredEntries.set(token, { root, isDirectory, createdAt: Date.now() })
  return `proma-file://${token}`
}

export function registerPromaFilePath(path: string): string {
  return registerEntry(path, false)
}

export function registerPromaDirectoryPath(path: string): string {
  return registerEntry(path, true)
}

/** proma-file:// 相对路径的解码结果 */
export type PromaFileRelativePath =
  | { ok: true; path: string }
  | { ok: false; reason: 'too-long' | 'malformed' }

/**
 * 解码 proma-file:// URL 中的相对路径。
 *
 * 先按原始长度拦截超长输入，再解码；畸形百分号序列（如 `%E0%A4%A`）会让
 * decodeURIComponent 抛 URIError，这里统一收敛成失败结果，由调用方返回 400。
 */
export function decodePromaFileRelativePath(pathname: string): PromaFileRelativePath {
  const raw = pathname.replace(/^\/+/, '')
  if (raw.length > MAX_RELATIVE_PATH_LENGTH) return { ok: false, reason: 'too-long' }
  try {
    return { ok: true, path: decodeURIComponent(raw) }
  } catch {
    return { ok: false, reason: 'malformed' }
  }
}

/** proma-file:// 请求的解析结果：要么直接返回错误响应，要么得到可读的本地路径 */
export type PromaFileTarget =
  | { kind: 'target'; target: string }
  | { kind: 'response'; response: Response }

/**
 * 把 proma-file:// 请求解析成错误响应或已授权的本地路径。
 *
 * 只做校验与路径解析，不触碰 Electron net，便于脱离 Electron 直接测试错误分支。
 */
export function resolvePromaFileTarget(requestUrl: string): PromaFileTarget {
  let url: URL
  try {
    url = new URL(requestUrl)
  } catch {
    return { kind: 'response', response: new Response('Bad Request', { status: 400 }) }
  }

  const entry = registeredEntries.get(url.hostname)
  if (!entry) {
    return { kind: 'response', response: new Response('Not Found', { status: 404 }) }
  }

  let target = entry.root
  if (entry.isDirectory) {
    const relativePath = decodePromaFileRelativePath(url.pathname)
    if (!relativePath.ok) {
      return { kind: 'response', response: new Response('Bad Request', { status: 400 }) }
    }
    try {
      target = realpathSync(resolve(entry.root, relativePath.path))
    } catch {
      return { kind: 'response', response: new Response('Not Found', { status: 404 }) }
    }
    if (!isInsideDirectory(target, entry.root)) {
      return { kind: 'response', response: new Response('Forbidden', { status: 403 }) }
    }
  } else if (url.pathname && url.pathname !== '/') {
    return { kind: 'response', response: new Response('Not Found', { status: 404 }) }
  }

  return { kind: 'target', target }
}

export async function handlePromaFileRequest(request: Request): Promise<Response> {
  const resolution = resolvePromaFileTarget(request.url)
  if (resolution.kind === 'response') return resolution.response
  // 延迟加载 electron：协议校验逻辑保持可在纯 Bun 环境下导入与测试。
  const { net } = await import('electron')
  return net.fetch(pathToFileURL(resolution.target).toString())
}
