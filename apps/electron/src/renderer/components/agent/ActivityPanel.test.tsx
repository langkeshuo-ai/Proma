import * as React from 'react'
import { describe, expect, test } from 'bun:test'
import { renderToString } from 'react-dom/server'
import type { AgentSessionMeta } from '@proma/shared'
import { ActivityPanelView } from './ActivityPanel'
import { ActivityEnvironmentView, ActivityContextView, ActivityStatsView, ActivityTokensView, ActivityConnectorsView } from './ActivitySessionInsights'

const child = { id: 'child', title: '检查运行时边界', parentSessionId: 'parent', sourceDelegationId: 'd', delegationStatus: 'completed', delegationGoal: '验证权限与会话隔离', createdAt: 1, updatedAt: 2 } as AgentSessionMeta

const handlers = { onOpenChild: () => {}, onStopChild: () => {} }

describe('活动面板呈现', () => {
  test('given no optional insights or children then keeps the child section without task rows or placeholder sections', () => {
    const html = renderToString(<ActivityPanelView childrenSessions={[]} indicators={new Map()} {...handlers} />)
    expect(html).toContain('尚未创建子代理')
    expect(html).not.toContain('任务进度')
    expect(html).not.toContain('暂无任务')
    expect(html).not.toContain('环境')
    expect(html.match(/<details/g)).toHaveLength(1)
  })
  test('given loading child metadata then does not claim that no child agents exist or render the retired task loader', () => {
    const html = renderToString(<ActivityPanelView childrenSessions={[]} indicators={new Map()} childrenLoading {...handlers} />)
    expect(html).not.toContain('正在加载会话活动…')
    expect(html).toContain('正在加载子代理…')
    expect(html).not.toContain('尚未创建子代理')
  })
  test('given a failed refresh then keeps cached children visible and offers an accessible retry', () => {
    const html = renderToString(<ActivityPanelView childrenSessions={[child]} indicators={new Map()} childrenError="无法读取会话索引" onRetryChildren={() => {}} {...handlers} />)
    expect(html).toContain('role="alert"')
    expect(html).toContain('无法读取会话索引')
    expect(html).toContain('重试')
    expect(html).toContain('打开子代理：检查运行时边界')
  })
  test('given a pending stop then disables only the targeted child stop control', () => {
    const html = renderToString(<ActivityPanelView childrenSessions={[{ ...child, delegationStatus: 'running' }]} indicators={new Map()} stoppingChildIds={new Set(['child'])} {...handlers} />)
    expect(html).toMatch(/aria-label="停止子代理：检查运行时边界"[^>]*disabled=""/)
    expect(html).toContain('正在停止…')
    expect(html).toContain('打开子代理：检查运行时边界')
  })
  test('given all insight nodes then preserves section order and actual values without task or timing metrics', () => {
    const html = renderToString(<ActivityPanelView childrenSessions={[]} indicators={new Map()} {...handlers}
      environmentNode={<ActivityEnvironmentView session={{ ...child, permissionMode: 'plan', agentCwdMode: 'project' }} workspace={{ id: 'w', slug: 'workspace', name: '项目 A', projectRootPath: 'C:/project', createdAt: 1, updatedAt: 1 }} />}
      contextNode={<ActivityContextView stream={{ running: false, inputTokens: 64000, contextWindow: 128000, contextUsageIsEstimated: true }} />}
      statsNode={<ActivityStatsView diagnostics={{ assistantTurnCount: 3, toolCallCount: 5, toolErrorCount: 1, compactionCount: 2, compactionFailureCount: 0, usage: { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 30, cacheCreationInputTokens: 40 } }} />}
      tokensNode={<ActivityTokensView usage={{ inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 30, cacheCreationInputTokens: 40, totalTokens: 100 }} costUsd={0.0123} />}
      connectorsNode={<ActivityConnectorsView config={{ servers: { docs: { type: 'stdio', enabled: true, env: { TOKEN: 'never-render-this-secret' } }, disabled: { type: 'http', enabled: false, headers: { Authorization: 'never-render-this-secret' } } } }} />}
    />)
    const titles = [...html.matchAll(/<summary[^>]*>.*?<span class="flex-1">([^<]+)<\/span>/g)].map((match) => match[1])
    expect(titles).toEqual(['环境', '上下文', '子代理', '会话统计', 'Token 用量', '连接器'])
    for (const text of ['项目 A', 'C:/project', '计划模式', '50%（预估）', '64,000', '128,000', '助手回合', '缓存读取', '$0.0123', 'docs', '已禁用', '不是会话历史累计', '会话消息累计']) expect(html).toContain(text)
    expect(html).toContain('role="meter"')
    expect(html).toContain('aria-valuenow="50"')
    for (const absent of ['任务进度', '首 token', '模型用时', '工具用时', '输出速度', 'never-render-this-secret']) expect(html).not.toContain(absent)
  })
  test('given a viewed completed child then shows completed status and an accessible navigation entry', () => {
    const html = renderToString(<ActivityPanelView childrenSessions={[child]} indicators={new Map()} {...handlers} />)
    expect(html).toContain('打开子代理：检查运行时边界')
    expect(html).toContain('验证权限与会话隔离')
    expect(html).toContain('已完成 1 / 1')
    expect(html).not.toContain('停止子代理')
  })
  test('given blocked child then shows actionable pending decision and stop control without false completion', () => {
    const html = renderToString(<ActivityPanelView childrenSessions={[{ ...child, delegationStatus: 'running' }]} indicators={new Map([['child', 'blocked']])} {...handlers} />)
    expect(html).toContain('等待处理')
    expect(html).toContain('停止子代理：检查运行时边界')
    expect(html).toContain('已完成 0 / 1')
  })
  test('given no usage or diagnostics then distinguishes unknown data from reported zero', () => {
    const unknown = renderToString(<><ActivityContextView stream={{ running: false }} /><ActivityStatsView diagnostics={null} /><ActivityTokensView usage={null} /><ActivityConnectorsView config={{ servers: {} }} /></>)
    expect(unknown).toContain('尚无完整上下文用量')
    expect(unknown).toContain('暂无运行诊断')
    expect(unknown).toContain('暂无消息 Token 用量')
    expect(unknown).toContain('当前工作区未配置连接器')
    expect(unknown).not.toContain('role="meter"')
    const zero = renderToString(<ActivityContextView stream={{ running: false, inputTokens: 0, contextWindow: 128000 }} />)
    expect(zero).toContain('aria-valuenow="0"')
    expect(zero).toContain('0%')
  })
})
