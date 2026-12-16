import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { z } from 'zod'
import { phoneApp } from './app.ts'
import type { Node } from './tree.ts'

const run = promisify(execFile)
const BIG = { maxBuffer: 64 * 1024 * 1024 }

export async function simctl(...args: string[]): Promise<string> {
  if (process.platform !== 'darwin') throw new Error('The iPhone simulator only runs on a Mac.')
  try {
    return (await run('xcrun', ['simctl', ...args], BIG)).stdout
  } catch (error) {
    const said = (error as { stderr?: string }).stderr ?? ''
    if (/unable to find utility|no developer tools/i.test(said))
      throw new Error('The iPhone simulator comes with Xcode. Install Xcode, then open it once.')
    throw new Error(said.trim() || String(error))
  }
}

interface Device {
  udid: string
  name: string
  booted: boolean
  type: string
}

async function devices(): Promise<Device[]> {
  const listed = z
    .object({
      devices: z.record(
        z.string(),
        z.array(
          z.object({
            udid: z.string(),
            name: z.string(),
            state: z.string(),
            deviceTypeIdentifier: z.string(),
            isAvailable: z.boolean().optional(),
          }),
        ),
      ),
    })
    .parse(JSON.parse(await simctl('list', 'devices', '-j')))
  return Object.entries(listed.devices)
    .filter(([runtime]) => runtime.includes('.iOS-'))
    .flatMap(([, some]) => some)
    .filter((d) => d.isAvailable !== false)
    .map((d) => ({
      udid: d.udid,
      name: d.name,
      booted: d.state === 'Booted',
      type: d.deviceTypeIdentifier,
    }))
}

const installed = (device: Device, bundle: string) =>
  simctl('get_app_container', device.udid, bundle).then(
    () => true,
    () => false,
  )

async function pickDevice(bundle: string, wanted?: string): Promise<Device> {
  const all = await devices()
  const list = (some: Device[]) => some.map((d) => `  ${d.name}  ${d.udid}`).join('\n')
  if (wanted) {
    const named = all.filter((d) => d.udid === wanted || d.name === wanted)
    const device = named.find((d) => d.booted) ?? named[0]
    if (!device) throw new Error(`There's no simulator called "${wanted}". There's:\n${list(all)}`)
    if (!device.booted) {
      console.error(`Starting the ${device.name} simulator…`)
      await simctl('bootstatus', device.udid, '-b')
    }
    if (await installed(device, bundle)) return device
    throw new Error(
      `${bundle} isn't installed on the ${device.name} simulator. Build and run it there.`,
    )
  }
  const booted = all.filter((d) => d.booted)
  if (!booted.length)
    throw new Error(
      'No iPhone simulator is running. Run the app in one, then try again, or name one: ios://com.acme.app?device=iPhone 17 Pro',
    )
  const having: Device[] = []
  for (const device of booted) if (await installed(device, bundle)) having.push(device)
  const [only] = having
  if (!only)
    throw new Error(
      `${bundle} isn't installed on a running simulator (${booted.map((d) => d.name).join(', ')}).`,
    )
  if (having.length > 1)
    throw new Error(
      `${bundle} is on several running simulators. Say which, like ios://${bundle}?device=${only.udid}\n${list(having)}`,
    )
  return only
}

export interface Screen {
  width: number
  height: number
  scale: number
  radius: number
}

async function screenOf(device: Device): Promise<Screen> {
  const { devicetypes } = z
    .object({ devicetypes: z.array(z.object({ identifier: z.string(), bundlePath: z.string() })) })
    .parse(JSON.parse(await simctl('list', 'devicetypes', '-j')))
  const type = devicetypes.find((d) => d.identifier === device.type)
  if (!type) throw new Error(`Xcode doesn't know the ${device.name} simulator's screen.`)
  const read = async (file: string, key: string) => {
    const path = join(type.bundlePath, 'Contents', 'Resources', file)
    return Number((await run('plutil', ['-extract', key, 'raw', path])).stdout)
  }
  const scale = await read('profile.plist', 'mainScreenScale')
  return {
    width: Math.round((await read('profile.plist', 'mainScreenWidth')) / scale),
    height: Math.round((await read('profile.plist', 'mainScreenHeight')) / scale),
    scale,
    // Phones with a home button have square corners, and no radius to read.
    radius: await read('capabilities.plist', 'capabilities.DeviceCornerRadius').catch(() => 0),
  }
}

