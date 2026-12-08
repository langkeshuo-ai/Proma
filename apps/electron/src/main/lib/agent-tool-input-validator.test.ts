import { describe, expect, test } from 'bun:test'
import { TOOL_REQUIRED_PARAMS, validateToolInput } from './agent-tool-input-validator'

describe('validateToolInput：参数完整', () => {
  test('必需参数齐全且为字符串时放行', () => {
    expect(validateToolInput('Write', { file_path: '/tmp/a.txt', content: 'hello' })).toBeNull()
    expect(validateToolInput('Bash', { command: 'ls -la' })).toBeNull()
    expect(validateToolInput('TerminalInterrupt', { terminalId: 'term-1' })).toBeNull()
  })

  test('未知工具一律放行，保留原有语义', () => {
    expect(validateToolInput('UnknownTool', {})).toBeNull()
    expect(validateToolInput('UnknownTool', { anything: 123 })).toBeNull()
  })
})

describe('validateToolInput：参数缺失', () => {
  test('单个缺失参数保持原有提示文案', () => {
    expect(validateToolInput('Write', { content: 'hello' })).toEqual({
      behavior: 'deny',
      message: 'Tool "Write" is missing required parameter "file_path". Please retry with all required parameters filled in.',
    })
  })

  test('多个缺失参数保持原有提示文案', () => {
    expect(validateToolInput('Edit', {})).toEqual({
      behavior: 'deny',
      message: 'Tool "Edit" is missing required parameters: "file_path", "old_string", "new_string". Please retry with all required parameters filled in.',
    })
  })

  test('null 与纯空白字符串按缺失处理', () => {
    expect(validateToolInput('Read', { file_path: null })?.message).toContain('"file_path"')
    expect(validateToolInput('Bash', { command: '   ' })?.message).toContain('is missing required parameter "command"')
  })
})

describe('validateToolInput：参数类型', () => {
  const cases: ReadonlyArray<{
    label: string
    tool: string
    input: Record<string, unknown>
    expectedFragment: string
  }> = [
    {
      label: 'Write.content 为数字',
      tool: 'Write',
      input: { file_path: '/tmp/a.txt', content: 42 },
      expectedFragment: '"content" must be a string, got number',
    },
    {
      label: 'Write.file_path 为布尔值',
      tool: 'Write',
      input: { file_path: false, content: 'x' },
      expectedFragment: '"file_path" must be a string, got boolean',
    },
    {
      label: 'Edit.old_string 为对象',
      tool: 'Edit',
      input: { file_path: '/tmp/a.txt', old_string: { a: 1 }, new_string: 'b' },
      expectedFragment: '"old_string" must be a string, got object',
    },
    {
      label: 'Bash.command 为数组',
      tool: 'Bash',
      input: { command: ['ls', '-la'] },
      expectedFragment: '"command" must be a string, got array',
    },
    {
      label: 'TerminalExecute.command 为数字',
      tool: 'TerminalExecute',
      input: { command: 7 },
      expectedFragment: '"command" must be a string, got number',
    },
    {
      label: 'TerminalClose.terminalId 为布尔值',
      tool: 'TerminalClose',
      input: { terminalId: true },
      expectedFragment: '"terminalId" must be a string, got boolean',
    },
    {
      label: 'Glob.pattern 为数字',
      tool: 'Glob',
      input: { pattern: 1 },
      expectedFragment: '"pattern" must be a string, got number',
    },
    {
      label: 'Grep.pattern 为函数',
      tool: 'Grep',
      input: { pattern: () => undefined },
      expectedFragment: '"pattern" must be a string, got function',
    },
    {
      label: 'Read.file_path 为 undefined',
      tool: 'Read',
      input: { file_path: undefined },
      expectedFragment: 'is missing required parameter "file_path"',
    },
  ]

  for (const testCase of cases) {
    test(testCase.label, () => {
      const result = validateToolInput(testCase.tool, testCase.input)
      expect(result?.behavior).toBe('deny')
      expect(result?.message).toContain(testCase.expectedFragment)
    })
  }

  test('缺失与类型错误同时出现时都列在提示中', () => {
    const result = validateToolInput('Write', { content: 42 })
    expect(result?.behavior).toBe('deny')
    expect(result?.message).toContain('is missing required parameter "file_path"')
    expect(result?.message).toContain('"content" must be a string, got number')
    expect(result?.message).toContain('correctly typed')
  })

  test('必需参数映射覆盖到的工具都能通过合法输入', () => {
    const sampleInput: Record<string, Record<string, unknown>> = {
      Write: { file_path: '/tmp/a', content: 'x' },
      Edit: { file_path: '/tmp/a', old_string: 'a', new_string: 'b' },
      Bash: { command: 'ls' },
      Read: { file_path: '/tmp/a' },
      Glob: { pattern: '**/*.ts' },
      Grep: { pattern: 'TODO' },
      TerminalExecute: { command: 'ls' },
      TerminalInterrupt: { terminalId: 't1' },
      TerminalClose: { terminalId: 't1' },
    }
    for (const toolName of TOOL_REQUIRED_PARAMS.keys()) {
      expect(validateToolInput(toolName, sampleInput[toolName] ?? {})).toBeNull()
    }
  })
})
