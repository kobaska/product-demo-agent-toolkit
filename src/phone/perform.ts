import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Config } from '../config.ts'
import { describeStep, stepTarget, type Film, type Point, type Step, type Target } from '../film.ts'
import type { Performer, Recording } from '../performer.ts'
import { findFfmpeg } from '../tools.ts'
import { Finger } from './finger.ts'
import { pastSplash, watchPhone } from './settle.ts'
import { Phone } from './simulator.ts'
import { isField, keyboardOf, locate, middle, outOfReach, type Node } from './tree.ts'

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
const FIND_MS = 10_000
// Clear of the status bar, and of the home indicator, where a swipe goes to the home screen.
const EDGE = 70

const KEYS: Record<string, string> = {
  Enter: '\n',
  Return: '\n',
  Backspace: '\u0008',
  Tab: '\t',
  Space: ' ',
}

export function cantOnPhone(step: Step): string | undefined {
  if ('select' in step) return 'a phone has no <select>: tap the control, then tap the option.'
  if ('upload' in step)
    return "a phone has no upload step: put the file on the simulator first (xcrun simctl addmedia), then tap through the app's own picker."
  if ('click' in step && step.right)
    return 'a phone has no right click: use "hold" for a long press.'
  if ('click' in step && step.modifiers?.length) return 'a phone has no modifier keys.'
  if ('press' in step && step.press !== 'Home' && !KEYS[step.press])
    return `a phone has no ${step.press} key: use ${Object.keys(KEYS).join(', ')} or Home.`
  if ('visit' in step && !/^[a-z][\w+.-]*:/i.test(step.visit))
    return 'a phone opens whole links: give one the app answers, like acme://orders/12.'
  return undefined
}

export type Find = (target: Target) => Promise<Node>

export function finderFor(
  phone: Phone,
  finger: Finger,
  mode: Config['mode'],
  note: (warning: string) => void,
): Find {
  return async (target) => {
    const until = performance.now() + FIND_MS
    let moved = 0
    for (;;) {
      const late = performance.now() > until
      const nodes = await phone.tree()
      const node =
        locate(nodes, target, mode, note) ??
        (late ? undefined : locate(await phone.tree(true), target, mode, note))
      const where = node && outOfReach(nodes, node, phone.screen)
      if (node && (!where || moved >= 12)) return node
      if (node && where) {
        await bring(phone, finger, nodes, node, where)
        moved++
        continue
      }
      if (late) throw new Error('Nothing on the screen matches it.')
      await sleep(150)
    }
  }
}

async function bring(
  phone: Phone,
  finger: Finger,
  nodes: Node[],
  node: Node,
  where: 'above' | 'below' | 'left' | 'right',
): Promise<void> {
  const { width, height } = phone.screen
  const { x, y } = middle(node)
  if (where === 'left' || where === 'right') {
    const by = Math.max(-width * 0.7, Math.min(width * 0.7, width / 2 - x))
    return finger.swipe({ x: width / 2 - by / 2, y }, { x: width / 2 + by / 2, y })
  }
  await scroll(phone, finger, nodes, y - height / 2)
}

async function scroll(
  phone: Phone,
  finger: Finger,
  nodes: Node[],
  pixels: number,
  pane?: Node,
): Promise<void> {
  const [left = 0, top = 0, width = 0, height = 0] = pane?.box ?? [
    0,
    0,
    phone.screen.width,
    phone.screen.height,
  ]
  const bottom = keyboardOf(nodes)?.box[1] ?? phone.screen.height
  const from = Math.max(top + 10, EDGE + 40)
  const to = Math.min(top + height - 10, bottom - 10, phone.screen.height - EDGE - 30)
  const x = left + width / 2
  if (to - from < 60) throw new Error("There's no room on the screen to scroll it.")
  let rest = Math.abs(pixels)
  while (rest > 1) {
    const by = Math.min(rest, (to - from) * 0.8)
    const middle = (from + to) / 2
    const [start, end] =
      pixels > 0 ? [middle + by / 2, middle - by / 2] : [middle - by / 2, middle + by / 2]
    await finger.swipe({ x, y: start }, { x, y: end })
    rest -= by
  }
}

