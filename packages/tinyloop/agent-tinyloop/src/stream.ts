/**
 * Translate TinyLoop's stream deltas into dsh stream chunks (TinyLoop G3.4).
 * One translator per model request.
 * @module @deepseek-ai/dsh-agent-tinyloop/stream
 */

import { brandString } from '@deepseek-ai/dsh-brand'
import type { ContentBlock, FinishReason, StreamChunk, TokenUsage, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { AssistantTurn, StreamDelta, Usage } from 'tinyloop/src/provider/chat.ts'

type Open =
  | { kind: 'text'; index: number; text: string }
  | { kind: 'reasoning'; index: number; text: string }
  | { kind: 'tool'; index: number; slot: number; id: string; name: string; args: string }

/** Stateful delta-to-chunk translator for one assistant reply. */
export class ChunkTranslator {
  private next = 0
  private open: Open | undefined
  private readonly toolIds = new Map<number, string>()

  constructor(private readonly emit: (chunk: StreamChunk) => void) {}

  /**
   * Feed one TinyLoop delta.
   * @param delta - text, reasoning or tool-call piece.
   */
  push(delta: StreamDelta): void {
    if (delta.kind === 'tool') {
      if (this.open?.kind !== 'tool' || this.open.slot !== delta.index) {
        this.close()
        const id = delta.id === '' ? `call-${delta.index}` : delta.id
        this.toolIds.set(delta.index, id)
        this.open = { kind: 'tool', index: this.next++, slot: delta.index, id, name: delta.name, args: '' }
        this.emit({ type: 'block-start', index: this.open.index, blockType: 'tool-call' })
      }
      const open = this.open
      if (delta.id !== '' && delta.id !== open.id) {
        open.id = delta.id
        this.toolIds.set(delta.index, delta.id)
      }
      if (delta.name !== '') open.name = delta.name
      open.args += delta.argumentsDelta
      this.emit({
        type: 'tool-call-delta', index: open.index, id: brandString<ToolCallId>(open.id),
        ...open.name === '' ? {} : { name: open.name }, argumentsDelta: delta.argumentsDelta,
      })
      return
    }
    const current = this.open
    let open: Extract<Open, { kind: 'text' | 'reasoning' }>
    if (current !== undefined && current.kind !== 'tool' && current.kind === delta.kind) {
      open = current
    } else {
      this.close()
      open = { kind: delta.kind, index: this.next++, text: '' }
      this.open = open
      this.emit({ type: 'block-start', index: open.index, blockType: delta.kind })
    }
    open.text += delta.text
    this.emit({ type: delta.kind === 'text' ? 'text-delta' : 'reasoning-delta', index: open.index, text: delta.text })
  }

  /**
   * Close the reply with the request's final state: any block the stream did not
   * deliver (non-streaming servers), usage and the finish reason.
   * @param turn - the assembled reply TinyLoop returned.
   */
  finish(turn: AssistantTurn): void {
    this.close()
    if (this.next === 0) {
      if (turn.reasoning !== '') this.push({ kind: 'reasoning', text: turn.reasoning })
      if (turn.content !== '') this.push({ kind: 'text', text: turn.content })
      turn.toolCalls.forEach((call, slot) => {
        this.push({ kind: 'tool', index: slot, id: call.id, name: call.name, argumentsDelta: call.arguments })
      })
      this.close()
    }
    const usage = toTokenUsage(turn.usage)
    if (usage !== undefined) this.emit({ type: 'usage', usage })
    this.emit({ type: 'finish', reason: finishReason(turn) })
  }

  /** Whether this reply carried a native tool call with this id (text-fallback calls have none). */
  hasCall(id: string): boolean {
    return [...this.toolIds.values()].includes(id)
  }

  private close(): void {
    const open = this.open
    if (open === undefined) return
    this.open = undefined
    let block: ContentBlock
    if (open.kind === 'tool') {
      block = { type: 'tool-call', id: brandString<ToolCallId>(open.id), name: open.name, arguments: open.args }
    } else {
      block = { type: open.kind, text: open.text }
    }
    this.emit({ type: 'block-end', index: open.index, block })
  }
}

/**
 * TinyLoop usage in dsh's disjoint form (uncached input, cached input, output).
 * @param usage - TinyLoop usage, when the server reported it.
 * @returns dsh token usage, or undefined.
 */
export function toTokenUsage(usage: Usage | null): TokenUsage | undefined {
  if (usage === null) return undefined
  const cached = usage.cachedTokens ?? 0
  return {
    inputTokens: Math.max(0, usage.promptTokens - cached),
    outputTokens: usage.completionTokens,
    totalTokens: usage.promptTokens + usage.completionTokens,
    ...usage.cachedTokens === null ? {} : { cacheReadTokens: usage.cachedTokens },
  }
}

function finishReason(turn: AssistantTurn): FinishReason {
  if (turn.finishReason === 'length') return { kind: 'max-tokens' }
  return turn.toolCalls.length > 0 ? { kind: 'tool-calls' } : { kind: 'stop' }
}
