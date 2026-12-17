import { existsSync } from 'node:fs'
import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, type BrowserContext } from 'playwright-core'
import { HOME } from './home.ts'
import { installBrowser } from './tools.ts'

const FOLDER = join(HOME, 'signins')

const fileOf = (url: string) => join(FOLDER, `${new URL(url).host.replace(':', '_')}.json`)

/** Spread into a new page or context, so it starts signed in. */
export function savedSignIn(url: string): { storageState?: string } {
  const file = fileOf(url)
  return existsSync(file) ? { storageState: file } : {}
}

export async function forgetSignIn(url: string): Promise<string> {
  const { host } = new URL(url)
  for (const left of ['open', 'unsaved'])
    await rm(`${fileOf(url)}.${left}`, { recursive: true, force: true })
  if (!existsSync(fileOf(url))) return `There's no sign-in saved for ${host}.`
  await rm(fileOf(url))
  return `Forgot the sign-in for ${host}. Sign out in the app too if it should stop working.`
}

export async function signIn(url: string): Promise<string> {
  const { host } = new URL(url)
  const profile = `${fileOf(url)}.unsaved`
  // Left by a save that failed: what the user did in the window is still in it.
  if (!existsSync(profile)) {
    const open = `${fileOf(url)}.open`
    await rm(open, { recursive: true, force: true })
    await mkdir(open, { recursive: true, mode: 0o700 })
    await waitInWindow(url, open).catch(async (error) => {
      await rm(open, { recursive: true, force: true })
      throw error
    })
    await rename(open, profile)
  }
  try {
    await save(url, profile)
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error)
    throw new Error(
      `Couldn't save it. The sign-in is kept, so run signin again and it's read without signing in again. ${why}`,
    )
  }
  await rm(profile, { recursive: true, force: true })
  return `Saved. Every run at ${host} now starts as that window was left.`
}

async function waitInWindow(url: string, profile: string): Promise<void> {
  const { host } = new URL(url)
  const context = await openProfile(profile, false)
  const page = context.pages()[0] ?? (await context.newPage())
  await page.goto(url)
  console.log(`Sign in to ${host} in the window that opened, then close the window.`)
  let quit = false
  context.on('close', () => (quit = true))
  while (!quit && context.pages().length) await new Promise((done) => setTimeout(done, 500))
  await context.close().catch(() => {})
}

// Once the window is closed: Playwright opens and closes a tab of its own to read a context, which
// takes the window away from whoever is typing in it.
async function save(url: string, profile: string): Promise<void> {
  const context = await openProfile(profile, true)
  try {
    // An empty page has the site's storage without the app, which would go on changing it.
    await context.route('**', (route) => route.fulfill({ contentType: 'text/html', body: '' }))
    const page = await context.newPage()
    await page.goto(url)
    const left = await page.evaluate(emptyBigStores, BIGGEST_STORE)
    if (left.length)
      console.log(`Left out what the app had cached, which it loads again: ${left.join(', ')}.`)
    const state = await context.storageState({ indexedDB: true })
    await writeFile(fileOf(url), JSON.stringify(state), { mode: 0o600 })
    await chmod(fileOf(url), 0o600)
  } finally {
    await context.close()
  }
}

// Chrome gives out exporting an app's cached data at around 80 MB, and a sign-in is tiny.
const BIGGEST_STORE = 5_000_000

async function emptyBigStores(biggest: number): Promise<string[]> {
  const done = <T>(request: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  const emptied: string[] = []
  for (const { name } of await indexedDB.databases()) {
    if (!name) continue
    const db = await done(indexedDB.open(name))
    for (const store of db.objectStoreNames) {
      const rows = await done(db.transaction(store).objectStore(store).getAll())
      let size = 0
      for (const row of rows) size += JSON.stringify(row)?.length ?? 0
      if (size <= biggest) continue
      await done(db.transaction(store, 'readwrite').objectStore(store).clear())
      emptied.push(`${store} (${Math.round(size / 1_000_000)} MB)`)
    }
    db.close()
  }
  return emptied
}

async function openProfile(profile: string, headless: boolean): Promise<BrowserContext> {
  const open = (channel: 'chrome' | 'chromium') =>
    chromium.launchPersistentContext(profile, {
      channel,
      headless,
      ...(headless ? { serviceWorkers: 'block' } : { viewport: null }),
    })
  try {
    return await open('chrome')
  } catch {
    await installBrowser('chromium')
    return open('chromium')
  }
}
