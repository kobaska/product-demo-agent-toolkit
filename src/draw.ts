import type { Point } from './film.ts'

// About how fast a person signs their name.
const PER_SECOND = 360
const PEN_UP_S = 0.16

type Moment = [x: number, y: number, at: number]

const between = (a: number, b: number, c: number, d: number, k: number) =>
  0.5 *
  (2 * b + (c - a) * k + (2 * a - 5 * b + 4 * c - d) * k * k + (3 * b - a - 3 * c + d) * k ** 3)

// A pen's line: one smooth curve through each stroke's points, with when it's at each of them.
export function penStrokes(strokes: Point[][], perSecond = 60): Moment[][] {
  let clock = 0
  return strokes.map((points) => {
    const out: Moment[] = []
    for (const [i, from] of points.entries()) {
      const to = points[i + 1]
      if (!to) break
      const before = points[i - 1] ?? from
      const after = points[i + 2] ?? to
      const seconds = Math.max(0.05, Math.hypot(to.x - from.x, to.y - from.y) / PER_SECOND)
      const steps = Math.max(1, Math.floor(seconds * perSecond))
      for (let n = out.length ? 1 : 0; n <= steps; n++) {
        const k = n / steps
        out.push([
          between(before.x, from.x, to.x, after.x, k),
          between(before.y, from.y, to.y, after.y, k),
          clock + seconds * k,
        ])
      }
      clock += seconds
    }
    clock += PEN_UP_S
    return out
  })
}
