import * as React from 'react'
import { ExternalLink, FileText, RefreshCw, Send } from 'lucide-react'
import { useAtomValue } from 'jotai'
import { toast } from 'sonner'
import { agentSessionsAtom } from '@/atoms/agent-atoms'
import { useOpenSession } from '@/hooks/useOpenSession'
import { Button } from '@/components/ui/button'
import type { AgentBridgeTask, ChatMessage, PromaPermissionMode, SubmitAgentBridgeTaskInput } from '@proma/shared'

interface AgentBridgePanelProps { conversationId: string }
const permissionLabels: Record<PromaPermissionMode, string> = { plan: '只读计划', bypassPermissions: '完全执行' }
function getTaskLabel(task: AgentBridgeTask): string { return task.status === 'failed' ? `${task.error ?? '任务失败'}` : task.result?.summary ?? '等待 Agent 返回结果…' }

export function AgentBridgePanel({ conversationId }: AgentBridgePanelProps): React.ReactElement {
  const sessions = useAtomValue(agentSessionsAtom)
  const openSession = useOpenSession()
  const [taskText, setTaskText] = React.useState('')
  const [targetSessionId, setTargetSessionId] = React.useState('')
  const [permissionMode, setPermissionMode] = React.useState<PromaPermissionMode>('plan')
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
  React.useEffect(() => { if (!targetSessionId && sessions[0]) setTargetSessionId(sessions[0].id) }, [sessions, targetSessionId])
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
  return <div className="border-b bg-muted/20 px-3 py-2 space-y-2">
    <div className="flex items-center justify-between gap-2"><div className="text-xs font-medium">发送到 Agent 主会话</div><Button variant="ghost" size="icon" className="size-6" onClick={() => void load(true)} title="刷新任务状态"><RefreshCw className="size-3.5" /></Button></div>
    {loadError && <div className="text-[11px] text-destructive">{loadError}</div>}
    <textarea value={taskText} onChange={(event) => setTaskText(event.target.value)} placeholder="描述要交给 Agent 主会话执行的任务…" rows={2} className="w-full resize-none rounded-md border bg-background px-2 py-1.5 text-xs outline-none focus:ring-1 focus:ring-ring" />
    <div className="rounded-md bg-muted/40 px-2 py-1 text-[11px] text-muted-foreground">将引用侧边聊天最近 {Math.min(messages.length, 6)} 条消息；权限：{permissionLabels[permissionMode]}</div>
    <div className="grid grid-cols-2 gap-2"><select value={targetSessionId} onChange={(event) => setTargetSessionId(event.target.value)} className="h-8 min-w-0 rounded-md border bg-background px-2 text-xs"><option value="">选择 Agent 会话</option>{sessions.map((session) => <option key={session.id} value={session.id}>{session.title || session.id}</option>)}</select><select value={permissionMode} onChange={(event) => setPermissionMode(event.target.value as PromaPermissionMode)} className="h-8 min-w-0 rounded-md border bg-background px-2 text-xs">{Object.entries(permissionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
    <div className="flex justify-end"><Button size="sm" className="h-7 text-xs" disabled={!canSend} onClick={() => void submit()}><Send className="mr-1.5 size-3.5" />提交任务</Button></div>
    {tasks.slice(0, 3).map((task) => <div key={task.id} className="rounded-md border bg-background px-2 py-1.5 text-xs space-y-1.5"><div className="flex items-center justify-between gap-2"><span className="font-medium">{task.status === 'completed' ? '已完成' : task.status === 'running' ? '执行中' : task.status === 'queued' ? '排队中' : task.status === 'failed' ? '失败' : '已提交'}</span><span className="text-muted-foreground">{new Date(task.updatedAt).toLocaleTimeString()}</span></div><div className="line-clamp-2 text-muted-foreground">{getTaskLabel(task)}</div><div className="flex flex-wrap gap-1"><Button variant="ghost" size="sm" className="h-6 px-1.5 text-[11px]" onClick={() => openSession('agent', task.targetSessionId, sessions.find((session) => session.id === task.targetSessionId)?.title ?? 'Agent 会话')}><ExternalLink className="mr-1 size-3" />打开主会话</Button>{task.result?.generatedFiles.map((file) => <Button key={file} variant="ghost" size="sm" className="h-6 max-w-[180px] truncate px-1.5 text-[11px]" onClick={() => void window.electronAPI.openFile(file)} title={file}><FileText className="mr-1 size-3 shrink-0" />{file}</Button>)}{task.status === 'failed' && <Button variant="outline" size="sm" className="h-6 px-1.5 text-[11px]" disabled={retryingTaskIds.has(task.id)} onClick={() => void retry(task.id)}>{retryingTaskIds.has(task.id) ? '重试中…' : '重试'}</Button>}{task.status === 'completed' && <Button variant="outline" size="sm" className="h-6 px-1.5 text-[11px]" onClick={() => { setTargetSessionId(task.targetSessionId); setTaskText('请继续处理上一个桥接任务，并说明新的进展。') }}>继续对话</Button>}</div></div>)}
  </div>
}
