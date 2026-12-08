/**
 * SessionHandoff 工具结果卡片
 *
 * 展示独立主会话交接状态，并提供打开新会话的入口。
 * 这里只处理普通主会话；不渲染协作子代理的父子关系。
 */

import * as React from 'react'
import { useAtomValue } from 'jotai'
import { ArrowUpRight, CheckCircle2, CircleDashed, XCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useOpenSession } from '@/hooks/useOpenSession'
import { agentSessionMetaAtomFamily } from '@/atoms/agent-atoms'

import {
  parseSessionHandoffResult,
  sessionHandoffStatusLabel as statusLabel,
  type ParsedSessionHandoffResult,
} from './session-handoff-result-parse'

export { parseSessionHandoffResult, type ParsedSessionHandoffResult } from './session-handoff-result-parse'

export function SessionHandoffCollapsedSummary({ handoff }: { handoff: ParsedSessionHandoffResult }): React.ReactElement {
  const liveMeta = useAtomValue(agentSessionMetaAtomFamily(handoff.sessionId))
  const status = liveMeta?.handoffStatus ?? handoff.status
  return (
    <>
      <span className="shrink-0 text-muted-foreground/35">·</span>
      <span className="min-w-0 truncate text-[14px] font-medium text-foreground/75">{handoff.title}</span>
      <span
        className={cn(
          'shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium',
          status === 'failed'
            ? 'bg-destructive/10 text-destructive'
            : status === 'running' || status === 'completed'
              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
              : 'bg-muted/50 text-muted-foreground/75',
        )}
      >
        {statusLabel(status)}
      </span>
      {handoff.reused && <span className="shrink-0 text-[11px] text-muted-foreground/55">复用</span>}
    </>
  )
}

export function SessionHandoffResultRenderer({ result, isError }: { result: string; isError: boolean }): React.ReactElement {
  const openSession = useOpenSession()
  const handoff = parseSessionHandoffResult(result)
  const liveMeta = useAtomValue(agentSessionMetaAtomFamily(handoff?.sessionId ?? ''))
  const liveStatus = liveMeta?.handoffStatus

  if (!handoff) {
    return (
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-2 text-[12px] leading-relaxed text-muted-foreground">
        {result}
      </pre>
    )
  }

  const status = liveStatus ?? handoff.status
  const StatusIcon = status === 'failed'
    ? XCircle
    : status === 'running' || status === 'completed'
      ? CheckCircle2
      : CircleDashed

  return (
    <div className="rounded-lg border border-border/60 bg-muted/20 p-3">
      <div className="flex items-start gap-2">
        <StatusIcon
          className={cn(
            'mt-0.5 size-4 shrink-0',
            status === 'failed'
              ? 'text-destructive'
              : status === 'running' || status === 'completed'
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-muted-foreground',
          )}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-medium text-foreground/85">{handoff.title}</span>
            <span
              className={cn(
                'rounded-full px-1.5 py-0.5 text-[11px] font-medium',
                status === 'failed'
                  ? 'bg-destructive/10 text-destructive'
                  : status === 'running' || status === 'completed'
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : 'bg-muted/60 text-muted-foreground',
              )}
            >
              {statusLabel(status)}
            </span>
          </div>
          {handoff.note && (
            <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground/75">{handoff.note}</p>
          )}
          {handoff.error && (
            <p className="mt-1 text-[12px] leading-relaxed text-destructive/80">{handoff.error}</p>
          )}
          {handoff.handoffDocumentPath && (
            <p className="mt-1 break-all text-[11px] text-muted-foreground/55">
              交接文档：{handoff.handoffDocumentPath}
            </p>
          )}
          <button
            type="button"
            className="mt-2 inline-flex items-center gap-1 rounded-md border border-border/70 bg-background px-2 py-1 text-[12px] font-medium text-foreground/80 transition-colors hover:bg-muted/60"
            onClick={() => openSession('agent', handoff.sessionId, handoff.title)}
          >
            打开新会话
            <ArrowUpRight className="size-3.5" />
          </button>
        </div>
      </div>
      {isError && (
        <p className="mt-2 text-[11px] text-muted-foreground/55">工具标记为错误；请以上方状态与错误信息为准。</p>
      )}
    </div>
  )
}
