import * as React from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import { Activity, ArrowUpRight, Check, Circle, CircleAlert, CircleX, GitBranch, Loader2, MoreHorizontal, Square } from 'lucide-react'
import { toast } from 'sonner'
import type { AgentSessionMeta } from '@proma/shared'
import { agentSessionIndicatorMapAtom } from '@/atoms/agent-atoms'
import type { SessionIndicatorStatus } from '@/atoms/agent-atoms'
import {
  activityDelegationsAtomFamily, activityDelegationLoadStateAtomFamily,
  refreshActivityDelegationsAtomFamily, activityStoppingChildIdsAtom, stopActivityChildAtom,
} from '@/atoms/activity-atoms'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { requestActivitySessionAction } from '@/lib/activity-session-actions'
import { ActivitySection } from './ActivitySection'
import { ActivityEnvironmentSection, ActivityContextSection, ActivityStatsSection, ActivityTokensSection, ActivityConnectorsSection } from './ActivitySessionInsights'
import { getActivityDelegationStatus } from './activity-panel-data'
import type { ActivityDelegationStatus } from './activity-panel-data'

const DELEGATION_LABELS: Record<ActivityDelegationStatus, string> = {
  running: '运行中', blocked: '等待处理', completed: '已完成', failed: '失败', cancelled: '已取消', interrupted: '已中断', idle: '空闲',
}

