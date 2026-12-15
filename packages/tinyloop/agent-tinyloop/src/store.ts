/**
 * Saved TinyLoop conversations, one JSON file per session (TinyLoop G3.4). The
 * messages are the exact JSON texts TinyLoop sent, so a resumed session's next
 * request extends the saved body byte for byte.
 * @module @deepseek-ai/dsh-agent-tinyloop/store
 */

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** One saved conversation. */
export interface SavedConversation {
  /** TinyLoop prefix hash the messages were sent under. */
  readonly prefix: string
  readonly baseUrl: string
  readonly model: string
  /** `Conversation.snapshot()`: one JSON object text per message. */
  readonly messages: readonly string[]
}

/** File-backed snapshots keyed by session id. */
export class ConversationStore {
  constructor(private readonly dir: string) {}

  private file(id: string): string {
    if (!/^[\w.-]+$/.test(id)) throw new Error(`tinyloop: unsafe session id ${JSON.stringify(id)}`)
    return join(this.dir, `${id}.json`)
  }

  /**
   * Read a saved conversation.
   * @param id - session id.
   * @returns the snapshot, or undefined when none was saved or it is unreadable.
   */
  load(id: string): SavedConversation | undefined {
    try {
      const parsed = JSON.parse(readFileSync(this.file(id), 'utf8')) as Partial<SavedConversation>
      if (!Array.isArray(parsed.messages) || !parsed.messages.every(m => typeof m === 'string')) return undefined
      return {
        prefix: typeof parsed.prefix === 'string' ? parsed.prefix : '',
        baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : '',
        model: typeof parsed.model === 'string' ? parsed.model : '',
        messages: parsed.messages,
      }
    } catch {
      return undefined
    }
  }

  /**
   * Replace a session's snapshot atomically.
   * @param id - session id.
   * @param saved - conversation to keep.
   */
  save(id: string, saved: SavedConversation): void {
    mkdirSync(this.dir, { recursive: true })
    const target = this.file(id)
    const temp = `${target}.${process.pid}.tmp`
    writeFileSync(temp, `${JSON.stringify(saved)}\n`)
    renameSync(temp, target)
  }

  /**
   * Delete a session's saved conversation snapshot so the next turn starts fresh.
   * @param id - session id.
   */
  clear(id: string): void {
    rmSync(this.file(id), { force: true })
  }
}
