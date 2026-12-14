/** New session: the headline and the three starter cards. */

import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { HocShare, InjectFace, SlotMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { HeroFrameOwnerProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { useCell, type Panels } from './data.ts'
import { useFolders, useSource, type DeskData } from './desk.ts'
import { tildePath, tokens } from './format.ts'
import type { Source, WorkspaceListSnapshot } from './Projects.tsx'
import rd from './redesign.module.css'
import css from './tl.module.css'

/** Registration share of the headline. */
export interface HeroHeadlineInjected {
  panels: Panels
}

type HeadlineProps = InjectFace<HeroHeadlineInjected> & HocShare<SlotMap['conversation.hero.headline']>

/**
 * "What are we working on?" with the start size of a TinyLoop session.
 * @param props - panel data.
 * @returns the headline.
 */
export function HeroHeadline({ panels }: HeadlineProps) {
  const start = useCell(panels.overview)?.startTokens ?? null
  return (
    <span className={css.heroHeadline}>
      What are we working on?
      <span className={css.heroSub}>
        Pick a folder, then chat or run a plan.{start !== null ? ` Starts with about ${tokens(start)} tokens of context.` : ''}
      </span>
    </span>
  )
}

/** Registration share of the starter cards. */
export interface StartersInjected {
  start: (prompt: string) => void
}

type FrameProps = HeroFrameOwnerProps & InjectFace<StartersInjected> & { children: ReactNode }

const STARTERS = [
  { title: 'Run a plan', text: 'Execute a plan file step by step on the local model, one commit per step.', prompt: '/plan plan.yaml' },
  { title: 'Fix failing tests', text: 'Run the tests, find the cause of the first failure and fix it.', prompt: 'Run the tests, find why the first failing test fails, fix it, then run the tests again.' },
  { title: 'Explain this repo', text: 'Read the layout and entry points and summarise how it fits together.', prompt: 'Explain this repository: its layout, entry points and how the main parts fit together.' },
] as const

/**
 * Blank-home frame: leaves the body as it is and puts the starter cards under
 * the composer, in the composer's own (empty on the home) dock row.
 * @param props - whether the body is the blank home, and the start action.
 * @returns the body, plus the cards on the home.
 */
export function StartersFrame({ hero, start, children }: FrameProps) {
  const [dock, setDock] = useState<Element | null>(null)
  useEffect(() => {
    if (!hero) {
      setDock(null)
      return
    }
    const find = () => document.querySelector('[data-conversation-region="chat"] [data-composer-dock]')
    const found = find()
    if (found !== null) {
      setDock(found)
      return
    }
    const timer = setInterval(() => {
      const late = find()
      if (late !== null) {
        setDock(late)
        clearInterval(timer)
      }
    }, 100)
    return () => { clearInterval(timer) }
  }, [hero])
  const cards = (
    <div className={css.starters}>
      {STARTERS.map(starter => (
        <button key={starter.title} type="button" className={css.starter} onClick={() => { start(starter.prompt) }}>
          <span className={css.starterTitle}>{starter.title}</span>
          <span className={css.starterText}>{starter.text}</span>
        </button>
      ))}
    </div>
  )
  return (
    <>
      {children}
      {hero && dock !== null ? createPortal(cards, dock) : null}
    </>
  )
}

/**
 * The blank home shows no brand mark before the headline (the design centres the text alone).
 * @returns nothing.
 */
export function NoMark() {
  return null
}

/** Registration share of the folder list. */
export interface HeroFoldersInjected {
  panels: Panels
  desk: DeskData
  sessionId: string
  workspaces: Source<WorkspaceListSnapshot>
  openFolder: (workspaceId: string) => void
  addFolder: () => Promise<void>
}

const MAX_FOLDERS = 4

/**
 * New session (Chat Redesign): the recent folders with their git branch and
 * changed-file count, "Open another folder…", and the Load AGENTS.md switch
 * (adds AGENTS.md to the folder's project files, which the engine puts in the
 * first message of each new chat; the request prefix is unchanged).
 * @param props - folders, git facts and navigation.
 * @returns the list.
 */
export function HeroFolders({ panels, desk, sessionId, workspaces, openFolder, addFolder }: InjectFace<HeroFoldersInjected>) {
  const list = useSource(workspaces)
  const current = list.items.find(item => item.sessionIds.includes(sessionId))
  const shown = [
    ...current === undefined ? [] : [current],
    ...list.items.filter(item => item !== current),
  ].slice(0, MAX_FOLDERS)
  const facts = useFolders(desk, shown.map(item => item.path))
  const projects = useCell(panels.projects)
  const [error, setError] = useState<string | null>(null)
  const currentFacts = current === undefined ? undefined : facts.get(current.path)
  // The chat's project (Projects): AGENTS.md of this folder is one of its files.
  const project = projects?.projects.find(p => p.sessionIds.includes(sessionId))
  const files = project?.files ?? []
  const isAgents = (file: string) => /(^|[\\/])AGENTS\.md$/iu.test(file)
  const agentsOn = files.some(isAgents)
  const toggleAgents = async () => {
    if (current === undefined) return
    const agentsPath = `${current.path.replace(/[\\/]+$/u, '')}${current.path.includes('\\') ? '\\' : '/'}AGENTS.md`
    if (project !== undefined) {
      setError(await panels.saveProject(project.id, { files: agentsOn ? files.filter(file => !isAgents(file)) : [...files, agentsPath] }))
      return
    }
    // No project yet: make one for this folder, holding this chat.
    const name = current.path.replace(/[\\/]+$/u, '').split(/[\\/]/u).at(-1) ?? current.path
    const created = await panels.createProject(name, current.path)
    const id = panels.selectedProject.get()
    if (created !== null || id === null) { setError(created); return }
    setError(await panels.assignChat(sessionId, id) ?? await panels.saveProject(id, { files: [agentsPath] }))
  }
  const status = (path: string) => {
    const info = facts.get(path)
    if (info === undefined) return '…'
    if (!info.exists) return 'folder not found'
    if (!info.isRepo) return 'not a git repo'
    const changed = info.changed === null ? '' : info.changed === 0 ? ' · clean' : ` · ${info.changed} changed`
    return `⎇ ${info.branch ?? 'detached'}${changed}`
  }
  return (
    <div className={rd.heroFolders} data-tl-folders="">
      <div className={rd.folderList} role="list" aria-label="Folder">
        {shown.map(item => (
          <button
            key={item.workspaceId}
            type="button"
            role="listitem"
            className={rd.folder}
            aria-current={item === current ? 'true' : undefined}
            onClick={() => { if (item !== current) openFolder(item.workspaceId) }}
          >
            <span className={rd.folderName}>
              <span className={rd.folderTitle}>{item.title}</span>
              <span className={rd.folderPath}>{tildePath(item.path)}</span>
            </span>
            <span className={rd.folderGit} data-dirty={(facts.get(item.path)?.changed ?? 0) > 0 ? '' : undefined}>{status(item.path)}</span>
          </button>
        ))}
        <button type="button" role="listitem" className={rd.folder} onClick={() => { void addFolder() }}>
          <span className={rd.folderName}><span className={rd.folderTitle}>Open another folder…</span></span>
        </button>
      </div>
      {current !== undefined && (
        <div className={rd.heroChips}>
          <button
            type="button"
            className={rd.chip}
            aria-pressed={agentsOn}
            disabled={currentFacts?.hasAgentsMd !== true && !agentsOn}
            title={currentFacts?.hasAgentsMd === true
              ? (agentsOn ? 'AGENTS.md goes into the first message of new chats in this project. Click to stop.' : 'Put AGENTS.md into the first message of new chats in this chat’s project (made for this folder if needed).')
              : 'This folder has no AGENTS.md.'}
            onClick={() => { void toggleAgents() }}
          >
            {agentsOn ? '✓ ' : ''}Load AGENTS.md
          </button>
          {error !== null && <span className={rd.badText}>{error}</span>}
        </div>
      )}
    </div>
  )
}
