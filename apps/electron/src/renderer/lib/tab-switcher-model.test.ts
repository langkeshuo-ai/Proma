import { describe, expect, test } from 'bun:test'
import type { AgentSessionMeta, ConversationMeta } from '@proma/shared'
import { buildTabSwitcherModel } from './tab-switcher-model'

function agentSession(
  id: string,
  updatedAt: number,
  extra: Partial<AgentSessionMeta> = {},
): AgentSessionMeta {
  return { id, title: id, createdAt: 1, updatedAt, ...extra }
}

describe('Ctrl+Tab primary switcher model', () => {
  test('excludes Chat conversations and preserves Agent collaboration and MRU order', () => {
    const conversations: ConversationMeta[] = [
      { id: 'active-chat', title: 'Old Chat', createdAt: 1, updatedAt: 100 },
      { id: 'archived-chat', title: 'Archived Chat', createdAt: 1, updatedAt: 200, archived: true },
    ]
    const input = {
      activeSessionId: 'child',
      agentIndicatorMap: new Map([['child', 'running' as const]]),
      agentSessions: [
        agentSession('parent', 10),
        agentSession('child', 30, { parentSessionId: 'parent', sourceDelegationId: 'delegation' }),
        agentSession('recent-a', 90),
        agentSession('recent-b', 1),
      ],
      agentWorkspaces: [],
      conversations,
      draftSessionIds: new Set<string>(),
      streamingConversationIds: new Set<string>(),
      tabMru: ['recent-b', 'recent-a'],
      unviewedCompletedIds: new Set<string>(),
    }

    const model = buildTabSwitcherModel(input)

    expect(model.sections.map((section) => [section.id, section.candidates.map((candidate) => candidate.id)])).toEqual([
      ['collaboration', ['parent', 'child']],
      ['recent', ['recent-b', 'recent-a']],
    ])
    expect(model.candidates.map((candidate) => candidate.type)).toEqual(['agent', 'agent', 'agent', 'agent'])
    expect(model.candidates.find((candidate) => candidate.id === 'child')?.status).toBe('running')
  })
})
