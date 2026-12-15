/**
 * Desk: the small Host reads and actions behind the Chat Redesign's controls
 * (folder git status, open in VS Code or a terminal, plan files, live shell
 * output, provider route checks and the engine facts on the Settings pages).
 * Model servers are only read with GET requests; keys never leave the Host.
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-llm-pi-ai'
import { DEFAULT_CONFIG, loadConfig, type Config } from 'tinyloop/src/config.ts'
import { git } from 'tinyloop/src/executor/git.ts'
import { DEFAULTS as PLAN_DEFAULTS, loadPlan } from 'tinyloop/src/executor/plan.ts'
import { prefixFor, TOOL_NAMES, toolsJsonFor } from 'tinyloop/src/prefix.ts'
import { DEFAULT_RULES } from 'tinyloop/src/tools/policy.ts'
import type { ChatMode, Limits } from 'tinyloop/src/loop.ts'
import { isLocal } from './connection.ts'

/** Git facts of one folder. */
export interface FolderInfo {
  readonly path: string
  readonly exists: boolean
  readonly isRepo: boolean
  readonly branch: string | null
  /** Changed or untracked paths (porcelain lines), or null outside git. */
  readonly changed: number | null
  readonly hasAgentsMd: boolean
}

/** Result of checking a plan file without running it. */
export interface PlanCheck {
  readonly file: string
  readonly ok: boolean
  readonly plan: string | null
  readonly steps: number
  readonly issues: readonly { readonly level: 'error' | 'warning'; readonly where: string; readonly message: string; readonly line: number | null }[]
}

/** A plan file found in a folder. */
export interface PlanFile {
  readonly file: string
  readonly folder: string
}

/** Live output of the shell call a session is running. */
export interface LiveShell {
  readonly callId: string
  readonly text: string
  readonly startedAt: number
}

/** What Settings shows of a provider route (never the key). */
export interface RouteInfo {
  readonly provider: string
  readonly baseUrl: string | null
  readonly api: string | null
  readonly local: boolean
  readonly hasKey: boolean
  /** Last four characters of the key, when there is one. */
  readonly keyHint: string | null
}

/** Result of a read-only GET of the route's `/models`. */
export interface RouteTest {
  readonly ok: boolean
  readonly status: number | null
  readonly models: number | null
  readonly ms: number
  readonly error: string | null
}

/** Where session task checkpoints render: inline above the composer or in the right sidebar. */
export type TodoPlacement = 'inline' | 'sidebar'

/** User-saved overrides for blocked shell commands, thinking, mode, and sub-agents (`<dataDir>/policy.json`). */
export interface BlockedPolicy {
  /** Built-in rule names disabled by the user. */
  readonly disabled: readonly string[]
  /** Extra regex or command patterns to block. */
  readonly extra: readonly string[]
  /** User-selected thinking toggle, when explicitly set from the UI. */
  readonly thinking?: 'on' | 'off'
  /** Active chat mode (`agent`, `plan`, or `ask`). */
  readonly mode?: ChatMode
  /** Whether the optional `subagent` delegation tool is enabled. */
  readonly subagents?: boolean
  /** Whether auto-compaction at 80% token budget is enabled (defaults to true). */
  readonly autoCompact?: boolean
  /** Where session task checkpoints appear (`inline` or `sidebar`). */
  readonly todoPlacement?: TodoPlacement
}

/** Editable view of the blocked-command policy shown in Settings. */
export interface BlockedPolicyView {
  readonly builtIn: readonly { readonly name: string; readonly enabled: boolean }[]
  readonly extra: readonly string[]
}

/** Engine facts for the Tools, Limits and About pages and the Thinking chip. */
export interface EngineInfo {
  readonly version: string
  readonly prefix: string
  readonly shell: string
  readonly thinking: 'off' | 'on'
  readonly thinkingField: string
  readonly mode: ChatMode
  readonly subagents: boolean
  readonly autoCompact: boolean
  readonly todoPlacement: TodoPlacement
  readonly configSource: string
  readonly tools: readonly { readonly name: string; readonly description: string }[]
  readonly blocked: readonly string[]
  readonly blockedPolicy: BlockedPolicyView
  readonly limits: Limits
  readonly planDefaults: {
    readonly maxTurns: number
    readonly tokenBudget: number
    readonly repairAttempts: number
    readonly wallClockS: number
    readonly verifyTimeoutS: number
  }
  readonly shellTimeoutS: { readonly default: number; readonly max: number }
}

