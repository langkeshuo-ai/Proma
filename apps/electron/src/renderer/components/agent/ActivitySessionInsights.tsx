import * as React from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import type { AgentSessionDiagnostics, AgentSessionMeta, AgentWorkspace, WorkspaceMcpConfig } from '@proma/shared'
import { PROMA_DEFAULT_PERMISSION_MODE, PROMA_PERMISSION_MODE_CONFIG } from '@proma/shared'
import { agentSessionMetaAtomFamily, agentSessionViewStreamStateAtomFamily } from '@/atoms/agent-atoms'
import type { AgentViewStreamState } from '@/atoms/agent-atoms'
import {
  activityDiagnosticsAtomFamily, activityRunCostAtomFamily, activityTokenUsageAtomFamily,
  activityWorkspaceAtomFamily, refreshActivityDiagnosticsAtomFamily,
} from '@/atoms/activity-atoms'
import { ActivitySection } from './ActivitySection'
import { getActivityContextUsage } from './activity-panel-data'
import type { ActivityTokenUsage } from './activity-panel-data'

const numberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
function number(value: number | undefined): string {
  return value === undefined ? '暂无' : numberFormat.format(value)
}

function Row({ label, value }: { label: string; value: React.ReactNode }): React.ReactElement {
  return <div className="flex min-w-0 items-baseline justify-between gap-3 py-1 text-xs leading-5">
    <dt className="shrink-0 text-muted-foreground">{label}</dt>
    <dd className="min-w-0 break-all text-right tabular-nums">{value}</dd>
  </div>
}
function Note({ children }: { children: React.ReactNode }): React.ReactElement {
  return <p className="mt-2 text-[11px] leading-5 text-muted-foreground">{children}</p>
}

export function ActivityEnvironmentView({ session, workspace }: { session?: AgentSessionMeta; workspace?: AgentWorkspace }): React.ReactElement {
  const mode = session?.permissionMode ?? PROMA_DEFAULT_PERMISSION_MODE
  return <ActivitySection title="环境">
    <dl>
      <Row label="工作区" value={workspace?.name ?? '暂无工作区信息'} />
      <Row label="项目目录" value={workspace?.projectRootPath ?? (workspace ? 'Proma 托管目录' : '暂无')} />
      {session?.activeWorktree && <>
        <Row label="活动工作树" value={session.activeWorktree.path} />
        <Row label="分支" value={session.activeWorktree.branch || '分离 HEAD'} />
      </>}
      <Row label="工作目录模式" value={!session ? '暂无' : session.activeWorktree ? '活动工作树' : session.agentCwdMode === 'project' ? '项目目录' : '会话工作台'} />
      <Row label="权限" value={session ? PROMA_PERMISSION_MODE_CONFIG[mode].label : '暂无'} />
      {session?.modelId && <Row label="会话模型" value={session.modelId} />}
    </dl>
  </ActivitySection>
}
export function ActivityEnvironmentSection({ sessionId }: { sessionId: string }): React.ReactElement {
  const session = useAtomValue(agentSessionMetaAtomFamily(sessionId))
  const workspace = useAtomValue(activityWorkspaceAtomFamily(sessionId))
  return <ActivityEnvironmentView session={session} workspace={workspace} />
}

export function ActivityContextView({ stream }: { stream: AgentViewStreamState }): React.ReactElement {
  const usage = getActivityContextUsage(stream)
  const percent = usage.ratio === undefined ? undefined : usage.ratio * 100
  const percentText = percent === undefined ? '暂无' : `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(percent)}%`
  return <ActivitySection title="上下文" count={percent === undefined ? '' : `${percentText}${stream.contextUsageIsEstimated ? '（预估）' : ''}`}>
    {percent !== undefined && <div role="meter" aria-label="上下文占用" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={Math.min(100, percent)} aria-valuetext={`${percentText}${stream.contextUsageIsEstimated ? '，预估' : ''}`}
      className="mb-2 h-1 overflow-hidden rounded-full bg-foreground/[0.07]"
      title={`当前上下文 ${number(usage.usedTokens)} / ${number(usage.contextWindow)} Token`}>
      <div className="h-full rounded-full bg-primary/70" style={{ width: `${Math.min(100, percent)}%` }} />
    </div>}
    <dl>
      <Row label={stream.contextUsageIsEstimated ? '已用（预估）' : '已用'} value={number(usage.usedTokens)} />
      <Row label="容量" value={number(usage.contextWindow)} />
      <Row label="剩余" value={number(usage.remainingTokens)} />
      <Row label="压缩状态" value={stream.isCompacting ? '正在压缩' : '未在压缩'} />
    </dl>
    <Note>{usage.ratio === undefined ? '尚无完整上下文用量。' : '当前占用已包含缓存，不是历次请求累计。'}不按内容类别估算。</Note>
  </ActivitySection>
}
export function ActivityContextSection({ sessionId }: { sessionId: string }): React.ReactElement {
  return <ActivityContextView stream={useAtomValue(agentSessionViewStreamStateAtomFamily(sessionId))} />
}

