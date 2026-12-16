import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { readConfig } from '../config.ts'
import { describeStep, type Point, type Step, type Target } from '../film.ts'
import { fractions, strokesOf, type Commands, type Explorer } from '../explore.ts'
import { readLog, writeLog } from '../log.ts'
import { launchBrowser } from '../tools.ts'
import { Finger } from './finger.ts'
import { actOnPhone, cantOnPhone, finderFor, type Find } from './perform.ts'
import { pastSplash, watchPhone } from './settle.ts'
import { Phone } from './simulator.ts'
import {
  at as under,
  inside,
  keyboardOf,
  nameOf,
  outOfReach,
  pinOf,
  roleOf,
  shown,
  write,
  type Node,
  type Shown,
} from './tree.ts'

// Screenshots are saved at twice the screen's points, enough to read small text by.
const ZOOM = 2

interface Aimed {
  target: Target & { locator: string }
  at?: Point
}

export async function explorePhone(app: string, dir: string): Promise<Explorer> {
  const config = await readConfig()
  const browser = await launchBrowser()
  const phone = await Phone.open(app).catch(async (error: unknown) => {
    await browser.close()
    throw error
  })
  const finger = new Finger(phone, true)
  const settler = watchPhone(phone)
  await pastSplash(phone)
  await settler.settled()
  let looks = 0
  let seen: Shown[] = []
  let nodes: Node[] = []

  const aim = async (name: string | undefined, at?: string): Promise<Aimed> => {
    const point = /^(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/.exec(name ?? '')
    if (point) {
      const [x, y] = [Number(point[1]) / ZOOM, Number(point[2]) / ZOOM]
      nodes = await phone.tree(true)
      const node = under(nodes, x, y)
      if (!node || x > phone.screen.width || y > phone.screen.height)
        throw new Error(`${name} isn't on the screen.`)
      const [left = 0, top = 0, width = 1, height = 1] = node.box
      const round = (n: number) => Math.round(n * 1000) / 1000
      return {
        target: { locator: nameOf(node), phone: pinOf(nodes, node) },
        at: { x: round((x - left) / width), y: round((y - top) / height) },
      }
    }
    const node = seen.find(({ ref }) => ref === name?.replace('@', ''))?.node
    if (!node)
      throw new Error(
        'Name an element by its ref from the latest `look`, like @e12, or a point on its screenshot, like 400,820.',
      )
    return {
      target: { locator: nameOf(node), phone: pinOf(nodes, node) },
      ...(at === undefined ? {} : { at: fractions(at) }),
    }
  }

  const logged = async (step: Step, said: string) => {
    const cant = cantOnPhone(step)
    if (cant) throw new Error(`Not on a phone: ${cant}`)
    const log = await readLog()
    const notes: string[] = []
    const note = (warning: string) => void notes.push(warning)
    const find: Find = finderFor(phone, finger, config.mode, note)
    await settler.mark()
    await actOnPhone(phone, finger, step, find, note)
    const settled = await settler.settled()
    if (!settled.settled)
      notes.push(`The screen hadn't settled after 10s: ${settled.waitingOn.join(', ')}.`)
    const n = log.entries.length + 1
    const warning = notes.join(' ')
    log.entries.push({ n, step, at: phone.bundle, ...(warning ? { warning } : {}) })
    await writeLog(log)
    return `${n}. ${said}${warning ? ` ${warning}` : ''}`
  }

  const look = async () => {
    looks++
    const shot = join(dir, `look-${looks}.png`)
    const { width, height } = phone.screen
    nodes = await phone.tree(true)
    const everything = shown(nodes)
    // Nothing behind an alert can be touched.
    const alert = nodes.findLast((node) => roleOf(node) === 'alert')
    const on = alert && new Set([alert, ...inside(nodes, nodes.indexOf(alert))])
    const all = on ? everything.filter(({ node }) => on.has(node)) : everything
    const keyboard = keyboardOf(nodes)
    const covered = keyboard?.box[1] ?? height
    const off = ({ node }: Shown) => {
      const [x = 0, y = 0, w = 0, h = 0] = node.box
      if (x >= width || y >= height || x + w <= 0 || y + h <= 0) return true
      return y >= covered && outOfReach(nodes, node, phone.screen) !== undefined
    }
    // Every ref can be used, on screen or off it: what's acted on is scrolled to.
    seen = all
    const hidden = all.filter(off)
    const bare = all
      .filter((s) => !off(s))
      .map(write)
      .join('\n')
    await phone.screenshot(`${shot}.raw.png`)
    await drawRefs(
      `${shot}.raw.png`,
      shot,
      all.filter((s) => !off(s)),
    )
    return (
      `${phone.bundle} on ${phone.name}${phone.front ? '' : ", which isn't in front: this is the home screen, or what little can be read of another app"}\n${bare}` +
      (alert ? '\n\nAn alert is up, so nothing behind it can be touched.' : '') +
      (keyboard ? '\n\nThe keyboard is up.' : '') +
      (hidden.length
        ? `\n\nOff screen, or under the keyboard: ${hidden.length} more, like ${hidden
            .slice(0, 5)
            .map(({ node }) => nameOf(node))
            .join(', ')}. Scroll to see them.`
        : '') +
      `\n\nScreenshot with refs: ${shot}`
    )
  }

  const drawRefs = async (raw: string, out: string, refs: Shown[]) => {
    const { width, height } = phone.screen
    const page = await browser.newPage({
      viewport: { width: width * ZOOM, height: height * ZOOM },
    })
    try {
      const picture = (await readFile(raw)).toString('base64')
      const boxes = refs
        .filter(({ node }) => !UNMARKED.has(roleOf(node)))
        .map(({ node, ref }) => {
          const [x = 0, y = 0, w = 0, h = 0] = node.box.map((n) => n * ZOOM)
          return `<div style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><b>${ref}</b></div>`
        })
      await page.setContent(
        `<style>body{margin:0}img{width:100%;display:block}div{position:absolute;box-sizing:border-box;outline:2px solid #e5484d}
b{position:absolute;left:-1px;top:-1px;font:600 15px/19px monospace;color:#fff;background:#e5484d;padding:0 4px}</style>
<img src="data:image/png;base64,${picture}">${boxes.join('')}`,
      )
      await page.screenshot({ path: out })
    } finally {
      await page.close()
      await rm(raw, { force: true })
    }
  }

  const one = (value: string | undefined, usage: string): string => {
    if (value === undefined) throw new Error(`Usage: product-demo-agent-toolkit ${usage}`)
    return value
  }

  const commands: Commands = {
    look,
    handles: async () =>
      "A phone doesn't say where its grab handles are. Look at the screenshot, and name one by a point on it.",
    click: async (args) => {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          at: { type: 'string' },
          double: { type: 'boolean' },
          hold: { type: 'string' },
          right: { type: 'boolean' },
          with: { type: 'string' },
        },
      })
      if (values.right || values.with)
        throw new Error(
          'A phone has no right click and no modifier keys. Use --hold 1 for a long press.',
        )
      const { target, at } = await aim(positionals[0], values.at)
      const step: Step = {
        click: target,
        ...(at ? { at } : {}),
        ...(values.double ? { double: true } : {}),
        ...(values.hold ? { hold: Number(values.hold) } : {}),
      }
      return logged(step, `${describeStep(step)}.`)
    },
    fill: async ([ref, text]) => {
      const { target } = await aim(ref)
      return logged(
        { fill: target, text: one(text, 'fill <ref> "text"') },
        `Filled ${target.locator}.`,
      )
    },
    select: async () => {
      throw new Error('A phone has no <select>. Tap the control, look, then tap the option.')
    },
    type: async ([text]) => logged({ type: one(text, 'type "text"') }, `Typed "${text}".`),
    press: async ([key]) => logged({ press: one(key, 'press <key>') }, `Pressed ${key}.`),
    hover: async (args) => {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { for: { type: 'string' } },
      })
      const { target } = await aim(positionals[0])
      const seconds = Number(values.for)
      const step: Step = { hover: target, ...(seconds ? { seconds } : {}) }
      return logged(
        step,
        `Found ${target.locator}. Nothing is touched: use it to highlight something.`,
      )
    },
    drag: async (args) => {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { at: { type: 'string' }, 'to-at': { type: 'string' }, hold: { type: 'string' } },
      })
      const from = await aim(positionals[0], values.at)
      const to = await aim(positionals[1], values['to-at'])
      const step: Step = {
        drag: from.target,
        ...(from.at ? { at: from.at } : {}),
        to: to.target,
        ...(to.at ? { toAt: to.at } : {}),
        ...(values.hold ? { hold: Number(values.hold) } : {}),
      }
      return logged(step, `${describeStep(step)}.`)
    },
    draw: async ([ref, ...lines]) => {
      const { target } = await aim(ref)
      const step: Step = { draw: target, strokes: strokesOf(lines) }
      return logged(step, `${describeStep(step)}.`)
    },
    scroll: async (args) => {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { in: { type: 'string' }, by: { type: 'string' } },
      })
      const [direction] = positionals
      if (direction !== 'up' && direction !== 'down')
        throw new Error(
          'Usage: product-demo-agent-toolkit scroll up|down [--in <ref>] [--by <points>]',
        )
      const pane = values.in === undefined ? undefined : await aim(values.in)
      const step: Step = {
        scroll: direction,
        ...(pane ? { in: pane.target } : {}),
        ...(values.by ? { pixels: Number(values.by) } : {}),
      }
      return logged(step, `${describeStep(step)}.`)
    },
    upload: async () => {
      throw new Error(
        `Put the file on the simulator first (xcrun simctl addmedia ${phone.udid} <file> adds a photo), then tap through the app's own picker.`,
      )
    },
    visit: async ([link]) => {
      const step: Step = { visit: one(link, 'visit <link the app opens, like acme://orders/12>') }
      return logged(step, `Opened ${link}.`)
    },
    wait: async (args) => {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { gone: { type: 'boolean' } },
      })
      const what = one(positionals[0], 'wait "text" [--gone] | <seconds>')
      const seconds = Number(what)
      if (Number.isFinite(seconds)) return logged({ wait: seconds }, `Waited ${seconds}s.`)
      const step: Step = { wait: { text: what, ...(values.gone ? { gone: true } : {}) } }
      return logged(step, values.gone ? `"${what}" has gone.` : `"${what}" is on screen.`)
    },
    // Not replayed, as the browser's is: a phone keeps what the app saved, so the steps before
    // it would be done twice, on data that may be real.
    back: async () => {
      const log = await readLog()
      const last = log.entries.filter((e) => !e.undone).at(-1)
      if (!last) throw new Error('There are no steps to go back from.')
      last.undone = true
      await writeLog(log)
      return `Marked step ${last.n} (${describeStep(last.step)}) undone in the log. The app is still where it was, and keeps what it did: get back to the screen yourself, and leave those steps out of the film.`
    },
  }
  return {
    commands,
    close: async () => {
      await Promise.all([phone.close(), browser.close()])
    },
  }
}

// Too big to outline: their boxes would cover what's in them.
const UNMARKED = new Set([
  'list',
  'scrollview',
  'sheet',
  'navigationbar',
  'tabbar',
  'toolbar',
  'keyboard',
  'webview',
  'map',
])
