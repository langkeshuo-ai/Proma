/**
 * 工具参数校验模块
 *
 * 在 canUseTool 回调中拦截参数缺失或类型错误的工具调用，
 * 返回描述性 deny message 引导模型重试。
 */

/** 已知工具的必需参数映射；这些参数在工具 schema 中全部声明为字符串 */
export const TOOL_REQUIRED_PARAMS: ReadonlyMap<string, ReadonlyArray<string>> = new Map([
  ['Write', ['file_path', 'content']],
  ['Edit', ['file_path', 'old_string', 'new_string']],
  ['Bash', ['command']],
  ['Read', ['file_path']],
  ['Glob', ['pattern']],
  ['Grep', ['pattern']],
  ['TerminalExecute', ['command']],
  ['TerminalInterrupt', ['terminalId']],
  ['TerminalClose', ['terminalId']],
])

/** 校验失败结果，与 PermissionResult deny 形状一致 */
export interface ToolValidationFailure {
  behavior: 'deny'
  message: string
}

interface MissingParamProblem {
  kind: 'missing'
  param: string
}

interface WrongTypeParamProblem {
  kind: 'wrong-type'
  param: string
  /** 实际拿到的类型名，仅用于提示文案 */
  actual: string
}

type ToolValidationProblem = MissingParamProblem | WrongTypeParamProblem

/** 生成用于错误提示的实际类型名；数组单独标注，避免只报 object。 */
function describeType(value: unknown): string {
  if (Array.isArray(value)) return 'array'
  return typeof value
}

function collectProblems(
  input: Record<string, unknown>,
  requiredParams: ReadonlyArray<string>,
): ToolValidationProblem[] {
  const problems: ToolValidationProblem[] = []
  for (const param of requiredParams) {
    const value = input[param]
    if (value === undefined || value === null) {
      problems.push({ kind: 'missing', param })
      continue
    }
    if (typeof value !== 'string') {
      problems.push({ kind: 'wrong-type', param, actual: describeType(value) })
      continue
    }
    // 纯空白在文件路径、命令、搜索模式下等价于没传，直接按缺失处理。
    if (value.trim() === '') {
      problems.push({ kind: 'missing', param })
    }
  }
  return problems
}

function formatMissing(missing: ReadonlyArray<string>): string {
  const paramList = missing.map((p) => `"${p}"`).join(', ')
  return missing.length === 1
    ? `is missing required parameter ${paramList}`
    : `is missing required parameters: ${paramList}`
}

function formatWrongType(problems: ReadonlyArray<WrongTypeParamProblem>): string {
  return problems
    .map((problem) => `"${problem.param}" must be a string, got ${problem.actual}`)
    .join(', ')
}

/**
 * 校验工具调用的必需参数是否存在、非空且为字符串。
 *
 * 未知工具直接放行（返回 null）；参数完整且类型正确时返回 null；
 * 否则返回 deny 结果，message 中列出缺失的参数与类型错误的参数。
 */
export function validateToolInput(
  toolName: string,
  input: Record<string, unknown>,
): ToolValidationFailure | null {
  const requiredParams = TOOL_REQUIRED_PARAMS.get(toolName)
  if (!requiredParams) return null

  const problems = collectProblems(input, requiredParams)
  if (problems.length === 0) return null

  const missing = problems.filter((problem) => problem.kind === 'missing').map((problem) => problem.param)
  const wrongType = problems.filter(
    (problem): problem is WrongTypeParamProblem => problem.kind === 'wrong-type',
  )

  const details = [missing.length > 0 ? formatMissing(missing) : '', formatWrongType(wrongType)]
    .filter((part) => part.length > 0)
    .join('; ')

  const hint = wrongType.length === 0
    ? 'Please retry with all required parameters filled in.'
    : 'Please retry with all required parameters filled in and correctly typed.'

  return { behavior: 'deny' as const, message: `Tool "${toolName}" ${details}. ${hint}` }
}
