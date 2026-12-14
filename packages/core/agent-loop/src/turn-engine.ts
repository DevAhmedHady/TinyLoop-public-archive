/**
 * Turn-engine seam (TinyLoop G3.3).
 *
 * A registered engine may run the whole step loop of a turn for the Agents it
 * accepts, in place of the loop's own model/tool steps. The loop keeps what it
 * owns for every turn: driver reservation, inbox claims, `turn/start` and
 * `turn/end`, cancellation and status. The engine sends its own model requests
 * and runs its own tools; it records what happened only through this narrow
 * API, which writes the standard session events and live stream frames. That
 * keeps every session-event and stream-frame shape on this side of the seam.
 *
 * @module dsh-agent-loop/turn-engine
 */

import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import type { StreamChunk, TokenUsage } from '@deepseek-ai/dsh-llm'
import type { Session, SessionId, TurnEndReason, UserMessage } from '@deepseek-ai/dsh-session'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /**
     * A note a turn engine added to its own conversation as a user message
     * (for example "continue, or give your final summary").
     * @persistenceAttribution
     */
    'turn-engine-note': { kind: 'turn-engine-note'; engine: string }
  }
}

/** One model attempt inside a step: live frames now, one durable event at the end. */
export interface TurnEngineAttempt {
  /** Publish one stream chunk to live viewers and to the durable stream record. */
  push(chunk: StreamChunk): void
  /**
   * Commit the attempt as the step's `assistant/message` (blocks assembled from the
   * pushed chunks, plus usage when known).
   * @param route - provider and model that produced the reply.
   * @param usage - token accounting for the request, when the server reported it.
   */
  commit(route: { provider: string; model: string }, usage?: TokenUsage): void
  /**
   * Settle an attempt that failed or was cancelled: the delivered text becomes an
   * interrupted `assistant/message` when cancelled, otherwise an `assistant/attempt`.
   */
  fail(): void
}

/** One step (one model request and the tool calls it asked for). */
export interface TurnEngineStep {
  readonly turn: number
  readonly step: number
  /** Start the step's model attempt; call once per request. */
  attempt(): TurnEngineAttempt
  /** Record that a tool call is about to run (`tool/call`). */
  toolCall(callId: string, name: string, args: string): void
  /** Record a tool call's model-visible result (`tool/result`). */
  toolResult(callId: string, text: string, isError: boolean): void
  /** Record a harness note the engine added as a user message. */
  note(text: string): void
  /** Close the step (`step/end`). Idempotent. */
  end(): void
}

/** What a turn engine gets for one turn. */
export interface TurnEngineRun {
  readonly agent: Agent & { readonly session: Session; readonly id: SessionId }
  readonly turn: number
  /** The waking input claimed for this turn, already recorded as `user/message`. */
  readonly messages: readonly UserMessage[]
  /** Provider and model selected for the turn. */
  readonly selection: Readonly<ModelSelection>
  /** Aborted when the turn is cancelled. */
  readonly signal: AbortSignal
  /** Open the next step (`step/start`). */
  beginStep(): TurnEngineStep
  /** Claim input queued for the next step (steering), recorded as `user/message`. */
  claimSteering(): UserMessage[]
}

/** A pluggable driver for the steps of a turn. */
export interface TurnEngine {
  /** Stable name, for logs. */
  readonly name: string
  /** Whether this engine runs the turns of `agent`. Called at the start of every turn. */
  accepts(agent: Agent & { readonly session: Session }): boolean
  /**
   * Run the turn's steps until the turn is done.
   * @returns how the turn ended; throw to end it with an error (or rethrow the abort when cancelled).
   */
  runTurn(run: TurnEngineRun): Promise<TurnEndReason>
}