const SOURCE = fileURLToPath(
  new URL(`${import.meta.url.endsWith('.ts') ? '../../' : '../'}ios`, import.meta.url),
)

// Built once for each version of Xcode, as a UI test only runs with the one that built it.
export async function buildRunner(): Promise<string> {
  const xcode = await run('xcodebuild', ['-version']).then(
    ({ stdout }) => stdout,
    () => {
      throw new Error(
        'Recording an iPhone app needs Xcode. Install it from the App Store, open it once, then run: sudo xcode-select -s /Applications/Xcode.app',
      )
    },
  )
  const hash = createHash('sha256').update(xcode)
  for (const name of [
    'Runner/Runner.swift',
    'Runner/Synth.h',
    'Runner/Synth.m',
    'Runner.xcodeproj/project.pbxproj',
  ])
    hash.update(await readFile(join(SOURCE, name)))
  const cache = join(homedir(), '.cache', 'product-demo-agent-toolkit')
  const built = join(cache, `ios-runner-${hash.digest('hex').slice(0, 12)}`)
  const testRun = async () => {
    const name = (await readdir(built)).find((file) => file.endsWith('.xctestrun'))
    if (!name) throw new Error(`${built} has no test run in it. Delete it, then try again.`)
    return join(built, name)
  }
  if (existsSync(built)) return testRun()

  console.error('Building the iPhone runner (once)…')
  await mkdir(cache, { recursive: true })
  const work = await mkdtemp(join(tmpdir(), 'product-demo-runner-'))
  try {
    await cp(SOURCE, work, { recursive: true })
    await run(
      'xcodebuild',
      // prettier-ignore
      ['build-for-testing', '-project', join(work, 'Runner.xcodeproj'), '-scheme', 'Runner',
        '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', join(work, 'out')],
      BIG,
    ).catch(async (error: { stdout?: string }) => {
      const log = join(cache, 'ios-runner.log')
      await writeFile(log, error.stdout ?? String(error))
      throw new Error(`Couldn't build the iPhone runner. Xcode's log is ${log}.`)
    })
    const products = join(work, 'out', 'Build', 'Products')
    const name = (await readdir(products)).find((file) => file.endsWith('.xctestrun'))
    // Xcode films every UI test by default, which would be a second recording of the same screen.
    for (const [key, value] of Object.entries({
      PreferredScreenCaptureFormat: 'screenshots',
      SystemAttachmentLifetime: 'keepNever',
      UserAttachmentLifetime: 'keepNever',
    })) {
      const path = `TestConfigurations.0.TestTargets.0.${key}`
      await run('plutil', ['-replace', path, '-string', value, join(products, name ?? '')])
    }
    await rename(products, `${built}.part`).catch(() =>
      cp(products, `${built}.part`, { recursive: true }),
    )
    await rename(`${built}.part`, built)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
  return testRun()
}

async function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer()
    server.on('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => done(typeof address === 'object' && address ? address.port : 0))
    })
  })
}

// When it began and ended, on this process's performance clock.
export interface Done {
  began: number
  ended: number
}

interface Answer {
  [key: string]: unknown
  error?: string | undefined
  started?: number | undefined
  ended?: number | undefined
}

const answerSchema: z.ZodType<Answer> = z.looseObject({
  error: z.string().optional(),
  started: z.number().optional(),
  ended: z.number().optional(),
})

export class Phone {
  readonly udid: string
  readonly name: string
  readonly bundle: string
  readonly screen: Screen
  private readonly port: number
  private readonly token: string
  private readonly runner: ChildProcess
  private readonly results: string
  private readonly beat: NodeJS.Timeout
  private turn: Promise<unknown> = Promise.resolve()

  private constructor(
    device: Device,
    bundle: string,
    screen: Screen,
    runner: { port: number; token: string; process: ChildProcess; results: string },
  ) {
    this.udid = device.udid
    this.name = device.name
    this.bundle = bundle
    this.screen = screen
    this.port = runner.port
    this.token = runner.token
    this.runner = runner.process
    this.results = runner.results
    this.beat = setInterval(() => void this.ask({ do: 'ping' }).catch(() => {}), 15_000)
    this.beat.unref()
  }

