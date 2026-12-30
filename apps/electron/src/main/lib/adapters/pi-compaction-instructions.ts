/**
 * Proma-specific focus appended to Pi's built-in structured compaction prompt.
 *
 * Pi owns the summary format and compaction algorithm. This only asks the
 * summarizer to preserve the state Proma needs to continue a task safely.
 */
export const PI_COMPACTION_CUSTOM_INSTRUCTIONS = [
  'Treat the user-visible task state as the source of truth for continuation.',
  'Preserve exact file paths, function names, identifiers, commands, test results, error messages, and unresolved blockers when they are present.',
  'Record completed changes and verification results separately from planned or unverified work; do not turn intentions into completed facts.',
  'Keep the next actions concrete and ordered. Include durable handoff or checkpoint locations when they are explicitly present in the conversation.',
  'Do not copy large tool outputs or conversation prose verbatim; retain only the smallest exact excerpts needed to identify an error or continue the work.',
].join(' ')

export function buildPiCompactionInstructions(existing?: string): string {
  return existing?.trim()
    ? `${existing.trim()} ${PI_COMPACTION_CUSTOM_INSTRUCTIONS}`
    : PI_COMPACTION_CUSTOM_INSTRUCTIONS
}
