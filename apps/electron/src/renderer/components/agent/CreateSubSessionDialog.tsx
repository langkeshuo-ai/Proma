/**
 * CreateSubSessionDialog - 手动创建依附主会话的协作子会话对话框
 *
 * 在会话消息上右击时唤起；提交后经 window.electronAPI.createDelegationSession
 * 创建委派子会话（parentSessionId + sourceDelegationId 关联），复用侧栏既有的
 * 父子会话树展示。对话框结构照抄 MoveSessionDialog，模型选择复用 ModelSelector
 * （用法对齐 AutomationFormView 中「选择模型」的受控模式）。
 */

import * as React from 'react'
import { toast } from 'sonner'
import { useAtomValue } from 'jotai'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { ModelSelector } from '@/components/chat/ModelSelector'
import { agentChannelIdAtom, agentModelIdAtom } from '@/atoms/agent-atoms'
import type {
  AgentThinkingLevel,
  CreateManualDelegationInput,
  CreateManualDelegationResult,
  PromaPermissionMode,
} from '@proma/shared'

interface CreateSubSessionDialogProps {
  open: boolean
  onOpenChange(open: boolean): void
  /** 父 Agent 会话 ID（右击消息所在会话），子会话将依附该会话 */
  parentSessionId: string
  /** 任务描述预填文本（通常为右击消息的内容） */
  defaultTask: string
  /** 创建成功回调，返回新子会话 ID */
  onCreated?(childSessionId: string): void
}

/** 思考强度档位与中文标签（packages/shared AgentThinkingLevel） */
const THINKING_LEVELS: readonly AgentThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const THINKING_LEVEL_LABELS: Record<AgentThinkingLevel, string> = {
  off: '关闭',
  minimal: '最低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最高',
}

/** 手动委派固定角色，与 delegate_agent 工具的语义对齐 */
const MANUAL_DELEGATION_ROLE = 'implement' as const

export function CreateSubSessionDialog({
  open,
  onOpenChange,
  parentSessionId,
  defaultTask,
  onCreated,
}: CreateSubSessionDialogProps): React.ReactElement {
  // 默认模型/渠道取全局 Agent 会话当前设置
  const defaultModelId = useAtomValue(agentModelIdAtom)
  const defaultChannelId = useAtomValue(agentChannelIdAtom)

  const [task, setTask] = React.useState(defaultTask)
  const [selectedModel, setSelectedModel] = React.useState<{ channelId: string; modelId: string } | null>(null)
  const [thinkingLevel, setThinkingLevel] = React.useState<AgentThinkingLevel>('high')
  const [readonlyMode, setReadonlyMode] = React.useState(false)
  const [creating, setCreating] = React.useState(false)

  // 每次打开时重置表单，预填本次右击携带的任务描述与当前全局模型
  React.useEffect(() => {
    if (!open) return
    setTask(defaultTask)
    setThinkingLevel('high')
    setReadonlyMode(false)
    setCreating(false)
    setSelectedModel(
      defaultModelId && defaultChannelId
        ? { channelId: defaultChannelId, modelId: defaultModelId }
        : null,
    )
  }, [open, defaultTask, defaultModelId, defaultChannelId])

  const canSubmit = task.trim().length > 0 && !creating

  const handleConfirm = async (): Promise<void> => {
    const trimmedTask = task.trim()
    if (!trimmedTask || creating) return

    setCreating(true)
    try {
      const permissionMode: PromaPermissionMode = readonlyMode ? 'plan' : 'bypassPermissions'
      const input: CreateManualDelegationInput = {
        parentSessionId,
        task: trimmedTask,
        channelId: selectedModel?.channelId,
        modelId: selectedModel?.modelId,
        thinkingLevel,
        permissionMode,
        role: MANUAL_DELEGATION_ROLE,
      }
      const result: CreateManualDelegationResult = await window.electronAPI.createDelegationSession(input)
      toast.success('已创建子会话', {
        description: `角色：${MANUAL_DELEGATION_ROLE}，可在侧栏父会话下查看`,
      })
      onCreated?.(result.childSessionId)
      onOpenChange(false)
    } catch (error) {
      console.error('[创建子会话] 创建失败:', error)
      const message = error instanceof Error ? error.message : '未知错误'
      toast.error('创建子会话失败', { description: message })
      setCreating(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>创建协作子会话</DialogTitle>
          <DialogDescription>
            新子会话将依附当前主会话并行工作，可在侧栏父会话下展开查看。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          {/* 任务描述 */}
          <div className="flex flex-col gap-2">
            <Label htmlFor="create-subsession-task">任务描述</Label>
            <Textarea
              id="create-subsession-task"
              value={task}
              onChange={(e) => setTask(e.target.value)}
              placeholder="描述子会话要完成的任务…"
              rows={4}
              maxLength={5000}
            />
          </div>

          {/* 模型选择 */}
          <div className="flex flex-col gap-2">
            <Label>选择模型</Label>
            <ModelSelector
              externalSelectedModel={selectedModel}
              showChannelInTrigger
              onModelSelect={(opt) => setSelectedModel({ channelId: opt.channelId, modelId: opt.modelId })}
            />
          </div>

          {/* 思考强度 */}
          <div className="flex flex-col gap-2">
            <Label>思考强度</Label>
            <Select value={thinkingLevel} onValueChange={(value) => setThinkingLevel(value as AgentThinkingLevel)}>
              <SelectTrigger>
                <SelectValue placeholder="选择思考强度" />
              </SelectTrigger>
              <SelectContent>
                {THINKING_LEVELS.map((level) => (
                  <SelectItem key={level} value={level}>
                    {THINKING_LEVEL_LABELS[level]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* 只读开关 */}
          <div className="flex items-center justify-between gap-4">
            <div className="flex flex-col">
              <Label htmlFor="create-subsession-readonly">只读模式</Label>
              <span className="text-xs text-muted-foreground">
                开启后子会话仅规划不执行（plan 模式），关闭则直接执行。
              </span>
            </div>
            <Switch
              id="create-subsession-readonly"
              checked={readonlyMode}
              onCheckedChange={setReadonlyMode}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={creating}>
            取消
          </Button>
          <Button onClick={handleConfirm} disabled={!canSubmit}>
            {creating ? '创建中...' : '创建子会话'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
