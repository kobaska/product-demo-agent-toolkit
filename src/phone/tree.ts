import type { Target } from '../film.ts'
import { NeedsDecision } from '../performer.ts'
import type { PhonePin } from './pin.ts'

export interface Node {
  type: number
  depth: number
  label: string
  id: string
  value: string
  placeholder: string
  enabled: boolean
  selected: boolean
  focused: boolean
  box: number[]
}

export interface Size {
  width: number
  height: number
}

// XCUIElement.ElementType's numbers, by the web's names for the same things where it has one.
const ROLES: Record<number, string> = {
  2: 'application',
  4: 'window',
  5: 'sheet',
  7: 'alert',
  9: 'button',
  10: 'radio',
  12: 'checkbox',
  14: 'button',
  16: 'button',
  17: 'button',
  18: 'popover',
  19: 'keyboard',
  20: 'key',
  21: 'navigationbar',
  22: 'tabbar',
  24: 'toolbar',
  25: 'statusbar',
  26: 'list',
  32: 'list',
  33: 'slider',
  35: 'progressbar',
  36: 'spinner',
  37: 'segments',
  39: 'pickerwheel',
  40: 'switch',
  41: 'switch',
  42: 'link',
  43: 'image',
  44: 'icon',
  45: 'searchbox',
  46: 'scrollview',
  47: 'scrollbar',
  48: 'text',
  49: 'textbox',
  50: 'textbox',
  52: 'textbox',
  54: 'menuitem',
  57: 'map',
  58: 'webview',
  75: 'cell',
  79: 'stepper',
  80: 'tab',
}

export const roleOf = (node: Node): string => ROLES[node.type] ?? 'element'

const CONTAINERS = new Set([
  'sheet',
  'alert',
  'popover',
  'navigationbar',
  'tabbar',
  'toolbar',
  'list',
  'scrollview',
  'map',
  'webview',
])
const BARS = new Set(['navigationbar', 'tabbar', 'toolbar', 'keyboard'])
const PRESSED = new Set(['button', 'cell', 'link', 'tab'])
const FIELDS = new Set(['textbox', 'searchbox'])
const HIDDEN = new Set(['application', 'window', 'statusbar', 'scrollbar', 'key'])

export const isField = (node: Node): boolean => FIELDS.has(roleOf(node))

export const middle = (node: Node): { x: number; y: number } => {
  const [x = 0, y = 0, width = 0, height = 0] = node.box
  return { x: x + width / 2, y: y + height / 2 }
}

const contains = (node: Node, x: number, y: number) => {
  const [left = 0, top = 0, width = 0, height = 0] = node.box
  return x >= left && x < left + width && y >= top && y < top + height
}

function ancestors(nodes: Node[], index: number): Node[] {
  const out: Node[] = []
  let depth = nodes[index]?.depth ?? 0
  for (let i = index - 1; i >= 0 && depth > 0; i--) {
    const node = nodes[i]
    if (node && node.depth < depth) {
      out.push(node)
      depth = node.depth
    }
  }
  return out
}

export function inside(nodes: Node[], index: number): Node[] {
  const depth = nodes[index]?.depth ?? 0
  const end = nodes.findIndex((node, i) => i > index && node.depth <= depth)
  return nodes.slice(index + 1, end === -1 ? undefined : end)
}

// One that's been put away is still there, just below the screen.
export const keyboardOf = (nodes: Node[]): Node | undefined =>
  nodes.find(
    (node) =>
      roleOf(node) === 'keyboard' &&
      (node.box[3] ?? 0) > 0 &&
      (node.box[1] ?? 0) < (nodes[0]?.box[3] ?? 0) - 1,
  )

