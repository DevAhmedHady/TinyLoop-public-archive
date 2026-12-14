/**
 * TinyLoop: Windows DPAPI protection for the credentials document.
 *
 * On Windows the document is stored as a header line plus the base64 of the
 * DPAPI-protected (CurrentUser scope) UTF-8 text, so the keys it holds cannot
 * be read from the file by another user account or from a copy of the file on
 * another machine. Other platforms keep the plain document. A plain document
 * found on Windows is read as before and rewritten protected by the caller.
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'

/** First line of a protected document. */
export const PROTECTED_HEADER = '# tinyloop-dpapi v1 (Windows-protected; edit through Settings > Models)'

/** Whether documents are protected on this platform. */
export const PROTECTION_ENABLED = process.platform === 'win32'

const ENTROPY = 'tinyloop-credentials-v1'

/** The last document this process sealed or opened, so re-reads of the same bytes skip DPAPI. */
let lastSealed: { stored: string; text: string } | undefined

function runPowerShell(script: string, input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        // stderr is a PowerShell message; it never holds the document because input travels on stdin.
        if (error) reject(new Error(`credentials-local: DPAPI call failed: ${stderr.trim() || error.message}`))
        else resolve(stdout.trim())
      })
    child.stdin?.end(input)
  })
}

const PREAMBLE = '$ErrorActionPreference=\'Stop\'; Add-Type -AssemblyName System.Security; '
  + `$e=[Text.Encoding]::UTF8.GetBytes('${ENTROPY}'); $in=[Console]::In.ReadToEnd().Trim(); `

/**
 * Protect a document text for storage.
 * @param text - the plain YAML document.
 * @returns the on-disk text (unchanged where protection is off).
 */
export async function protectText(text: string): Promise<string> {
  if (!PROTECTION_ENABLED) return text
  const sealed = await runPowerShell(PREAMBLE
    + '[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Convert]::FromBase64String($in),$e,\'CurrentUser\'))',
  Buffer.from(text, 'utf8').toString('base64'))
  const stored = `${PROTECTED_HEADER}\n${sealed}\n`
  lastSealed = { stored, text }
  return stored
}

/**
 * Recover the plain document text from its on-disk form.
 * @param stored - file contents.
 * @returns the plain text and whether the file was protected.
 */
export async function unprotectText(stored: string): Promise<{ text: string; protected: boolean }> {
  if (!stored.startsWith(PROTECTED_HEADER)) return { text: stored, protected: false }
  // Reloads after this process's own writes see the same bytes; skip the DPAPI round trip.
  if (lastSealed?.stored === stored) return { text: lastSealed.text, protected: true }
  const sealed = stored.slice(PROTECTED_HEADER.length).trim()
  const plain = await runPowerShell(PREAMBLE
    + '[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($in),$e,\'CurrentUser\'))',
  sealed)
  const text = Buffer.from(plain, 'base64').toString('utf8')
  lastSealed = { stored, text }
  return { text, protected: true }
}

/**
 * Read the credentials document and return its plain text.
 * @param filename - document path.
 * @returns the plain text and whether the file was protected.
 */
export async function readDocument(filename: string): Promise<{ text: string; protected: boolean }> {
  return unprotectText(await readFile(filename, 'utf8'))
}
