import { describe, expect, it } from 'bun:test'
import {
  PI_COMPACTION_CUSTOM_INSTRUCTIONS,
  buildPiCompactionInstructions,
} from './pi-compaction-instructions'

describe('Pi compaction instructions', () => {
  it('adds Proma checkpoint requirements to Pi default instructions', () => {
    expect(PI_COMPACTION_CUSTOM_INSTRUCTIONS).toContain('Preserve exact file paths')
    expect(PI_COMPACTION_CUSTOM_INSTRUCTIONS).toContain('do not turn intentions into completed facts')
    expect(PI_COMPACTION_CUSTOM_INSTRUCTIONS).toContain('next actions concrete and ordered')
  })

  it('preserves caller instructions and appends the Proma focus', () => {
    const result = buildPiCompactionInstructions('Keep the project-specific constraints.')
    expect(result.startsWith('Keep the project-specific constraints. ')).toBe(true)
    expect(result.endsWith(PI_COMPACTION_CUSTOM_INSTRUCTIONS)).toBe(true)
  })

  it('returns the Proma focus when no caller instructions are provided', () => {
    expect(buildPiCompactionInstructions()).toBe(PI_COMPACTION_CUSTOM_INSTRUCTIONS)
    expect(buildPiCompactionInstructions('  ')).toBe(PI_COMPACTION_CUSTOM_INSTRUCTIONS)
  })
})
