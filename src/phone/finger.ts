import { penStrokes } from '../draw.ts'
import type { Point } from '../film.ts'
import type { Cue, Trace } from '../performer.ts'
import type { Phone } from './simulator.ts'

type Touch = [x: number, y: number, at: number]

const TAP_S = 0.08
// The dot is on screen a little before it presses, so the viewer's eye is there for it.
const SHOW_MS = 350
const HIDE_MS = 250
const ANSWER_MS = 200
// XCTest fills in between these itself, and given one a frame it rushes through the whole touch.
const MOVES_PER_SECOND = 20

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
const smooth = (k: number) => (k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) ** 2)

// The phone's Hand. There's nothing on a phone between one touch and the next, so it only
// keeps where each touch was, for the dot that's drawn over the video.
export class Finger implements Trace, Cue {
  trail: Trace['trail'] = []
  keys: Trace['keys'] = []
  addresses: Trace['addresses'] = []
  touches: { from: number; to: number }[] = []
  due: number | undefined
  landed: number | undefined
  passing = false
  notBefore = 0
  private readonly phone: Phone
  private readonly quick: boolean

  constructor(phone: Phone, quick = false) {
    this.phone = phone
    this.quick = quick
  }

  async onTime(): Promise<void> {
    const wait = Math.max(this.due ?? 0, this.notBefore) - performance.now()
    if (wait > 0 && !this.quick) await sleep(wait)
    if (this.due !== undefined) this.landed ??= performance.now()
  }

  private async touch(strokes: Touch[][], click: boolean): Promise<void> {
    if (!this.quick && this.due === undefined) await sleep(SHOW_MS)
    await this.onTime()
    const { began, ended } = await this.phone.touch(strokes)
    if (this.quick) return
    const last = strokes.at(-1)?.at(-1)?.[2] ?? 0
    // A long touch runs slower than asked, and the dot has to stay on it.
    const pace = last > 0.5 ? Math.max(1, (ended - began - ANSWER_MS) / (last * 1000)) : 1
    const first = strokes[0]?.[0]
    const shown = Math.max(began - SHOW_MS, this.trail.at(-1)?.t ?? 0)
    if (first) this.trail.push({ t: shown, x: first[0], y: first[1] })
    for (const stroke of strokes) {
      for (const [i, [x, y, at]] of stroke.entries())
        this.trail.push({
          t: began + at * 1000 * pace,
          x,
          y,
          ...(click && i === 0 ? { click: true } : {}),
        })
    }
    this.touches.push({ from: shown, to: began + last * 1000 * pace + HIDE_MS })
  }

  async tap(
    { x, y }: Point,
    { double = false, hold = TAP_S }: { double?: boolean; hold?: number } = {},
  ): Promise<void> {
    const press = (from: number): Touch[] => [
      [x, y, from],
      [x, y, from + hold],
    ]
    await this.touch(double ? [press(0), press(hold + 0.09)] : [press(0)], true)
  }

  // Stops before it lifts, so what it moved stays where it was put instead of flying on.
  async swipe(from: Point, to: Point, { hold = 0 }: { hold?: number } = {}): Promise<void> {
    const distance = Math.hypot(to.x - from.x, to.y - from.y)
    const length = Math.min(0.9, 0.35 + distance / 1200)
    const points: Touch[] = [[from.x, from.y, 0]]
    if (hold) points.push([from.x, from.y, hold])
    const moves = Math.ceil(length * MOVES_PER_SECOND)
    for (let i = 1; i <= moves; i++) {
      const s = smooth(i / moves)
      points.push([
        from.x + (to.x - from.x) * s,
        from.y + (to.y - from.y) * s,
        hold + (length * i) / moves,
      ])
    }
    points.push([to.x, to.y, hold + length + 0.12])
    await this.touch([points], false)
  }

  async draw(strokes: Point[][]): Promise<void> {
    // One at a time, with a pause: React Native drops a stroke that starts as the last one lifts.
    for (const [i, stroke] of strokes.entries()) {
      if (i) await sleep(this.quick ? 700 : 350)
      await this.touch(penStrokes([stroke], MOVES_PER_SECOND), false)
    }
  }

  // A word at a time: XCTest types at one steady rate, and people don't. React Native loses
  // letters typed much faster than 25 a second into a field it controls.
  async type(text: string): Promise<void> {
    await this.onTime()
    for (const word of text.match(/\S+\s*|\s+/g) ?? []) {
      const perSecond = this.quick ? 25 : Math.round(10 + Math.random() * 4)
      const { began } = await this.phone.keys(word, perSecond)
      if (this.quick) continue
      for (const [i, key] of [...word].entries())
        this.keys.push({ t: began + (i / perSecond) * 1000, key: key === '\n' ? 'Enter' : key })
    }
  }

  async erase(count: number): Promise<void> {
    if (count > 0) await this.phone.keys('\u0008'.repeat(count), 60)
  }
}
