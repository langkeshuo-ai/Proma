import * as React from 'react'
import { ChevronDown, ChevronRight, ExternalLink, FileText, RefreshCw, Send } from 'lucide-react'
import { useAtomValue } from 'jotai'
import { toast } from 'sonner'
import { agentSessionsAtom } from '@/atoms/agent-atoms'
import { useOpenSession } from '@/hooks/useOpenSession'
import { Button } from '@/components/ui/button'
import type { AgentBridgeTask, ChatMessage, PromaPermissionMode, SubmitAgentBridgeTaskInput } from '@proma/shared'

interface AgentBridgePanelProps {
  conversationId: string
  /** 承接任务的主会话；固定为侧边聊天所属的 Agent 会话，不再让用户挑选。 */
  targetSessionId: string
  /** 权限模式继承主会话当前设置，避免在侧边聊天里再问一次。 */
  permissionMode: PromaPermissionMode
}
const permissionLabels: Record<PromaPermissionMode, string> = { plan: '只读计划', bypassPermissions: '完全执行' }
function getTaskLabel(task: AgentBridgeTask): string { return task.status === 'failed' ? `${task.error ?? '任务失败'}` : task.result?.summary ?? '等待 Agent 返回结果…' }

export function AgentBridgePanel({ conversationId, targetSessionId, permissionMode }: AgentBridgePanelProps): React.ReactElement {
  const sessions = useAtomValue(agentSessionsAtom)
  const openSession = useOpenSession()
  const [expanded, setExpanded] = React.useState(false)
  const [taskText, setTaskText] = React.useState('')
  const [messages, setMessages] = React.useState<ChatMessage[]>([])
  const [tasks, setTasks] = React.useState<AgentBridgeTask[]>([])
  const [sending, setSending] = React.useState(false)
  const [retryingTaskIds, setRetryingTaskIds] = React.useState<Set<string>>(() => new Set())
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const mountedRef = React.useRef(false)
  const sendingRef = React.useRef(false)
  const retryingTaskIdsRef = React.useRef<Set<string>>(new Set())
  const taskLoadSequenceRef = React.useRef(0)
  const messageLoadSequenceRef = React.useRef(0)
  const loadTasks = React.useCallback(async (): Promise<void> => {
    const sequence = ++taskLoadSequenceRef.current
    try {
      const bridgeTasks = await window.electronAPI.listAgentBridgeTasks({ sourceConversationId: conversationId })
      if (!mountedRef.current || sequence !== taskLoadSequenceRef.current) return
      setTasks(bridgeTasks); setLoadError(null)
    } catch {
      if (!mountedRef.current || sequence !== taskLoadSequenceRef.current) return
      setLoadError('任务状态刷新失败，请稍后重试。')
    }
  }, [conversationId])
  const loadMessages = React.useCallback(async (): Promise<void> => {
    const sequence = ++messageLoadSequenceRef.current
    try {
      const conversationMessages = await window.electronAPI.getConversationMessages(conversationId)
      if (!mountedRef.current || sequence !== messageLoadSequenceRef.current) return
      setMessages(conversationMessages)
    } catch {
      if (!mountedRef.current || sequence !== messageLoadSequenceRef.current) return
      setLoadError('侧边聊天消息加载失败，请稍后重试。')
    }
  }, [conversationId])
  const load = React.useCallback(async (includeMessages = true): Promise<void> => {
    if (includeMessages) { await Promise.all([loadMessages(), loadTasks()]); return }
    await loadTasks()
  }, [loadMessages, loadTasks])
  React.useEffect(() => {
    mountedRef.current = true
    void load(true)
    const timer = window.setInterval(() => void load(false), 2000)
    return () => { mountedRef.current = false; taskLoadSequenceRef.current += 1; messageLoadSequenceRef.current += 1; window.clearInterval(timer) }
  }, [load])
  const latestUserMessage = [...messages].reverse().find((message) => message.role === 'user')
  const canSend = taskText.trim().length > 0 && targetSessionId.length > 0 && !sending
  const submit = async (): Promise<void> => {
    if (!canSend || sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    const input: SubmitAgentBridgeTaskInput = {
      sourceConversationId: conversationId, sourceMessageId: latestUserMessage?.id ?? `side-chat-${Date.now()}`, targetSessionId,
      task: taskText.trim(), quotes: messages.slice(-6).map((message) => ({ messageId: message.id, role: message.role === 'user' ? 'user' as const : 'assistant' as const, content: message.content })), permissionMode,
    }
    try { await window.electronAPI.submitAgentBridgeTask(input); setTaskText(''); await load(true); toast.success('已提交到 Agent 主会话') }
    catch (error) { toast.error('提交 Agent 任务失败', { description: error instanceof Error ? error.message : String(error) }) }
    finally { sendingRef.current = false; setSending(false) }
  }
  const retry = async (taskId: string): Promise<void> => {
    if (retryingTaskIdsRef.current.has(taskId)) return
    retryingTaskIdsRef.current.add(taskId)
    setRetryingTaskIds(new Set(retryingTaskIdsRef.current))
    try { await window.electronAPI.retryAgentBridgeTask({ taskId }); await load(false); toast.success('已重新排队') }
    catch (error) { toast.error('重试失败', { description: error instanceof Error ? error.message : String(error) }) }
    finally {
      retryingTaskIdsRef.current.delete(taskId)
      setRetryingTaskIds(new Set(retryingTaskIdsRef.current))
    }
  }
  const targetSession = sessions.find((session) => session.id === targetSessionId)
  const quoteCount = Math.min(messages.length, 6)
  return <div className="border-b bg-muted/20">
    <div className="flex items-center gap-1 px-2 py-1">
      <button
        type="button"
        onClick={() => setExpanded((previous) => !previous)}
        aria-expanded={expanded}
        className="flex min-w-0 flex-1 items-center gap-1 rounded px-1 py-0.5 text-left text-[11px] text-muted-foreground transition-colors hover:text-foreground"
      >
        {expanded ? <ChevronDown className="size-3 shrink-0" /> : <ChevronRight className="size-3 shrink-0" />}
        <span className="truncate">交给主会话执行</span>
        {tasks.length > 0 && <span className="shrink-0 tabular-nums text-muted-foreground/70">({tasks.length})</span>}
      </button>
      <Button variant="ghost" size="icon" className="size-6 shrink-0" onClick={() => void load(true)} title="刷新任务状态"><RefreshCw className="size-3" /></Button>
    </div>
    {expanded && <div className="space-y-2 px-3 pb-2">
      {loadError && <div className="text-[11px] text-destructive">{loadError}</div>}
      <textarea value={taskText} onChange={(event) => setTaskText(event.target.value)} placeholder="描述要交给主会话执行的任务…" rows={2} className="w-full resize-none rounded-md border bg-background px-2 py-1.5 text-xs outline-none focus:ring-1 focus:ring-ring" />
      <div className="text-[11px] text-muted-foreground">引用最近 {quoteCount} 条消息 · 权限继承主会话（{permissionLabels[permissionMode]}）{targetSession ? ` · 目标：${targetSession.title || targetSession.id}` : ''}</div>
      <div className="flex justify-end"><Button size="sm" className="h-7 text-xs" disabled={!canSend} onClick={() => void submit()}><Send className="mr-1.5 size-3.5" />提交任务</Button></div>
    </div>}
    {tasks.slice(0, 3).map((task) => <div key={task.id} className="rounded-md border bg-background px-2 py-1.5 text-xs space-y-1.5"><div className="flex items-center justify-between gap-2"><span className="font-medium">{task.status === 'completed' ? '已完成' : task.status === 'running' ? '执行中' : task.status === 'queued' ? '排队中' : task.status === 'failed' ? '失败' : '已提交'}</span><span className="text-muted-foreground">{new Date(task.updatedAt).toLocaleTimeString()}</span></div><div className="line-clamp-2 text-muted-foreground">{getTaskLabel(task)}</div><div className="flex flex-wrap gap-1"><Button variant="ghost" size="sm" className="h-6 px-1.5 text-[11px]" onClick={() => openSession('agent', task.targetSessionId, sessions.find((session) => session.id === task.targetSessionId)?.title ?? 'Agent 会话')}><ExternalLink className="mr-1 size-3" />打开主会话</Button>{task.result?.generatedFiles.map((file) => <Button key={file} variant="ghost" size="sm" className="h-6 max-w-[180px] truncate px-1.5 text-[11px]" onClick={() => void window.electronAPI.openFile(file)} title={file}><FileText className="mr-1 size-3 shrink-0" />{file}</Button>)}{task.status === 'failed' && <Button variant="outline" size="sm" className="h-6 px-1.5 text-[11px]" disabled={retryingTaskIds.has(task.id)} onClick={() => void retry(task.id)}>{retryingTaskIds.has(task.id) ? '重试中…' : '重试'}</Button>}{task.status === 'completed' && <Button variant="outline" size="sm" className="h-6 px-1.5 text-[11px]" onClick={() => setTaskText('请继续处理上一个桥接任务，并说明新的进展。')}>继续对话</Button>}</div></div>)}
  </div>
}