const within = (node: Node, at: Point | undefined): Point => {
  const [x = 0, y = 0, width = 0, height = 0] = node.box
  return { x: x + width * (at?.x ?? 0.5), y: y + height * (at?.y ?? 0.5) }
}

export async function actOnPhone(
  phone: Phone,
  finger: Finger,
  step: Step,
  find: Find,
  note: (warning: string) => void,
): Promise<void> {
  const cant = cantOnPhone(step)
  if (cant) throw new Error(`Not on a phone: ${cant}`)
  if ('visit' in step) {
    await finger.onTime()
    await phone.openUrl(step.visit)
    // iOS asks the first time, a moment after the link is opened.
    const until = performance.now() + 1500
    for (;;) {
      const ask = (await phone.tree(true)).find((n) => n.type === 9 && n.label === 'Open')
      if (ask) await finger.tap(middle(ask))
      if (ask || performance.now() > until) break
      await sleep(150)
    }
  } else if ('click' in step) {
    const node = await find(step.click)
    await finger.tap(within(node, step.at), {
      double: step.double ?? false,
      ...(step.hold ? { hold: step.hold } : {}),
    })
  } else if ('fill' in step) {
    await fill(phone, finger, await find(step.fill), step.text, note)
  } else if ('type' in step) {
    await finger.type(step.type)
  } else if ('press' in step) {
    if (step.press === 'Home') {
      await finger.onTime()
      await phone.home()
    } else await finger.type(KEYS[step.press] ?? '')
  } else if ('hover' in step) {
    await find(step.hover)
    await finger.onTime()
    if (!finger.passing) await sleep((step.seconds ?? 1.2) * 1000)
  } else if ('drag' in step) {
    const from = within(await find(step.drag), step.at)
    const to = within(await find(step.to), step.toAt)
    await finger.swipe(from, to, { hold: step.hold ?? 0.1 })
  } else if ('draw' in step) {
    const on = await find(step.draw)
    await finger.draw(step.strokes.map((stroke) => stroke.map((point) => within(on, point))))
  } else if ('scroll' in step) {
    const pane = step.in && (await find(step.in))
    const pixels = step.pixels ?? 400
    await scroll(phone, finger, await phone.tree(), step.scroll === 'down' ? pixels : -pixels, pane)
  } else if ('wait' in step) {
    await finger.onTime()
    if (typeof step.wait === 'number') return void (await sleep(step.wait * 1000))
    const { text, gone = false } = step.wait
    const until = performance.now() + 30_000
    while (Boolean(locate(await phone.tree(true), { text }, 'just_do_it', () => {})) === gone) {
      if (performance.now() > until)
        throw new Error(`"${text}" ${gone ? 'never went' : 'never came'}.`)
      await sleep(150)
    }
  }
}

async function fill(
  phone: Phone,
  finger: Finger,
  field: Node,
  text: string,
  note: (warning: string) => void,
): Promise<void> {
  if (!isField(field)) throw new Error("It isn't a field to type into.")
  const value = field.value === field.placeholder ? '' : field.value
  const due = finger.due
  if (due !== undefined) finger.due = due - 750
  // At its end, where the caret has to be to delete what's there. One that's empty and has the
  // caret already would only bring up iOS's Paste menu.
  if (value || !field.focused)
    await finger.tap(within(field, value ? { x: 0.96, y: 0.8 } : undefined))
  finger.due = due
  finger.landed = undefined
  await sleep(450)
  if (!keyboardOf(await phone.tree()))
    note(
      "the on-screen keyboard didn't show, so the video won't have it. In the Simulator app, turn off I/O > Keyboard > Connect Hardware Keyboard.",
    )
  await finger.erase([...value].length)
  await finger.type(text)
}

