export function normalizePromptGroup(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const group = value.trim().replace(/\s+/g, ' ')
  if (!group || group.length > 20) return null
  return group
}

export interface PromptGroupAssignment {
  promptId: string
  group: string
}

/** 校验子代理返回的完整分组结果，确保不会部分写入或覆盖未知资产。 */
export function validatePromptGroupAssignments(
  parsed: unknown,
  validIds: ReadonlySet<string>,
): PromptGroupAssignment[] | null {
  if (!Array.isArray(parsed)) return null
  const assignments: PromptGroupAssignment[] = []
  const seen = new Set<string>()
  for (const item of parsed) {
    if (!item || typeof item !== 'object') return null
    const promptId = (item as { promptId?: unknown }).promptId
    const group = normalizePromptGroup((item as { group?: unknown }).group)
    if (typeof promptId !== 'string' || !validIds.has(promptId) || !group || seen.has(promptId)) return null
    seen.add(promptId)
    assignments.push({ promptId, group })
  }
  return seen.size === validIds.size ? assignments : null
}