function StatusIcon({ status, animate = true }: { status: string; animate?: boolean }): React.ReactElement {
  if (status === 'completed') return <Check className="size-3.5 text-emerald-500" aria-hidden="true" />
  if (status === 'running' || status === 'in_progress') return <Loader2 className={cn('size-3.5 text-blue-500', animate && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />
  if (status === 'blocked') return <CircleAlert className="size-3.5 text-amber-500" aria-hidden="true" />
  if (status === 'failed' || status === 'error') return <CircleAlert className="size-3.5 text-destructive" aria-hidden="true" />
  if (status === 'cancelled' || status === 'interrupted') return <CircleX className="size-3.5 text-muted-foreground" aria-hidden="true" />
  return <Circle className="size-3 text-muted-foreground/50" aria-hidden="true" />
}

interface ActivityPanelViewProps {
  environmentNode?: React.ReactNode
  contextNode?: React.ReactNode
  statsNode?: React.ReactNode
  tokensNode?: React.ReactNode
  connectorsNode?: React.ReactNode
  childrenSessions: AgentSessionMeta[]
  indicators: ReadonlyMap<string, SessionIndicatorStatus>
  childrenLoading?: boolean
  childrenError?: string | null
  stoppingChildIds?: ReadonlySet<string>
  onRetryChildren?: () => void
  onOpenChild: (session: AgentSessionMeta) => void
  onStopChild: (session: AgentSessionMeta) => void
}

/** 与数据接入分离，测试和视觉验收均使用这一真实 React 组件。 */
export function ActivityPanelView({ environmentNode, contextNode, statsNode, tokensNode, connectorsNode, childrenSessions, indicators, childrenLoading, childrenError, stoppingChildIds, onRetryChildren, onOpenChild, onStopChild }: ActivityPanelViewProps): React.ReactElement {
  const [renameSession, setRenameSession] = React.useState<AgentSessionMeta | null>(null)
  const [renameTitle, setRenameTitle] = React.useState('')
  const completedChildren = childrenSessions.filter((session) => getActivityDelegationStatus(session, indicators) === 'completed').length
  return (
    <aside aria-label="会话活动" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background/40">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border/50 px-4">
        <Activity className="size-4 text-muted-foreground" aria-hidden="true" />
        <h2 className="text-sm font-medium">活动</h2>
        <span className="ml-auto text-[11px] text-muted-foreground">当前会话</span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 scrollbar-thin">
        {environmentNode}
        {contextNode}
        <ActivitySection title="子代理" count={childrenSessions.length ? `已完成 ${completedChildren} / ${childrenSessions.length}` : ''}>
          {childrenError && <div role="alert" className="mb-2 text-xs text-destructive">{childrenError}{onRetryChildren && <button type="button" className="ml-2 underline" onClick={onRetryChildren}>重试</button>}</div>}
          {childrenSessions.length > 0 ? <ul className="space-y-2">
            {childrenSessions.map((session) => {
              const status = getActivityDelegationStatus(session, indicators)
              const title = session.title || '未命名子代理'
              return <li key={session.id} className="rounded-lg border border-border/50 bg-foreground/[0.025]">
                <button type="button" aria-label={`打开子代理：${title}`} onClick={() => onOpenChild(session)} className="flex w-full items-start gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <GitBranch className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1 break-words text-[13px] leading-5">{title}</span>
                  <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
                <div className="flex justify-end px-2">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><button type="button" aria-label={`子代理操作：${title}`} className="rounded px-1.5 py-1 text-muted-foreground hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><MoreHorizontal className="size-3.5" /></button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => { setRenameSession(session); setRenameTitle(title) }}>重命名</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => requestActivitySessionAction({ action: 'star', sessionId: session.id })}>{session.starred ? '取消星标' : '添加星标'}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => requestActivitySessionAction({ action: 'pin', sessionId: session.id })}>{session.pinned ? '取消置顶' : '置顶'}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => requestActivitySessionAction({ action: 'archive', sessionId: session.id })}>{session.archived ? '取消归档' : '归档'}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => requestActivitySessionAction({ action: 'move', sessionId: session.id })}>迁移到其他项目</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem className="text-destructive" onSelect={() => requestActivitySessionAction({ action: 'delete', sessionId: session.id })}>删除会话…</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                {session.delegationGoal && <p className="line-clamp-3 break-words px-3 pb-2 text-xs leading-5 text-muted-foreground" title={session.delegationGoal}>{session.delegationGoal}</p>}
                <div className="flex items-center gap-1.5 px-3 pb-2.5 text-[11px] text-muted-foreground">
                  <StatusIcon status={status} />
                  <span>{DELEGATION_LABELS[status]}</span>
                  {session.archived && <span className="ml-1">· 已归档</span>}
                  {(status === 'running' || status === 'blocked') && <button type="button" aria-label={`停止子代理：${title}`} onClick={() => onStopChild(session)} disabled={stoppingChildIds?.has(session.id)} className="ml-auto flex items-center gap-1 rounded px-1.5 py-1 hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"><Square className="size-2.5" aria-hidden="true" />{stoppingChildIds?.has(session.id) ? '正在停止…' : '停止'}</button>}
                </div>
              </li>
            })}
          </ul> : <p className="py-2 text-xs leading-5 text-muted-foreground">{childrenLoading ? '正在加载子代理…' : childrenError ? '暂时无法读取子代理。' : '尚未创建子代理。委派后可在这里查看状态并打开子会话。'}</p>}
        </ActivitySection>
        {statsNode}
        {tokensNode}
        {connectorsNode}
      </div>
      <Dialog open={!!renameSession} onOpenChange={(open) => { if (!open) setRenameSession(null) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>重命名子代理</DialogTitle></DialogHeader>
          <form onSubmit={(event) => {
            event.preventDefault()
            if (!renameSession || !renameTitle.trim()) return
            requestActivitySessionAction({ action: 'rename', sessionId: renameSession.id, title: renameTitle.trim() })
            setRenameSession(null)
          }}>
            <Input aria-label="子代理标题" autoFocus maxLength={100} value={renameTitle} onChange={(event) => setRenameTitle(event.target.value)} />
            <DialogFooter className="mt-4"><Button type="button" variant="ghost" onClick={() => setRenameSession(null)}>取消</Button><Button type="submit" disabled={!renameTitle.trim()}>保存</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </aside>
  )
}

export function ActivityPanel({ sessionId, onOpenChild }: { sessionId: string; onOpenChild: (session: AgentSessionMeta) => void }): React.ReactElement {
  const childrenSessions = useAtomValue(activityDelegationsAtomFamily(sessionId))
  const indicators = useAtomValue(agentSessionIndicatorMapAtom)
  const childrenLoadState = useAtomValue(activityDelegationLoadStateAtomFamily(sessionId))
  const stoppingChildIds = useAtomValue(activityStoppingChildIdsAtom)
  const refreshChildren = useSetAtom(refreshActivityDelegationsAtomFamily(sessionId))
  const stopChild = useSetAtom(stopActivityChildAtom)
  // 补读生命周期由 RightSidePanel 承接，避免分屏中重复发起请求。
  const onStopChild = React.useCallback((session: AgentSessionMeta) => {
    void stopChild(session.id).catch((error: unknown) => {
      toast.error(error instanceof Error ? error.message : '停止子代理失败')
    })
  }, [stopChild])
  return <ActivityPanelView childrenSessions={childrenSessions} indicators={indicators}
    environmentNode={<ActivityEnvironmentSection sessionId={sessionId} />}
    contextNode={<ActivityContextSection sessionId={sessionId} />}
    statsNode={<ActivityStatsSection sessionId={sessionId} />}
    tokensNode={<ActivityTokensSection sessionId={sessionId} />}
    connectorsNode={<ActivityConnectorsSection sessionId={sessionId} />}
    childrenLoading={childrenLoadState.loading} childrenError={childrenLoadState.error} stoppingChildIds={stoppingChildIds}
    onRetryChildren={() => { void refreshChildren() }} onOpenChild={onOpenChild} onStopChild={onStopChild} />
}
