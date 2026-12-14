import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_FILE_BYTES, parseProjects, ProjectStore } from '../src/projects.ts'

describe('ProjectStore', () => {
  it('keeps folders, projects and chat membership across restarts', () => {
    const data = mkdtempSync(join(tmpdir(), 'tl-proj-'))
    const store = new ProjectStore(data)
    let changes = 0
    store.onChange(() => { changes++ })
    const work = store.createFolder('  Work  ')
    const side = store.createFolder('Side')
    const app = store.create('App rewrite', '/repos/app')
    const notes = store.create('Notes')
    store.update(app.id, { folderId: work.id, instructions: 'Use tabs.', pinned: true, workspaces: ['/repos/app', '/repos/api', '/repos/app/'] })
    store.moveFolder(side.id, work.id)
    store.renameFolder(work.id, 'Clients')
    store.assign('s1', app.id)
    store.assign('s2', app.id)
    store.assign('s1', notes.id)

    const again = new ProjectStore(data)
    expect(again.all().folders.map(f => f.name)).toEqual(['Side', 'Clients'])
    expect(again.get(app.id)).toMatchObject({
      name: 'App rewrite', folderId: work.id, instructions: 'Use tabs.', pinned: true,
      workspaces: [resolve('/repos/app'), resolve('/repos/api')], sessionIds: ['s2'],
    })
    expect(again.projectOf('s1')?.id).toBe(notes.id)
    expect(again.projectOf('s3')).toBeUndefined()

    again.deleteFolder(work.id)
    expect(again.get(app.id).folderId).toBeNull()
    again.assign('s2', null)
    again.remove(notes.id)
    expect(again.all().projects.map(p => p.id)).toEqual([app.id])
    expect(again.projectOf('s2')).toBeUndefined()
    expect(changes).toBe(10)
    expect(() => store.create('   ')).toThrow(/empty/u)
    expect(() => again.update(app.id, { folderId: 'missing' })).toThrow(/folder not found/u)
    expect(() => { again.assign('s9', 'missing') }).toThrow(/project not found/u)
  })

  it('reads the first format (one project per folder, keyed by path)', () => {
    const state = parseProjects({
      folders: [{ id: 'f1', name: 'Work' }],
      projects: { 'C:\\repos\\app': { folderId: 'f1', instructions: 'Hi', files: ['a.md'], pinned: true } },
    })
    expect(state.projects).toHaveLength(1)
    expect(state.projects[0]).toMatchObject({ name: 'app', folderId: 'f1', instructions: 'Hi', files: ['a.md'], workspaces: ['C:\\repos\\app'], sessionIds: [] })
  })

  it('adds instructions and capped text files to the first message of chats in the project', () => {
    const data = mkdtempSync(join(tmpdir(), 'tl-proj-'))
    const repo = mkdtempSync(join(tmpdir(), 'tl-proj-repo-'))
    const elsewhere = mkdtempSync(join(tmpdir(), 'tl-proj-docs-'))
    mkdirSync(join(repo, 'docs'))
    writeFileSync(join(repo, 'docs', 'style.md'), 'Short names.\r\n')
    writeFileSync(join(repo, 'big.txt'), 'x'.repeat(MAX_FILE_BYTES + 1))
    writeFileSync(join(repo, 'logo.png'), Buffer.from([0x89, 0x50, 0x00, 0x01]))
    writeFileSync(join(elsewhere, 'brief.md'), 'Ship by Friday.')
    const store = new ProjectStore(data)
    const project = store.create('Site', repo)
    store.assign('chat-1', project.id)
    expect(store.preamble('chat-1')).toBe('')
    store.update(project.id, {
      instructions: 'Answer briefly.',
      files: ['docs/style.md', 'big.txt', 'logo.png', 'gone.md', join(elsewhere, 'brief.md'), 'docs/style.md'],
    })

    expect(store.fileInfo(project.id).map(f => [f.included, f.reason])).toEqual([
      [true, null], [false, 'over 24 KB'], [false, 'binary file'], [false, 'not found'], [true, null],
    ])
    const text = store.preamble('chat-1')
    expect(text.startsWith('<project name="Site">\nAnswer briefly.\n</project>\n\n<project_file path="docs/style.md">\nShort names.\n</project_file>\n\n')).toBe(true)
    expect(text).toContain('Ship by Friday.\n</project_file>\n\n')
    expect(store.preamble('chat-2')).toBe('')

    const loose = store.create('No folder yet')
    store.update(loose.id, { files: ['notes.md'] })
    expect(store.fileInfo(loose.id)[0]?.reason).toBe('add a folder or use a full path')
  })
})
