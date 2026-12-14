/** Back-end interface (plan §6.6, TaskPlans/M2.md T2.8). */
import type { Limits, LoopResult, Totals } from '../loop.js';

export interface StepInput {
  firstUserMessage: string;
  workdir: string;
  runDir: string;
  transcriptFile: string;
  limits: Limits;
  signal?: AbortSignal;
}

export interface BackendSession {
  result: LoopResult;
  finalText: string;
  turns: number;
  totals: Totals;
  error?: string;
  /** Present when the back end can add a message to the same conversation. */
  continue?(userMessage: string, limits: Limits, signal?: AbortSignal): Promise<BackendSession>;
}

export interface Backend {
  readonly name: string;
  /** Hash of the frozen prefix, when the back end has one. */
  readonly prefixSha256: string | null;
  start(input: StepInput): Promise<BackendSession>;
}
