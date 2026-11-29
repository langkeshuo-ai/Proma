import * as React from 'react'
import { ChevronDown, ChevronRight, ExternalLink, FileText, RefreshCw, Send } from 'lucide-react'
import { useAtomValue } from 'jotai'
import { toast } from 'sonner'
import { agentSessionsAtom } from '@/atoms/agent-atoms'
import { useOpenSession } from '@/hooks/useOpenSession'
import { Button } from '@/components/ui/button'
import { resolveAgentBridgeTarget } from '@/lib/agent-bridge-target'
import { PROMA_PERMISSION_MODE_CONFIG } from '@proma/shared'
import type { AgentBridgeTask, ChatMessage, SubmitAgentBridgeTaskInput } from '@proma/shared'

interface AgentBridgePanelProps {
  conversationId: string
  /** 承载侧边聊天的 Agent 会话；桥接目标默认就是它，不需要用户再选。 */
  parentSessionId: string
}

/** 一次桥接最多引用的侧边聊天消息条数。 */
const QUOTE_LIMIT = 6

function getTaskLabel(task: AgentBridgeTask): string {
  return task.status === 'failed' ? `${task.error ?? '任务失败'}` : task.result?.summary ?? '等待 Agent 返回结果…'
}

function getTaskStatusLabel(task: AgentBridgeTask): string {
  if (task.status === 'completed') return '已完成'
  if (task.status === 'running') return '执行中'
  if (task.status === 'queued') return '排队中'
  if (task.status === 'failed') return '失败'
  return '已提交'
}