// Which way its middle is out of reach: off the screen, or under a bar or the keyboard.
export function outOfReach(
  nodes: Node[],
  node: Node,
  screen: Size,
): 'above' | 'below' | 'left' | 'right' | undefined {
  const { x, y } = middle(node)
  if (x < 0) return 'left'
  if (x >= screen.width) return 'right'
  if (y < 0) return 'above'
  if (y >= screen.height) return 'below'
  const index = nodes.indexOf(node)
  const around = new Set(ancestors(nodes, index))
  const bar = nodes.find(
    (other) =>
      other !== node && BARS.has(roleOf(other)) && !around.has(other) && contains(other, x, y),
  )
  // A floating button can sit over a bar's empty middle; only what can scroll is moved.
  if (!bar || ![...around].some((a) => ['scrollview', 'list'].includes(roleOf(a)))) return undefined
  return middle(bar).y > screen.height / 2 ? 'below' : 'above'
}

const trimmed = (text: string, length = 60) =>
  text.length > length ? `${text.slice(0, length)}…` : text

export function nameOf(node: Node): string {
  const name = node.label || node.placeholder || node.id || node.value
  return name ? `${roleOf(node)} "${trimmed(name.replace(/\s+/g, ' '))}"` : roleOf(node)
}

// What's worth showing: what has a name, and what holds it. A view React Native draws is an
// "element" named after all the text inside it, so one is only shown for what nothing inside says.
function worth(nodes: Node[], index: number): boolean {
  const node = nodes[index]
  if (!node) return false
  const role = roleOf(node)
  const [, , width = 0, height = 0] = node.box
  if (HIDDEN.has(role) || width <= 0 || height <= 0) return false
  const above = ancestors(nodes, index)
  if (above.some((a) => roleOf(a) === 'keyboard')) return false
  if (CONTAINERS.has(role) || role === 'keyboard' || role === 'spinner') return true
  if (!node.label && !node.id && !node.value && !isField(node)) return false
  if (/\bscroll bar\b/i.test(node.label)) return false
  // An icon on a button that says what it does.
  if (role === 'image' && above.some((a) => PRESSED.has(roleOf(a)) && a.label)) return false
  if (role === 'element') return !inside(nodes, index).some((child) => child.label || child.id)
  // A button's own text, said again.
  if (role === 'text' || role === 'image')
    return !above.some(
      (a) => a.label === node.label && !CONTAINERS.has(roleOf(a)) && roleOf(a) !== 'element',
    )
  return true
}

export interface Shown {
  node: Node
  ref: string
  depth: number
}

export function shown(nodes: Node[]): Shown[] {
  const out: Shown[] = []
  for (const [i, node] of nodes.entries()) {
    if (!worth(nodes, i)) continue
    const parent = out.findLast(
      (s) => s.node.depth < node.depth && ancestors(nodes, i).includes(s.node),
    )
    out.push({ node, ref: `e${out.length + 1}`, depth: parent ? parent.depth + 1 : 0 })
  }
  return out
}

export function write({ node, ref, depth }: Shown): string {
  const { label, value, placeholder, id } = node
  const name = label || placeholder
  const said = [
    `- ${roleOf(node)}`,
    name && `"${trimmed(name.replace(/\s+/g, ' '), 120)}"`,
    `[ref=${ref}]`,
    id && id !== label && `[id=${id}]`,
    !node.enabled && '[disabled]',
    node.selected && '[selected]',
    node.focused && '[focused]',
    value && value !== label && value !== placeholder && `: ${trimmed(value, 120)}`,
  ]
  return '  '.repeat(depth) + said.filter(Boolean).join(' ')
}

// A field's label is often what's typed in it, so it's known by its placeholder.
const labelOf = (node: Node) => (isField(node) && node.placeholder) || node.label

const same = (a: Node, pin: Pick<PhonePin, 'role' | 'label' | 'id'>) =>
  roleOf(a) === pin.role && labelOf(a) === pin.label && a.id === pin.id

export function pinOf(nodes: Node[], node: Node): PhonePin {
  const pin = { role: roleOf(node), label: labelOf(node), id: node.id }
  const like = nodes.filter((other) => same(other, pin))
  return { ...pin, nth: like.indexOf(node), of: like.length, box: node.box.map(Math.round) }
}

