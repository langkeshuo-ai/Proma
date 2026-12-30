import { describe, expect, it } from 'bun:test'
import { createNewAgentTaskDraftId, isNewAgentTaskDraftId } from './draft-session-atoms'

describe('新建任务纯草稿', () => {
  it('创建草稿时只生成渲染态宿主 ID，不代表后端会话 ID', () => {
    const id = createNewAgentTaskDraftId()

    expect(isNewAgentTaskDraftId(id)).toBe(true)
    expect(id).toStartWith('new-agent-task:')
  })

  it('真实会话 ID 不会被误识别为新建任务草稿', () => {
    expect(isNewAgentTaskDraftId('agent-session-123')).toBe(false)
    expect(isNewAgentTaskDraftId('')).toBe(false)
  })
})