export function AgentBridgePanel({ conversationId, parentSessionId }: AgentBridgePanelProps): React.ReactElement {
  const sessions = useAtomValue(agentSessionsAtom)
  const openSession = useOpenSession()
  const [taskText, setTaskText] = React.useState('')
  const [preferredTargetId, setPreferredTargetId] = React.useState<string | null>(null)
  const [expanded, setExpanded] = React.useState(false)
  const [messages, setMessages] = React.useState<ChatMessage[]>([])
  const [tasks, setTasks] = React.useState<AgentBridgeTask[]>([])
  const [sending, setSending] = React.useState(false)
  const [retryingTaskIds, setRetryingTaskIds] = React.useState<Set<string>>(() => new Set())
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const mountedRef = React.useRef(false)
  const expandedRef = React.useRef(false)
  const sendingRef = React.useRef(false)
  const retryingTaskIdsRef = React.useRef<Set<string>>(new Set())
  const taskLoadSequenceRef = React.useRef(0)
  const messageLoadSequenceRef = React.useRef(0)

  const target = React.useMemo(
    () => resolveAgentBridgeTarget(sessions, parentSessionId, preferredTargetId),
    [sessions, parentSessionId, preferredTargetId],
  )
  const targetSessionId = target.targetSessionId
  const targetSession = target.candidates.find((session) => session.id === targetSessionId)
  const permissionLabel = PROMA_PERMISSION_MODE_CONFIG[target.permissionMode].label

  const loadTasks = React.useCallback(async (): Promise<void> => {
    const sequence = ++taskLoadSequenceRef.current
    try {
      const bridgeTasks = await window.electronAPI.listAgentBridgeTasks({ sourceConversationId: conversationId })
      if (!mountedRef.current || sequence !== taskLoadSequenceRef.current) return
      setTasks(bridgeTasks)
      setLoadError(null)
    } catch {
      if (!mountedRef.current || sequence !== taskLoadSequenceRef.current) return
      setLoadError('任务状态刷新失败，请稍后重试。')
    }
  }, [conversationId])

  const loadMessages = React.useCallback(async (): Promise<ChatMessage[]> => {
    const sequence = ++messageLoadSequenceRef.current
    try {
      const conversationMessages = await window.electronAPI.getConversationMessages(conversationId)
      if (!mountedRef.current || sequence !== messageLoadSequenceRef.current) return conversationMessages
      setMessages(conversationMessages)
      return conversationMessages
    } catch {
      if (!mountedRef.current || sequence !== messageLoadSequenceRef.current) return []
      setLoadError('侧边聊天消息加载失败，请稍后重试。')
      return []
    }
  }, [conversationId])

  const load = React.useCallback(async (includeMessages = true): Promise<void> => {
    if (includeMessages) {
      await Promise.all([loadMessages(), loadTasks()])
      return
    }
    await loadTasks()
  }, [loadMessages, loadTasks])

  React.useEffect(() => {
    mountedRef.current = true
    void load(true)
    // 任务状态始终轮询；引用条数只在面板展开时刷新，避免为折叠态反复读聊天记录。
    const timer = window.setInterval(() => {
      void loadTasks()
      if (expandedRef.current) void loadMessages()
    }, 2000)
    return () => {
      mountedRef.current = false
      taskLoadSequenceRef.current += 1
      messageLoadSequenceRef.current += 1
      window.clearInterval(timer)
    }
  }, [load, loadMessages, loadTasks])

  React.useEffect(() => {
    expandedRef.current = expanded
    if (expanded) void loadMessages()
  }, [expanded, loadMessages])

  // 切换承载会话时回到默认目标，避免沿用上一个会话里的手动选择。
  React.useEffect(() => {
    setPreferredTargetId(null)
  }, [parentSessionId])

  const canSend = taskText.trim().length > 0 && targetSessionId.length > 0 && !sending

  const submit = async (): Promise<void> => {
    if (!canSend || sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    try {
      // 引用必须取自提交时刻的侧边聊天，而不是面板首次挂载时的快照。
      const freshMessages = await loadMessages()
      const latestUserMessage = [...freshMessages].reverse().find((message) => message.role === 'user')
      const input: SubmitAgentBridgeTaskInput = {
        sourceConversationId: conversationId,
        sourceMessageId: latestUserMessage?.id ?? `side-chat-${Date.now()}`,
        targetSessionId,
        task: taskText.trim(),
        quotes: freshMessages.slice(-QUOTE_LIMIT).map((message) => ({
          messageId: message.id,
          role: message.role === 'user' ? 'user' as const : 'assistant' as const,
          content: message.content,
        })),
        // 提交时把界面上显示的权限一并交给主进程，避免显示与执行不一致。
        permissionMode: target.permissionMode,
      }
      await window.electronAPI.submitAgentBridgeTask(input)
      setTaskText('')
      await load(true)
      toast.success('已提交到 Agent 主会话')
    } catch (error) {
      toast.error('提交 Agent 任务失败', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  const retry = async (taskId: string): Promise<void> => {
    if (retryingTaskIdsRef.current.has(taskId)) return
    retryingTaskIdsRef.current.add(taskId)
    setRetryingTaskIds(new Set(retryingTaskIdsRef.current))
    try {
      await window.electronAPI.retryAgentBridgeTask({ taskId })
      await load(false)
      toast.success('已重新排队')
    } catch (error) {
      toast.error('重试失败', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      retryingTaskIdsRef.current.delete(taskId)
      setRetryingTaskIds(new Set(retryingTaskIdsRef.current))
    }
  }

  const activeTasks = tasks.filter((task) => task.status === 'submitted' || task.status === 'queued' || task.status === 'running')
  const firstActiveTask = activeTasks[0]
  const latestTask = tasks[0]
  const headerSummary = firstActiveTask
    ? `${getTaskStatusLabel(firstActiveTask)}${activeTasks.length > 1 ? ` · ${activeTasks.length} 个任务` : ''}`
    : latestTask
      ? getTaskStatusLabel(latestTask)
      : '可选'

  return <div className="border-b bg-muted/20">
    <button
      type="button"
      aria-expanded={expanded}
      onClick={() => setExpanded((value) => !value)}
      className="flex w-full items-center gap-2 px-3 py-2 text-left"
      title={expanded ? '收起桥接表单' : '需要 Agent 动手时再展开；侧边聊天本身不受影响'}
    >
      {expanded ? <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />}
      <span className="text-xs font-medium">发送到 Agent 主会话</span>
      <span className="ml-auto shrink-0 truncate text-[11px] text-muted-foreground">{headerSummary}</span>
    </button>
    {expanded && <div className="space-y-2 px-3 pb-2">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-[11px] text-muted-foreground">目标会话：{targetSession?.title || targetSessionId || '暂无可用会话'}</span>
        <Button variant="ghost" size="icon" className="size-6 shrink-0" onClick={() => void load(true)} title="刷新任务状态"><RefreshCw className="size-3.5" /></Button>
      </div>
      {loadError && <div className="text-[11px] text-destructive">{loadError}</div>}
      <textarea value={taskText} onChange={(event) => setTaskText(event.target.value)} placeholder="描述要交给 Agent 主会话执行的任务…" rows={2} className="w-full resize-none rounded-md border bg-background px-2 py-1.5 text-xs outline-none focus:ring-1 focus:ring-ring" />
      <div className="rounded-md bg-muted/40 px-2 py-1 text-[11px] text-muted-foreground">将引用侧边聊天最近 {Math.min(messages.length, QUOTE_LIMIT)} 条消息；权限跟随目标会话：{permissionLabel}</div>
      {target.candidates.length > 1 && <select value={targetSessionId} onChange={(event) => setPreferredTargetId(event.target.value)} aria-label="桥接目标会话" className="h-8 w-full min-w-0 rounded-md border bg-background px-2 text-xs">{target.candidates.map((session) => <option key={session.id} value={session.id}>{session.title || session.id}</option>)}</select>}
      <div className="flex justify-end"><Button size="sm" className="h-7 text-xs" disabled={!canSend} onClick={() => void submit()}><Send className="mr-1.5 size-3.5" />提交任务</Button></div>
      {tasks.slice(0, 3).map((task) => <div key={task.id} className="rounded-md border bg-background px-2 py-1.5 text-xs space-y-1.5"><div className="flex items-center justify-between gap-2"><span className="font-medium">{getTaskStatusLabel(task)}</span><span className="text-muted-foreground">{new Date(task.updatedAt).toLocaleTimeString()}</span></div><div className="line-clamp-2 text-muted-foreground">{getTaskLabel(task)}</div><div className="flex flex-wrap gap-1"><Button variant="ghost" size="sm" className="h-6 px-1.5 text-[11px]" onClick={() => openSession('agent', task.targetSessionId, sessions.find((session) => session.id === task.targetSessionId)?.title ?? 'Agent 会话')}><ExternalLink className="mr-1 size-3" />打开主会话</Button>{task.result?.generatedFiles.map((file) => <Button key={file} variant="ghost" size="sm" className="h-6 max-w-[180px] truncate px-1.5 text-[11px]" onClick={() => void window.electronAPI.openFile(file)} title={file}><FileText className="mr-1 size-3 shrink-0" />{file}</Button>)}{task.status === 'failed' && <Button variant="outline" size="sm" className="h-6 px-1.5 text-[11px]" disabled={retryingTaskIds.has(task.id)} onClick={() => void retry(task.id)}>{retryingTaskIds.has(task.id) ? '重试中…' : '重试'}</Button>}{task.status === 'completed' && <Button variant="outline" size="sm" className="h-6 px-1.5 text-[11px]" onClick={() => { setPreferredTargetId(task.targetSessionId); setTaskText('请继续处理上一个桥接任务，并说明新的进展。') }}>继续对话</Button>}</div></div>)}
    </div>}
  </div>
}
