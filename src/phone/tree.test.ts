import { expect, test } from 'vitest'
import { locate, pinOf, shown, type Node } from './tree.ts'

const node = (type: number, depth: number, about: Partial<Node> = {}): Node => ({
  type,
  depth,
  label: '',
  id: '',
  value: '',
  placeholder: '',
  enabled: true,
  selected: false,
  focused: false,
  box: [0, 0, 400, 40],
  ...about,
})
const [OTHER, BUTTON, TEXT, FIELD] = [1, 9, 48, 49]
const row = (label: string, y: number, id = '') =>
  node(BUTTON, 1, { label, id, box: [0, y, 400, 40] })

const find = (explored: Node[], target: number, now: Node[]) => {
  const pinned = explored[target]
  if (!pinned) throw new Error('No such node.')
  const notes: string[] = []
  const phone = pinOf(explored, pinned)
  const found = locate(now, { locator: '', phone }, 'just_do_it', (note) => notes.push(note))
  return { found: found && now.indexOf(found), notes }
}

test('a pin finds the same element on a later run', () => {
  const twins = [row('Edit', 100), row('Edit', 200), row('Edit', 300)]
  expect(find(twins, 1, twins)).toEqual({ found: 1, notes: [] })

  const longer = [row('Edit', 60), ...twins]
  const nearest = find(twins, 1, longer)
  expect(nearest.found).toBe(2)
  expect(nearest.notes).toHaveLength(1)

  // A saved record's id, made up again.
  expect(find([row('Buy paint', 100, 'a1')], 0, [row('Buy paint', 100, 'b2')]).found).toBe(0)

  const field = (label: string) => node(FIELD, 1, { label, placeholder: 'First name' })
  expect(find([field('First name')], 0, [field('Sam')])).toEqual({ found: 0, notes: [] })

  expect(find(twins, 1, [row('Delete', 100)]).found).toBeUndefined()
})

test('a name on both a row and its words is pressed on its words', () => {
  const nodes = [node(BUTTON, 0, { label: 'Jobs, 3 open' }), node(TEXT, 1, { label: 'Jobs' })]
  const found = locate(nodes, { text: 'jobs' }, 'ask', () => {})
  expect(found).toBe(nodes[1])
})

test("React Native's containers don't repeat what's in them", () => {
  const nodes = [
    node(OTHER, 0, { label: 'Today Add' }),
    node(OTHER, 1, { label: 'Today Add' }),
    node(TEXT, 2, { label: 'Today' }),
    node(BUTTON, 2, { label: 'Add' }),
    node(TEXT, 3, { label: 'Add' }),
  ]
  expect(shown(nodes).map((s) => [s.node.label, s.depth])).toEqual([
    ['Today', 0],
    ['Add', 0],
  ])
})