export async function phonePerformer(film: Film, config: Config): Promise<Performer> {
  for (const [i, step] of film.steps.entries()) {
    const cant = cantOnPhone(step)
    if (cant) throw new Error(`Step ${i + 1} (${describeStep(step)}) can't be done: ${cant}`)
  }
  const phone = await Phone.open(film.app)
  const finger = new Finger(phone)
  const settler = watchPhone(phone)
  let camera: ChildProcess | undefined
  try {
    await pastSplash(phone)
    await settler.settled({ beat: 400 })
  } catch (error) {
    await phone.close()
    throw error
  }
  return {
    viewport: { width: phone.screen.width, height: phone.screen.height },
    device: { name: phone.name, scale: phone.screen.scale, radius: phone.screen.radius },
    cue: finger,
    trail: finger.trail,
    keys: finger.keys,
    addresses: finger.addresses,
    touches: finger.touches,
    mark: () => settler.mark(),
    settled: (options) => settler.settled(options),
    act: (step, note) =>
      actOnPhone(phone, finger, step, finderFor(phone, finger, config.mode, note), note),
    boxOf: async (step, note) => {
      const target = stepTarget(step)
      if (!target)
        throw new Error('Its highlight needs a box: the step has no element to point at.')
      return (await finderFor(phone, finger, config.mode, note)(target)).box
    },
    still: (file) => phone.screenshot(file),
    wait: async (ms) => void (await sleep(ms)),
    record: async (dir) => {
      const recording = await record(phone, dir)
      camera = recording.camera
      return recording
    },
    close: async () => {
      camera?.kill('SIGINT')
      await phone.close()
    },
  }
}

async function record(phone: Phone, dir: string): Promise<Recording & { camera: ChildProcess }> {
  const raw = join(dir, 'raw.mov')
  const camera = spawn(
    'xcrun',
    ['simctl', 'io', phone.udid, 'recordVideo', '--codec=h264', '--mask=ignored', '--force', raw],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  const over = once(camera, 'exit')
  const started = await new Promise<number>((done, fail) => {
    let said = ''
    camera.stderr.on('data', (chunk: Buffer) => {
      said += chunk
      if (said.includes('Recording started')) done(performance.now())
    })
    camera.on('error', fail)
    camera.on('exit', () => fail(new Error(`The simulator didn't record: ${said.trim()}`)))
  })
  return {
    camera,
    started,
    stop: async () => {
      const end = (performance.now() - started) / 1000
      camera.kill('SIGINT')
      await over
      const frames = await framesOf(raw, dir, phone.screen.width * 2)
      await rm(raw)
      return { frames, end }
    },
  }
}

// The simulator only records the screen when it changes, so each frame keeps its own time. Two
// pixels to a point is as big as a phone gets in any video.
async function framesOf(
  raw: string,
  dir: string,
  width: number,
): Promise<{ file: string; at: number }[]> {
  await mkdir(join(dir, 'frames'), { recursive: true })
  const ffmpeg = spawn(
    await findFfmpeg(),
    // showinfo says each frame's own time; after it they're only counted, since ffmpeg rounds two
    // that are a few milliseconds apart to the same one and gives up.
    // prettier-ignore
    ['-hide_banner', '-nostats', '-i', raw, '-vf', `showinfo,settb=1/25,setpts=N,scale=${width}:-2`,
      '-fps_mode', 'passthrough', '-enc_time_base', '1/25', '-q:v', '3',
      '-start_number', '0', join(dir, 'frames', '%06d.jpg')],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  let said = ''
  ffmpeg.stderr.on('data', (chunk: Buffer) => (said += chunk))
  const [code] = await once(ffmpeg, 'close')
  if (code !== 0) throw new Error(`ffmpeg couldn't read the recording:\n${said.slice(-1000)}`)
  return [...said.matchAll(/\bn: *(\d+) .*?pts_time:([\d.]+)/g)].map(([, n = '0', at]) => ({
    file: join('frames', `${n.padStart(6, '0')}.jpg`),
    at: Number(at),
  }))
}