  static async open(app: string): Promise<Phone> {
    const { bundle, device: wanted } = phoneApp(app)
    const device = await pickDevice(bundle, wanted)
    const screen = await screenOf(device)
    const testRun = await buildRunner()
    const port = await freePort()
    const token = randomBytes(24).toString('hex')
    const results = await mkdtemp(join(tmpdir(), 'product-demo-results-'))
    const child = spawn(
      'xcodebuild',
      // prettier-ignore
      ['test-without-building', '-xctestrun', testRun, '-destination', `id=${device.udid}`,
        '-resultBundlePath', join(results, 'run.xcresult')],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        // xcodebuild hands the test what's after TEST_RUNNER_.
        env: { ...process.env, TEST_RUNNER_DEMO_PORT: String(port), TEST_RUNNER_DEMO_TOKEN: token },
      },
    )
    let said = ''
    const keep = (chunk: Buffer) => (said = (said + chunk).slice(-4000))
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    const phone = new Phone(device, bundle, screen, { port, token, process: child, results })
    try {
      const until = performance.now() + 180_000
      for (;;) {
        if (child.exitCode !== null || performance.now() > until)
          throw new Error(`The iPhone runner didn't start on ${device.name}:\n${said.trim()}`)
        if (
          await phone.ask({ do: 'ping' }).then(
            () => true,
            () => false,
          )
        )
          break
        await new Promise((done) => setTimeout(done, 200))
      }
      // The clock and full battery of Apple's own pictures, so takes shot at different times match.
      // prettier-ignore
      await simctl('status_bar', device.udid, 'override', '--time', '9:41', '--batteryState', 'discharging',
        '--batteryLevel', '100', '--wifiBars', '3', '--cellularBars', '4')
      await phone.relaunch()
      return phone
    } catch (error) {
      await phone.close()
      throw error
    }
  }

  // One at a time: the runner can only do one thing, and a ping mustn't land inside a touch.
  ask(what: Record<string, unknown>): Promise<Answer> {
    const next = this.turn.then(async () => {
      const response = await fetch(`http://127.0.0.1:${this.port}/`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.token}` },
        body: JSON.stringify(what),
        signal: AbortSignal.timeout(60_000),
      })
      const answer = answerSchema.parse(await response.json())
      if (answer.error) throw new Error(answer.error)
      return answer
    })
    this.turn = next.catch(() => {})
    return next
  }

  private async act(what: Record<string, unknown>): Promise<Done> {
    const { started = 0, ended = 0 } = await this.ask(what)
    return { began: started - performance.timeOrigin, ended: ended - performance.timeOrigin }
  }

  async relaunch(): Promise<void> {
    // Opened over another app, iOS puts a link back to it in the status bar.
    await this.home()
    await new Promise((done) => setTimeout(done, 700))
    await simctl('launch', '--terminate-running-process', this.udid, this.bundle)
    const { running } = await this.ask({ do: 'app', bundle: this.bundle })
    if (!running) throw new Error(`${this.bundle} didn't open.`)
  }

  // Whether the app was in front when its tree was last read.
  front = true

  async tree(alerts = false): Promise<Node[]> {
    const { nodes, front } = await this.ask({ do: 'tree', alerts })
    this.front = front === true
    return nodes as Node[]
  }

  async cells(cols: number, rows: number): Promise<number[]> {
    const { cells } = await this.ask({ do: 'cells', cols, rows })
    return cells as number[]
  }

  touch(strokes: [number, number, number][][]): Promise<Done> {
    return this.act({ do: 'touch', strokes })
  }

  keys(text: string, perSecond: number): Promise<Done> {
    return this.act({ do: 'keys', text, perSecond })
  }

  home(): Promise<Done> {
    return this.act({ do: 'home' })
  }

  async openUrl(url: string): Promise<void> {
    await simctl('openurl', this.udid, url)
  }

  async screenshot(file: string): Promise<void> {
    await simctl('io', this.udid, 'screenshot', '--mask=ignored', file)
    await run('sips', ['--resampleWidth', String(this.screen.width * 2), file])
  }

  async close(): Promise<void> {
    clearInterval(this.beat)
    const gone = new Promise((done) => {
      if (this.runner.exitCode !== null || this.runner.signalCode !== null) done(true)
      this.runner.once('exit', done)
    })
    await this.ask({ do: 'end' }).catch(() => {})
    const stuck = setTimeout(() => this.runner.kill('SIGKILL'), 8000)
    await gone
    clearTimeout(stuck)
    await simctl('status_bar', this.udid, 'clear').catch(() => {})
    await rm(this.results, { recursive: true, force: true })
  }
}