export function ActivityStatsView({ diagnostics, running = false, loading = false, error = null }: {
  diagnostics: AgentSessionDiagnostics | null
  running?: boolean
  loading?: boolean
  error?: string | null
}): React.ReactElement {
  return <ActivitySection title="会话统计" count={diagnostics ? (running ? '上次运行' : '最近一次运行') : ''}>
    {diagnostics ? <>
      <dl>
        <Row label="助手回合" value={number(diagnostics.assistantTurnCount)} />
        <Row label="工具调用" value={number(diagnostics.toolCallCount)} />
        <Row label="工具错误" value={number(diagnostics.toolErrorCount)} />
        <Row label="压缩次数" value={number(diagnostics.compactionCount)} />
        <Row label="压缩失败" value={number(diagnostics.compactionFailureCount)} />
      </dl>
      <Note>{running ? '上一次已结束运行的内存快照；当前运行结束后更新。' : '最近一次已结束运行的内存快照，不是会话历史累计。'}{loading ? '正在刷新…' : error ? '刷新失败，保留上次快照。' : ''}</Note>
    </> : <p className="py-2 text-xs leading-5 text-muted-foreground">{loading ? '正在读取运行诊断…' : error ? '暂时无法读取运行诊断。' : '暂无运行诊断。运行结束后更新，重启后不保留。'}</p>}
  </ActivitySection>
}
export function ActivityStatsSection({ sessionId }: { sessionId: string }): React.ReactElement {
  const state = useAtomValue(activityDiagnosticsAtomFamily(sessionId))
  const { running } = useAtomValue(agentSessionViewStreamStateAtomFamily(sessionId))
  const refresh = useSetAtom(refreshActivityDiagnosticsAtomFamily(sessionId))
  // 生命周期切换时补读，不随 token 更新轮询；StrictMode 重挂载仍会重新发起请求。
  React.useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => controller.abort()
  }, [sessionId, running, refresh])
  return <ActivityStatsView diagnostics={state.value} running={running} loading={state.loading} error={state.error} />
}

export function ActivityTokensView({ usage, costUsd }: { usage: ActivityTokenUsage | null; costUsd?: number }): React.ReactElement {
  const cost = costUsd !== undefined && Number.isFinite(costUsd) && costUsd >= 0 ? costUsd : undefined
  return <ActivitySection title="Token 用量" count="会话消息累计">
    {usage ? <dl>
      <Row label="输入（不含缓存）" value={number(usage.inputTokens)} />
      <Row label="输出" value={number(usage.outputTokens)} />
      <Row label="缓存读取" value={number(usage.cacheReadInputTokens)} />
      <Row label="缓存写入" value={number(usage.cacheCreationInputTokens)} />
      <Row label="合计" value={number(usage.totalTokens)} />
    </dl> : <p className="py-2 text-xs leading-5 text-muted-foreground">暂无消息 Token 用量。</p>}
    <dl className="mt-2 border-t border-border/50 pt-2">
      <Row label="最近运行费用" value={cost === undefined ? '暂无' : cost > 0 && cost < 0.0001 ? '< $0.0001' : `$${cost.toFixed(4)}`} />
    </dl>
    <Note>Token 来自已载入的助手消息；费用仅为最近一次运行的已报告金额，不是会话总费用。</Note>
  </ActivitySection>
}
export function ActivityTokensSection({ sessionId }: { sessionId: string }): React.ReactElement {
  const usage = useAtomValue(activityTokenUsageAtomFamily(sessionId))
  const costUsd = useAtomValue(activityRunCostAtomFamily(sessionId))
  return <ActivityTokensView usage={usage} costUsd={costUsd} />
}

export function ActivityConnectorsView({ config }: { config: WorkspaceMcpConfig }): React.ReactElement {
  const entries = Object.entries(config.servers)
  return <ActivitySection title="连接器" count={`${entries.length} 项配置`}>
    {entries.length ? <ul className="space-y-2">
      {entries.map(([name, server]) => <li key={name} className="flex min-w-0 items-baseline gap-2 text-xs leading-5">
        <span className="min-w-0 flex-1 break-all">{name}</span>
        <span className="shrink-0 text-[11px] text-muted-foreground">{server.type}</span>
        <span className="shrink-0 text-muted-foreground">{server.enabled ? '已启用' : '已禁用'}</span>
      </li>)}
    </ul> : <p className="py-2 text-xs leading-5 text-muted-foreground">当前工作区未配置连接器。</p>}
    <Note>仅展示工作区配置，不代表实时连接状态。</Note>
  </ActivitySection>
}
export function ActivityConnectorsSection({ sessionId }: { sessionId: string }): React.ReactElement | null {
  const workspace = useAtomValue(activityWorkspaceAtomFamily(sessionId))
  const slug = workspace?.slug
  const [loaded, setLoaded] = React.useState<{ slug: string; config: WorkspaceMcpConfig } | null>(null)
  React.useEffect(() => {
    let cancelled = false
    if (!slug) return
    void window.electronAPI.getWorkspaceMcpConfig(slug).then((config) => {
      if (!cancelled) setLoaded({ slug, config })
    }).catch(() => {
      if (!cancelled) setLoaded(null)
    })
    return () => { cancelled = true }
  }, [slug])
  // 失败/缺少工作区不占位；切换工作区时不闪现上一工作区配置。
  return slug && loaded?.slug === slug ? <ActivityConnectorsView config={loaded.config} /> : null
}
