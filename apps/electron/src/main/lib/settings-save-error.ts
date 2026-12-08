/** 设置保存失败的可区分阶段：序列化失败与文件写入失败分开暴露。 */
export type SettingsSaveStage = 'serialize' | 'write'

/**
 * 设置保存错误：保留原始 cause，并把 Node 文件系统错误字段
 * （code、errno、syscall、path）原样复制到错误对象上，方便上层分类处理。
 */
export class SettingsSaveError extends Error {
  readonly stage: SettingsSaveStage
  override cause?: unknown
  code?: string
  errno?: number
  syscall?: string
  path?: string

  constructor(stage: SettingsSaveStage, message: string, cause: unknown) {
    super(message)
    this.name = 'SettingsSaveError'
    this.stage = stage
    this.cause = cause
    if (cause && typeof cause === 'object') {
      const fsError = cause as { code?: unknown; errno?: unknown; syscall?: unknown; path?: unknown }
      if (typeof fsError.code === 'string') this.code = fsError.code
      if (typeof fsError.errno === 'number') this.errno = fsError.errno
      if (typeof fsError.syscall === 'string') this.syscall = fsError.syscall
      if (typeof fsError.path === 'string') this.path = fsError.path
    }
  }
}

