import * as React from 'react'
import { Loader2, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import type { PromptEnhancementInput } from '@proma/shared'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { RichTextInputHandle } from './rich-text-input'
import { inputToolbarButtonClass } from './input-toolbar-styles'

interface PromptEnhanceButtonProps {
  kind: PromptEnhancementInput['kind']
  model: Pick<PromptEnhancementInput, 'channelId' | 'modelId'> | null
  editorRef: React.RefObject<RichTextInputHandle | null>
  getDraftVersion: () => number
  getContext: () => string
  onApply: (text: string) => void
  disabled: boolean
}

/** 在各输入框的固定区挂载；调用方用会话 ID 作为 key。 */
export function PromptEnhanceButton({ kind, model, editorRef, getDraftVersion, getContext, onApply, disabled }: PromptEnhanceButtonProps): React.ReactElement {
  const [busy, setBusy] = React.useState(false)
  const activeRequest = React.useRef<symbol | null>(null)
  const availabilityRevision = React.useRef(0)
  const channelId = model?.channelId
  const modelId = model?.modelId

  React.useLayoutEffect(() => () => { activeRequest.current = null }, [])
  React.useLayoutEffect(() => { availabilityRevision.current += 1 }, [channelId, modelId, disabled])

  const enhance = async (): Promise<void> => {
    const editor = editorRef.current
    if (activeRequest.current || disabled || !channelId || !modelId || !editor) return
    const content = editor.getMarkdown()
    if (!content.trim()) return
    const revision = editor.getDraftRevision()
    const draftVersion = getDraftVersion()
    const requestRevision = availabilityRevision.current
    const request = Symbol()
    activeRequest.current = request
    setBusy(true)

    const canApply = (): boolean => activeRequest.current === request
      && editorRef.current === editor
      && availabilityRevision.current === requestRevision
      && editor.getDraftRevision() === revision
      && getDraftVersion() === draftVersion

    try {
      const text = await window.electronAPI.enhancePrompt({ kind, channelId, modelId, content, conversationContext: getContext() })
      if (canApply() && editor.getMarkdown() === content) onApply(text)
    } catch (error) {
      if (canApply()) {
        const message = error instanceof Error ? error.message : ''
        const detail = message.match(/Error: (提示词增强[^\r\n]*)$/)?.[1]
        toast.error(detail || '提示词增强失败，请检查当前渠道和模型后重试')
      }
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null
        setBusy(false)
      }
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={inputToolbarButtonClass}
            aria-label="增强提示词"
            aria-busy={busy}
            disabled={disabled || !channelId || !modelId || busy}
            onClick={() => void enhance()}
          >
            {busy ? <Loader2 className="size-[17px] animate-spin motion-reduce:animate-none" /> : <Sparkles className="size-[17px]" />}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top">{busy ? '正在增强提示词' : '增强提示词'}</TooltipContent>
    </Tooltip>
  )
}
