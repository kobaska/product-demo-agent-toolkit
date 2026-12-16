import type { Step } from './film.ts'
import type { Settled } from './settle.ts'

export class NeedsDecision extends Error {}

// What a step has to keep to, and how it went, on this process's performance clock.
export interface Cue {
  // When the word it lands on is said.
  due: number | undefined
  landed: number | undefined
  // On the way to the next step, so it shouldn't stop.
  passing: boolean
  // When its highlight's zoom is done.
  notBefore: number
}

export interface Recording {
  started: number
  stop(): Promise<{ frames: { file: string; at: number }[]; end: number }>
}

export interface Trace {
  trail: { t: number; x: number; y: number; click?: true }[]
  keys: { t: number; key: string }[]
  addresses: { t: number; url: string }[]
  touches?: { from: number; to: number }[]
}

export interface Device {
  name: string
  scale: number
  radius: number
}

// What acts a film out: a browser, or a phone.
export interface Performer extends Trace {
  viewport: { width: number; height: number }
  device?: Device
  cue: Cue
  mark(): Promise<void>
  settled(options: { beat: number }): Promise<Settled>
  act(step: Step, note: (warning: string) => void): Promise<void>
  // Where on screen the step's highlight goes.
  boxOf(step: Step, note: (warning: string) => void): Promise<number[]>
  still(file: string): Promise<void>
  wait(ms: number): Promise<void>
  record(dir: string): Promise<Recording>
  close(): Promise<void>
}
