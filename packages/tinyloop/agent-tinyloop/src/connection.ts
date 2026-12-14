/**
 * Map the session's model selection to a TinyLoop request config and connection
 * (TinyLoop G3.5). Local routes (NInfer, llama.cpp, Ollama, LM Studio) and BYOK
 * OpenAI-compatible routes are supported; other protocols are refused with a
 * message that names the fallback.
 * @module @deepseek-ai/dsh-agent-tinyloop/connection
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ModelSelection } from '@deepseek-ai/dsh-agent'
import type { PiAiRouteConnection } from '@deepseek-ai/dsh-llm-pi-ai'
import { DEFAULT_CONFIG, loadConfig, type Config } from 'tinyloop/src/config.ts'
import type { ConversationOptions } from 'tinyloop/src/provider/chat.ts'

/** Protocols TinyLoop's client speaks. */
const OPENAI_COMPATIBLE = new Set(['openai-completions'])

/** The request config and connection one turn uses. */
export interface TurnConnection {
  readonly config: Config
  readonly connection: ConversationOptions
  /** Where the config came from, for the log (never the key). */
  readonly describe: string
}

/** Thrown when the selected route cannot run on TinyLoop's client. */
export class UnsupportedRouteError extends Error {}

/**
 * Whether a base URL points at this machine.
 * @param baseUrl - route base URL.
 * @returns true for loopback hosts.
 */
export function isLocal(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname
    return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1'
  } catch {
    return false
  }
}

/**
 * Build the TinyLoop config for a route. A `tinyloop.config.yaml` in the
 * workspace applies first, exactly as the CLI reads it; the selected route then
 * sets the base URL and model. Remote routes get no thinking field (OpenAI-style
 * servers reject unknown fields); local ones keep the CLI's switch.
 * @param route - connection facts of the selected route.
 * @param model - selected model id.
 * @param workdir - session working directory.
 * @returns config and connection for TinyLoop's client.
 */
export function configFor(route: PiAiRouteConnection, model: string, workdir: string): TurnConnection {
  const api = route.api ?? 'openai-completions'
  if (!OPENAI_COMPATIBLE.has(api)) {
    throw new UnsupportedRouteError(
      `TinyLoop mode talks to OpenAI-compatible servers only; the route "${route.provider}" uses "${api}". `
      + 'Pick an OpenAI-compatible or local model, or switch this chat to Standard mode.',
    )
  }
  if (route.baseURL === undefined || route.baseURL === '') {
    throw new UnsupportedRouteError(`TinyLoop mode needs a base URL for the route "${route.provider}"; set one in Settings > Models.`)
  }
  const file = join(workdir, 'tinyloop.config.yaml')
  // A broken file must not silently change the request bytes: it fails the turn like the CLI.
  const base: Config = existsSync(file) ? loadConfig(file) : { ...DEFAULT_CONFIG }
  const source = existsSync(file) ? 'tinyloop.config.yaml' : 'defaults'
  const config: Config = { ...base, baseUrl: route.baseURL, model }
  if (!isLocal(route.baseURL)) config.thinkingField = 'none'
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(route.headers)) {
    // A placeholder bearer (local servers) is replaced by a real key when one resolves.
    if (name.toLowerCase() === 'authorization' && route.apiKey !== undefined) continue
    headers[name] = value
  }
  return {
    config,
    connection: { headers, ...route.apiKey === undefined ? {} : { apiKey: route.apiKey } },
    describe: `${route.provider}/${model} at ${route.baseURL} (${source})`,
  }
}

/**
 * Resolve the selection's route through the pi-ai adapter.
 * @param ctx - plugin context.
 * @param selection - provider and model of the turn.
 * @param workdir - session working directory.
 * @returns the turn's config and connection.
 */
export async function resolveConnection(ctx: Context, selection: Readonly<ModelSelection>, workdir: string): Promise<TurnConnection> {
  const route = await ctx.serial('llm-pi-ai/route-connection', selection.provider)
  if (route === undefined) {
    throw new UnsupportedRouteError(
      `TinyLoop mode cannot reach the route "${selection.provider}"; pick an OpenAI-compatible or local model, or use Standard mode.`,
    )
  }
  return configFor(route, selection.model, workdir)
}