const LIVE_TAIL = 16_000
const PLAN_DIRS = ['', 'plans', '.tinyloop/plans', 'AiAgentGuide/TaskPlans']

/** Desk service, one per plugin. */
export class Desk {
  private readonly live = new Map<string, { callId: string; text: string; startedAt: number }>()
  private policyCache: BlockedPolicy | null = null

  constructor(
    private readonly ctx: Context,
    private readonly limits: Limits,
    private readonly version: string,
    private readonly dataDir?: string,
  ) {}

  /**
   * Read the user-saved blocked-command overrides from `<dataDir>/policy.json`.
   * @returns disabled built-in rule names and extra blocked patterns.
   */
  policy(): BlockedPolicy {
    if (this.policyCache !== null) return this.policyCache
    const file = this.dataDir === undefined ? null : join(this.dataDir, 'policy.json')
    if (file === null || !existsSync(file)) return { disabled: [], extra: [] }
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as {
        disabled?: unknown
        extra?: unknown
        thinking?: unknown
        mode?: unknown
        subagents?: unknown
        autoCompact?: unknown
        todoPlacement?: unknown
      }
      const disabled = Array.isArray(raw.disabled) ? raw.disabled.filter((item): item is string => typeof item === 'string') : []
      const extra = Array.isArray(raw.extra) ? raw.extra.filter((item): item is string => typeof item === 'string') : []
      const thinking = raw.thinking === 'on' || raw.thinking === 'off' ? raw.thinking : undefined
      const mode = raw.mode === 'agent' || raw.mode === 'plan' || raw.mode === 'ask' ? raw.mode : undefined
      const subagents = typeof raw.subagents === 'boolean' ? raw.subagents : undefined
      const autoCompact = typeof raw.autoCompact === 'boolean' ? raw.autoCompact : undefined
      const todoPlacement = raw.todoPlacement === 'inline' || raw.todoPlacement === 'sidebar' ? raw.todoPlacement : undefined
      this.policyCache = {
        disabled,
        extra,
        ...thinking === undefined ? {} : { thinking },
        ...mode === undefined ? {} : { mode },
        ...subagents === undefined ? {} : { subagents },
        ...autoCompact === undefined ? {} : { autoCompact },
        ...todoPlacement === undefined ? {} : { todoPlacement },
      }
      return this.policyCache
    } catch {
      return { disabled: [], extra: [] }
    }
  }

  /**
   * Save user overrides for blocked shell commands (preserving thinking, mode, and sub-agents).
   * @param next - disabled built-in rule names and extra blocked patterns.
   * @returns the normalized saved policy.
   */
  savePolicy(next: BlockedPolicy): BlockedPolicy {
    const known = new Set(DEFAULT_RULES.map(rule => rule.name))
    const disabled = [...new Set(next.disabled.filter(name => known.has(name)))]
    const extra = [...new Set(next.extra.map(pattern => pattern.trim()).filter(pattern => pattern !== ''))]
    for (const pattern of extra) {
      try {
        void new RegExp(pattern, 'i')
      } catch (error) {
        throw new Error(`Invalid pattern "${pattern}": ${error instanceof Error ? error.message : String(error)}`, { cause: error })
      }
    }
    const prev = this.policy()
    const thinking = next.thinking ?? prev.thinking
    const mode = next.mode ?? prev.mode
    const subagents = next.subagents ?? prev.subagents
    const autoCompact = next.autoCompact ?? prev.autoCompact
    const todoPlacement = next.todoPlacement ?? prev.todoPlacement
    const saved: BlockedPolicy = {
      disabled,
      extra,
      ...thinking === undefined ? {} : { thinking },
      ...mode === undefined ? {} : { mode },
      ...subagents === undefined ? {} : { subagents },
      ...autoCompact === undefined ? {} : { autoCompact },
      ...todoPlacement === undefined ? {} : { todoPlacement },
    }
    this.policyCache = saved
    if (this.dataDir !== undefined) {
      mkdirSync(this.dataDir, { recursive: true })
      writeFileSync(join(this.dataDir, 'policy.json'), `${JSON.stringify(saved, null, 2)}\n`, 'utf8')
    }
    return saved
  }

  /**
   * Save the user's thinking toggle (`on` or `off`) for desktop chats.
   * @param thinking - desired thinking state.
   * @returns the updated policy.
   */
  saveThinking(thinking: 'on' | 'off'): BlockedPolicy {
    const current = this.policy()
    return this.savePolicy({ ...current, thinking })
  }

  /**
   * Save the active chat mode (`agent`, `plan`, or `ask`).
   * @param mode - desired mode.
   * @returns the updated policy.
   */
  saveMode(mode: ChatMode): BlockedPolicy {
    const current = this.policy()
    return this.savePolicy({ ...current, mode })
  }

  /**
   * Save whether optional sub-agent delegation is enabled in the chat box.
   * @param subagents - true to enable `subagent`, false to disable.
   * @returns the updated policy.
   */
  saveSubagents(subagents: boolean): BlockedPolicy {
    const current = this.policy()
    return this.savePolicy({ ...current, subagents })
  }

  /**
   * Save whether automatic context compaction is enabled (`/autocompact`).
   * @param autoCompact - true to enable auto-compact, false to disable.
   * @returns the updated policy.
   */
  saveAutoCompact(autoCompact: boolean): BlockedPolicy {
    const current = this.policy()
    return this.savePolicy({ ...current, autoCompact })
  }

  /**
   * Save where session task checkpoints appear (`inline` or `sidebar`).
   * @param todoPlacement - desired placement.
   * @returns the updated policy.
   */
  saveTodoPlacement(todoPlacement: TodoPlacement): BlockedPolicy {
    const current = this.policy()
    return this.savePolicy({ ...current, todoPlacement })
  }

  /** Engine hook: a shell call started. */
  shellStarted(sessionId: string, callId: string): void {
    this.live.set(sessionId, { callId, text: '', startedAt: Date.now() })
  }

  /** Engine hook: a piece of the running shell call's output. */
  shellOutput(sessionId: string, callId: string, text: string): void {
    const entry = this.live.get(sessionId)
    if (entry === undefined || entry.callId !== callId) {
      this.live.set(sessionId, { callId, text: text.slice(-LIVE_TAIL), startedAt: Date.now() })
      return
    }
    entry.text = (entry.text + text).slice(-LIVE_TAIL)
  }

  /** Engine hook: the call finished. */
  shellEnded(sessionId: string, callId: string): void {
    if (this.live.get(sessionId)?.callId === callId) this.live.delete(sessionId)
  }

  /**
   * Output of the shell call a session is running.
   * @param sessionId - Session identity.
   * @returns the call and its output so far, or null.
   */
  liveShell(sessionId: string): LiveShell | null {
    const entry = this.live.get(sessionId)
    return entry === undefined ? null : { ...entry, text: entry.text.replace(/\r\n/gu, '\n') }
  }

  /**
   * Branch and changed-file count of each folder.
   * @param paths - folder paths.
   * @returns one entry per path.
   */
  async folderInfo(paths: readonly string[]): Promise<FolderInfo[]> {
    return Promise.all(paths.slice(0, 50).map(async (path): Promise<FolderInfo> => {
      const exists = isDir(path)
      const hasAgentsMd = exists && existsSync(join(path, 'AGENTS.md'))
      if (!exists) return { path, exists, isRepo: false, branch: null, changed: null, hasAgentsMd }
      const inside = await git(path, ['rev-parse', '--is-inside-work-tree'], true).catch(() => null)
      if (inside === null || inside.code !== 0 || inside.out.trim() !== 'true') return { path, exists, isRepo: false, branch: null, changed: null, hasAgentsMd }
      // symbolic-ref also names the branch of a repository without commits; detached HEAD has none.
      const head = await git(path, ['symbolic-ref', '--short', '-q', 'HEAD'], true).catch(() => null)
      const status = await git(path, ['status', '--porcelain', '--untracked-files=normal'], true).catch(() => null)
      const changed = status === null || status.code !== 0
        ? null
        : status.out.split('\n').filter(line => line.trim() !== '' && !line.slice(3).startsWith('.tinyloop/')).length
      const branch = head?.code === 0 ? head.out.trim() : ''
      return { path, exists, isRepo: true, branch: branch === '' ? null : branch, changed, hasAgentsMd }
    }))
  }

  /**
   * Open a folder in VS Code, a terminal, or the file manager.
   * @param app - which application.
   * @param path - an existing folder.
   */
  async openFolder(app: 'code' | 'terminal' | 'files', path: string): Promise<void> {
    if (!isDir(path)) throw new Error(`not a folder: ${path}`)
    const win = process.platform === 'win32'
    const [command, args] = app === 'code'
      ? win ? ['cmd.exe', ['/d', '/c', 'code', path]] : ['code', [path]]
      : app === 'files'
        ? [win ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open', [path]]
        : win ? ['wt.exe', ['-d', path]] : process.platform === 'darwin' ? ['open', ['-a', 'Terminal', path]] : ['x-terminal-emulator', []]
    await launch(command, args, path).catch(async (error: unknown) => {
      // Without Windows Terminal, a plain PowerShell window in the folder.
      if (app === 'terminal' && win) return launch('cmd.exe', ['/c', 'start', '', 'powershell.exe', '-NoExit'], path)
      throw error
    })
  }

  /**
   * Check a plan file without running it.
   * @param file - plan file path.
   * @returns the plan name, step count and issues.
   */
  checkPlan(file: string): PlanCheck {
    const result = loadPlan(file)
    return {
      file: resolve(file),
      ok: result.plan !== null && !result.issues.some(issue => issue.level === 'error'),
      plan: result.plan?.plan ?? null,
      steps: result.plan?.steps.length ?? 0,
      issues: result.issues.map(issue => ({ level: issue.level, where: issue.where, message: issue.message, line: issue.line ?? null })),
    }
  }

  /**
   * Plan files (YAML with a `steps:` list) in the usual places of each folder.
   * @param folders - Workspace folders.
   * @returns the files found, newest first.
   */
  findPlans(folders: readonly string[]): PlanFile[] {
    const found: { file: string; folder: string; mtime: number }[] = []
    for (const folder of folders.slice(0, 50)) {
      for (const sub of PLAN_DIRS) {
        const dir = join(folder, sub)
        if (!isDir(dir)) continue
        let names: string[] = []
        try {
          names = readdirSync(dir)
        } catch {
          continue
        }
        for (const name of names) {
          if (!['.yaml', '.yml'].includes(extname(name).toLowerCase())) continue
          const file = join(dir, name)
          try {
            const stat = statSync(file)
            if (!stat.isFile() || stat.size > 512_000) continue
            if (!looksLikePlan(file)) continue
            found.push({ file, folder, mtime: stat.mtimeMs })
          } catch {
            continue
          }
        }
      }
    }
    return found.sort((a, b) => b.mtime - a.mtime).slice(0, 40).map(({ file, folder }) => ({ file, folder }))
  }

  /**
   * Endpoint and key presence of a provider route.
   * @param provider - route id.
   * @returns what Settings shows.
   */
  async routeInfo(provider: string): Promise<RouteInfo> {
    const route = await this.ctx.serial('llm-pi-ai/route-connection', provider)
    const baseUrl = route?.baseURL ?? null
    const key = route?.apiKey
    return {
      provider,
      baseUrl,
      api: route?.api ?? null,
      local: baseUrl !== null && isLocal(baseUrl),
      hasKey: key !== undefined && key !== '',
      keyHint: key !== undefined && key.length >= 8 ? key.slice(-4) : null,
    }
  }

  /**
   * Test a provider route: one GET of `<baseURL>/models` with its own headers and key.
   * @param provider - route id.
   * @returns status, model count and time.
   */
  async testRoute(provider: string): Promise<RouteTest> {
    const started = Date.now()
    const route = await this.ctx.serial('llm-pi-ai/route-connection', provider)
    if (route?.baseURL === undefined || route.baseURL === '') {
      return { ok: false, status: null, models: null, ms: 0, error: 'this route has no base URL' }
    }
    const headers: Record<string, string> = { ...route.headers }
    if (route.apiKey !== undefined && route.apiKey !== '') headers['Authorization'] = `Bearer ${route.apiKey}`
    try {
      const response = await fetch(`${route.baseURL.replace(/\/+$/u, '')}/models`, { headers, signal: AbortSignal.timeout(8000) })
      const ms = Date.now() - started
      if (!response.ok) return { ok: false, status: response.status, models: null, ms, error: `HTTP ${response.status}` }
      const body = await response.json().catch(() => null) as { data?: unknown } | null
      return { ok: true, status: response.status, models: Array.isArray(body?.data) ? body.data.length : null, ms, error: null }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { ok: false, status: null, models: null, ms: Date.now() - started, error: message }
    }
  }

  /**
   * Engine facts for a folder (its tinyloop.config.yaml, or the defaults).
   * @param workdir - folder, or null for the defaults.
   * @param local - whether the chat's server is local (hosted routes send no thinking switch).
   * @returns tools, limits, policy, thinking and versions.
   */
  engineInfo(workdir: string | null, local = true): EngineInfo {
    const file = workdir === null ? null : join(workdir, 'tinyloop.config.yaml')
    let config: Config = { ...DEFAULT_CONFIG, thinking: 'on' }
    let configSource = 'defaults'
    if (file !== null && existsSync(file)) {
      try {
        config = loadConfig(file)
        configSource = file
      } catch (error) {
        configSource = `${file} (unreadable: ${error instanceof Error ? error.message : String(error)})`
      }
    }
    const shell = config.shell
    const os = process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux'
    const tools = (JSON.parse(toolsJsonFor(os, shell)) as { function: { name: string; description: string } }[])
      .map(tool => ({ name: tool.function.name, description: tool.function.description }))
      .filter(tool => (TOOL_NAMES as readonly string[]).includes(tool.name))
    const saved = this.policy()
    const disabled = new Set([...config.denyDisabled, ...saved.disabled])
    const extra = [...new Set([...config.denyExtra, ...saved.extra])]
    const builtIn = DEFAULT_RULES.map(rule => ({ name: rule.name, enabled: !disabled.has(rule.name) }))
    return {
      version: this.version,
      prefix: prefixFor(shell).sha256,
      shell,
      thinking: saved.thinking ?? config.thinking,
      thinkingField: local ? config.thinkingField : 'none',
      mode: saved.mode ?? 'agent',
      subagents: saved.subagents ?? false,
      autoCompact: saved.autoCompact ?? true,
      todoPlacement: saved.todoPlacement ?? 'inline',
      configSource,
      tools,
      blocked: [...builtIn.filter(rule => rule.enabled).map(rule => rule.name), ...extra],
      blockedPolicy: { builtIn, extra },
      limits: this.limits,
      planDefaults: {
        maxTurns: PLAN_DEFAULTS.max_turns,
        tokenBudget: PLAN_DEFAULTS.token_budget,
        repairAttempts: PLAN_DEFAULTS.repair_attempts,
        wallClockS: PLAN_DEFAULTS.wall_clock_s,
        verifyTimeoutS: PLAN_DEFAULTS.verify_timeout_s,
      },
      shellTimeoutS: { default: 120, max: 600 },
    }
  }
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function looksLikePlan(file: string): boolean {
  const text = readFileSync(file, 'utf8')
  return /^steps\s*:/mu.test(text) && /^\s*-\s*id\s*:/mu.test(text)
}

function launch(command: string, args: readonly string[], cwd: string): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, [...args], { cwd, detached: true, stdio: 'ignore', windowsHide: command === 'cmd.exe' && args[2] === 'code' })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolvePromise()
    })
  })
}