// The smallest thing with a name under a point, or the whole screen.
export function at(nodes: Node[], x: number, y: number): Node | undefined {
  const area = (node: Node) => (node.box[2] ?? 0) * (node.box[3] ?? 0)
  const under = nodes.filter((node, i) => contains(node, x, y) && worth(nodes, i))
  return under.sort((a, b) => area(a) - area(b))[0] ?? nodes[0]
}

const away = (node: Node, box: number[]) =>
  Math.abs((node.box[0] ?? 0) - (box[0] ?? 0)) + Math.abs((node.box[1] ?? 0) - (box[1] ?? 0))

// Undefined when there's nothing yet, which may only mean it hasn't come on screen.
export function locate(
  nodes: Node[],
  target: Target,
  mode: 'ask' | 'just_do_it',
  note: (warning: string) => void,
): Node | undefined {
  if ('phone' in target) {
    const { phone: pin } = target
    const exact = nodes.filter((node) => same(node, pin))
    // Some apps make an element's id up each time, like a saved record's.
    const alike =
      exact.length || !pin.label
        ? exact
        : nodes.filter((node) => same({ ...node, id: pin.id }, pin))
    // The one in the same place in the list, while the list is the length it was.
    if (alike.length === pin.of) return alike[pin.nth]
    if (alike.length > 0) {
      const nearest = alike.toSorted((a, b) => away(a, pin.box) - away(b, pin.box))[0]
      if (alike.length > 1)
        note(
          `there were ${pin.of} like it when it was explored and ${alike.length} now; took the nearest.`,
        )
      return nearest
    }
    const byId = pin.id ? nodes.filter((node) => node.id === pin.id) : []
    const [only] = byId
    if (byId.length === 1 && only) {
      note(`its label has changed to "${trimmed(only.label)}", so it was found by its id.`)
      return only
    }
    return undefined
  }
  if (!('role' in target) && !('text' in target))
    throw new Error('On a phone, name an element by its role and name, or its text.')

  const wanted = ('role' in target ? target.name : target.text).toLowerCase()
  const texts = (node: Node) =>
    [node.label, node.value, node.placeholder, node.id].map((t) => t.toLowerCase())
  const possible = nodes.filter(
    (node, i) => worth(nodes, i) && (!('role' in target) || roleOf(node) === target.role),
  )
  const exact = possible.filter((node) => texts(node).includes(wanted))
  const found = exact.length
    ? exact
    : possible.filter((node) => texts(node).some((t) => t.includes(wanted)))
  // Both a row and the words in it match: the words are where a person would press.
  const inner = found.filter(
    (node) => !inside(nodes, nodes.indexOf(node)).some((child) => found.includes(child)),
  )
  const [first] = inner
  if (inner.length <= 1 || !first) return first
  const listed = inner.map(nameOf)
  if (mode === 'just_do_it') {
    note(`${inner.length} elements matched; took the first, ${listed[0]}.`)
    return first
  }
  throw new NeedsDecision(
    `${inner.length} elements match it:\n${listed.map((l, i) => `  ${i + 1}. ${l}`).join('\n')}\n` +
      'Ask the user which one they meant, then explore that step again to pin it.',
  )
}

const LOADING =
  /^(loading|please wait|one moment|fetching|searching)\b|\b(loading|searching)(\.\.\.|…)$/i

export function busyWith(nodes: Node[], screen: Size): string | undefined {
  const found = nodes.find((node) => {
    const { x, y } = middle(node)
    const [, , width = 0, height = 0] = node.box
    if (width < 4 || height < 4 || x < 0 || y < 0 || x > screen.width || y > screen.height)
      return false
    // UIKit leaves a stopped spinner in the tree, with the value 0.
    if (roleOf(node) === 'spinner') return node.value !== '0'
    return roleOf(node) === 'text' && node.label.length < 40 && LOADING.test(node.label)
  })
  return found && `${nameOf(found)} on screen`
}
