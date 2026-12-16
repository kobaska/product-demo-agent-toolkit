import type { Settler } from '../settle.ts'
import type { Phone } from './simulator.ts'
import { busyWith, shown } from './tree.ts'

const COLS = 9
const ROWS = 20
const QUIET_MS = 250
// How long an app may take to start on what it was asked: nothing on a phone says a request went out.
const START_MS = 350
const LOOPING = 4
const MOVING_CAP_MS = 3000
// A caret fading in and out: it would otherwise hold up every step that types.
const CARET_CELLS = 3

// A splash screen is as still as a finished one, but has nothing on it to read.
export async function pastSplash(phone: Phone): Promise<void> {
  const until = performance.now() + 30_000
  while (performance.now() < until && shown(await phone.tree(true)).length === 0)
    await new Promise((done) => setTimeout(done, 250))
}

export function watchPhone(phone: Phone): Settler {
  let marked = performance.now()
  return {
    mark: async () => {
      marked = performance.now()
    },
    settled: async ({ beat = 0, cap = 10_000 } = {}) => {
      const start = performance.now()
      let waitingOn: string[] = []
      let lastMoved = start
      let loadedAt = start
      let before: number[] | undefined
      const seen = new Map<number, { count: number; first: number }>()
      for (;;) {
        waitingOn = []
        const cells = await phone.cells(COLS, ROWS)
        const now = performance.now()
        const changed: number[] = []
        for (const [i, value] of cells.entries()) {
          if (Math.abs(value - (before?.[i] ?? value)) <= 4) continue
          const was = seen.get(i)
          seen.set(i, { count: (was?.count ?? 0) + 1, first: was?.first ?? now })
          changed.push(i)
        }
        before = cells
        const looping = (cell: number) => {
          const was = seen.get(cell)
          return was !== undefined && was.count >= LOOPING && now - was.first > 1200
        }
        if (changed.length > CARET_CELLS && changed.some((cell) => !looping(cell))) lastMoved = now
        if (now - lastMoved < QUIET_MS || now - marked < START_MS)
          waitingOn.push('the screen changing')
        const busy = waitingOn.length === 0 ? busyWith(await phone.tree(), phone.screen) : undefined
        if (busy) {
          waitingOn.push(busy)
          loadedAt = performance.now()
        }
        if (waitingOn.length === 0) break
        if (now - start >= cap || (!busy && now - loadedAt >= MOVING_CAP_MS)) break
      }
      if (beat > 0) await new Promise((done) => setTimeout(done, beat))
      return { settled: waitingOn.length === 0, waitingOn }
    },
  }
}
