import test from 'node:test'
import assert from 'node:assert/strict'
import {
  analyzeGraph, branchLetters, graphKey, connectNodes, assignOutcome,
  toggleMinigame, reorderConnection, connectionPresentation, connectionControls, canEditConnectionLabel, setConnectionLabel, removeNode, toggleFirstNode,
} from './graph.js'
import { createHistory, recordHistory, stepHistory } from './history.js'

function graph(paths, firstNodeId = 'root', extraNodes = []) {
  const nodes = new Set(extraNodes)
  const connections = []
  for (const path of paths) {
    path.forEach((id) => nodes.add(id))
    for (let i = 1; i < path.length; i++) {
      const sourceId = path[i - 1]
      const targetId = path[i]
      if (!connections.some((edge) => edge.sourceId === sourceId && edge.targetId === targetId)) {
        connections.push({ id: `edge-${connections.length}`, sourceId, targetId })
      }
    }
  }
  return { rectangles: [...nodes].map((id) => ({ id, x: 0, y: 0, width: 100, height: 60, text: '' })), connections, firstNodeId }
}
const labels = (document) => Object.fromEntries(analyzeGraph(document).labels)

function freeze(value) {
  Object.freeze(value)
  Object.values(value).forEach((item) => { if (item && typeof item === 'object' && !Object.isFrozen(item)) freeze(item) })
  return value
}

test('straight paths use levels and never change internal IDs', () => {
  const document = freeze(graph([['root', 'A', 'B']]))
  const before = JSON.stringify(document)
  assert.deepEqual(labels(document), { root: '1', A: '2', B: '3' })
  assert.equal(JSON.stringify(document), before)
  assert.deepEqual([...analyzeGraph(document).labels.keys()], ['root', 'A', 'B'])
})

test('equal branches close at their immediate post-dominator', () => {
  const document = graph([['root', 'A', 'C', 'merge'], ['root', 'B', 'D', 'merge']])
  const result = analyzeGraph(document)
  assert.deepEqual(Object.fromEntries(result.labels), { root: '1', A: '2a', B: '2b', C: '3a', D: '3b', merge: '4' })
  assert.equal(result.merges.get('root'), 'merge')
})

test('unequal branches use maximum parent level rather than BFS depth', () => {
  const document = graph([['root', 'A', 'C', 'D', 'merge'], ['root', 'B', 'merge']])
  assert.deepEqual(labels(document), { root: '1', A: '2a', B: '2b', C: '3a', D: '4a', merge: '5' })
})

test('nested merges close only the applicable split IDs', () => {
  const document = graph([['root', 'A', 'C', 'inner', 'outer'], ['A', 'D', 'inner'], ['root', 'B', 'outer']])
  const result = analyzeGraph(document)
  assert.deepEqual(Object.fromEntries(result.labels), { root: '1', A: '2a', B: '2b', C: '3aa', D: '3ab', inner: '4a', outer: '5' })
  assert.equal(result.merges.get('A'), 'inner')
  assert.equal(result.merges.get('root'), 'outer')
  assert.deepEqual([...result.assignments.get('inner')], [['root', 0]])
  assert.equal(result.assignments.get('outer').size, 0)
})

test('separate endings retain suffixes and the virtual exit is never exposed', () => {
  const result = analyzeGraph(graph([['root', 'A', 'C'], ['root', 'B', 'D']]))
  assert.deepEqual(Object.fromEntries(result.labels), { root: '1', A: '2a', B: '2b', C: '3a', D: '3b' })
  assert.equal(result.merges.get('root'), null)
  assert.equal(result.labels.size, 5)
})

test('conflicting cross-connections report ambiguity and clear all reachable labels', () => {
  const result = analyzeGraph(graph([['root', 'A', 'C', 'E'], ['A', 'D', 'F'], ['root', 'B', 'C']]))
  assert.equal(result.status, 'ambiguous')
  assert.equal(result.labels.size, 0)
  assert(result.diagnostics.some((item) => item.code === 'ambiguous'))
  assert([...result.nodeStates.values()].every((node) => node.label === null))
})

test('branch indices extend beyond z deterministically and duplicate strings are rejected', () => {
  assert.equal(branchLetters(25), 'z')
  assert.equal(branchLetters(26), 'aa')
  assert.equal(branchLetters(51), 'az')
  assert.equal(branchLetters(52), 'ba')
  const document = graph(Array.from({ length: 27 }, (_, index) => ['root', `N${index}`]))
  assert.equal(labels(document).N26, '2aa')
  document.rectangles.push(...['X', 'Y', 'Z'].map((id) => ({ id })))
  document.connections.push(
    { id: 'x', sourceId: 'N0', targetId: 'X' },
    { id: 'y', sourceId: 'N0', targetId: 'Y' },
    { id: 'z', sourceId: 'N26', targetId: 'Z' },
  )
  const result = analyzeGraph(document)
  assert.equal(result.status, 'duplicate-label')
  assert.equal(result.labels.size, 0)
})

test('unreachable nodes, parents and cycles do not affect reachable numbering', () => {
  const document = graph([['root', 'A'], ['outside', 'A'], ['X', 'Y', 'X']])
  const result = analyzeGraph(document)
  assert.equal(result.status, 'ready')
  assert.deepEqual(Object.fromEntries(result.labels), { root: '1', A: '2' })
  assert.equal(result.nodeStates.get('outside').status, 'unconnected')
  assert.equal(result.nodeStates.get('X').status, 'unconnected')
  assert.equal(result.cycleNodes.size, 0)
  const unassigned = analyzeGraph({ ...document, firstNodeId: null })
  assert.equal(unassigned.labels.size, 0)
  assert([...unassigned.nodeStates.values()].every((node) => node.status === 'unassigned'))
})

test('reachable cycles highlight actual cycle members, not their descendants', () => {
  const document = graph([['root', 'A', 'B', 'A'], ['B', 'after']])
  const result = analyzeGraph(document)
  assert.equal(result.status, 'cycle')
  assert.deepEqual([...result.cycleNodes].sort(), ['A', 'B'])
  assert.equal(result.labels.size, 0)
  assert.equal(result.nodeStates.get('after').cycle, false)
  const self = analyzeGraph(graph([['root', 'root']]))
  assert.deepEqual([...self.cycleNodes], ['root'])
})

test('minigames take one level and Win precedes Lose regardless of stored edge order', () => {
  const document = graph([['root', 'game', 'loss', 'merge'], ['game', 'win', 'merge']])
  document.rectangles.find((node) => node.id === 'game').isMinigame = true
  document.connections.forEach((edge) => {
    if (edge.sourceId === 'game') edge.outcome = edge.targetId === 'win' ? 'win' : 'lose'
  })
  assert.deepEqual(labels(document), { root: '1', game: '2', win: '3a', loss: '3b', merge: '4' })
  assert.equal(analyzeGraph(document).nodeStates.get('game').complete, true)
})

test('shared Win/Lose destinations preserve two edges but do not split', () => {
  let document = graph([['root', 'game']], 'root', ['target'])
  document = toggleMinigame(document, 'game').document
  document = connectNodes(document, { id: 'win', sourceId: 'game', targetId: 'target', outcome: 'win' }).document
  document = connectNodes(document, { id: 'lose', sourceId: 'game', targetId: 'target', outcome: 'lose' }).document
  assert.equal(document.connections.length, 3)
  assert.deepEqual(labels(document), { root: '1', game: '2', target: '3' })
  assert.equal(analyzeGraph(document).nodeStates.get('game').complete, true)
  assert(connectNodes(document, { id: 'duplicate', sourceId: 'game', targetId: 'root', outcome: 'win' }).error)
})

test('legacy minigame outputs require explicit assignment; conversion never deletes data', () => {
  const original = freeze(graph([['root', 'A'], ['root', 'B']]))
  const converted = toggleMinigame(original, 'root').document
  assert.equal(converted.connections, original.connections)
  assert.equal(analyzeGraph(converted).status, 'invalid-connections')
  let assigned = assignOutcome(converted, 'edge-0', 'win').document
  assert(assignOutcome(assigned, 'edge-1', 'win').error)
  assigned = assignOutcome(assigned, 'edge-1', 'lose').document
  assert.deepEqual(labels(assigned), { root: '1', A: '2a', B: '2b' })
  assert.equal(connectionPresentation(assigned.connections[0], assigned.rectangles[0]).editable, false)
  const normal = toggleMinigame(assigned, 'root').document
  assert.equal(normal.connections, assigned.connections)
  assert.equal(connectionPresentation(normal.connections[0], normal.rectangles[0]).editable, true)
  const conflict = { ...converted, connections: converted.connections.map((edge) => ({ ...edge, outcome: 'win' })) }
  assert.equal(analyzeGraph(conflict).status, 'invalid-connections')
  assert.equal(connectionControls(conflict, 'edge-1').options.find((option) => option.value === 'win').disabled, true)
})

test('incomplete minigames remain editable and valid partial branches can be numbered', () => {
  const document = toggleMinigame(graph([['root', 'A']]), 'root').document
  const assigned = assignOutcome(document, 'edge-0', 'win').document
  const result = analyzeGraph(assigned)
  assert.equal(result.status, 'ready')
  assert.equal(result.nodeStates.get('root').complete, false)
  assert.equal(result.warnings.length, 1)
  assert.deepEqual(Object.fromEntries(result.labels), { root: '1', A: '2' })
})

test('stored branch order survives reorder, undo and redo; geometry/text never enter the graph key', () => {
  const document = freeze(graph([['root', 'A'], ['root', 'B']]))
  const changed = reorderConnection(document, 'edge-1', -1).document
  assert.deepEqual(labels(changed), { root: '1', B: '2a', A: '2b' })
  let history = recordHistory(createHistory(document), changed)
  history = stepHistory(history, 'undo')
  assert.deepEqual(labels(history.present), { root: '1', A: '2a', B: '2b' })
  history = stepHistory(history, 'redo')
  assert.deepEqual(labels(history.present), { root: '1', B: '2a', A: '2b' })
  const moved = { ...changed, rectangles: changed.rectangles.map((node) => ({ ...node, x: 500, y: -200, width: 250, text: 'Edited', comment: 'Comment' })) }
  assert.equal(graphKey(moved), graphKey(changed))
  assert.deepEqual(labels(moved), labels(changed))
})

test('undo/redo restores deleted crown, node data, outcomes, edge order and derived labels atomically', () => {
  let document = graph([['root', 'game']], 'root', ['target'])
  document = toggleMinigame(document, 'game').document
  document = connectNodes(document, { id: 'win', sourceId: 'game', targetId: 'target', outcome: 'win' }).document
  document = connectNodes(document, { id: 'lose', sourceId: 'game', targetId: 'target', outcome: 'lose' }).document
  const before = JSON.stringify(document)
  const deleted = removeNode(document, 'root')
  let history = recordHistory(createHistory(document), deleted)
  assert.equal(analyzeGraph(history.present).labels.size, 0)
  history = stepHistory(history, 'undo')
  assert.equal(JSON.stringify(history.present), before)
  assert.deepEqual(labels(history.present), { root: '1', game: '2', target: '3' })
  history = stepHistory(history, 'redo')
  assert.equal(history.present, deleted)
  history = recordHistory(stepHistory(history, 'undo'), toggleFirstNode(document, 'game').document)
  assert.equal(history.future.length, 0)
  assert.deepEqual(labels(history.present), { game: '1', target: '2' })
})


test('outcome labels cannot be edited, and normal labels survive round-trip conversion', () => {
  const original = graph([['root', 'A']])
  const named = setConnectionLabel(original, 'edge-0', 'Original route').document
  const minigame = assignOutcome(toggleMinigame(named, 'root').document, 'edge-0', 'win').document
  assert.equal(canEditConnectionLabel(minigame, 'edge-0'), false)
  const denied = setConnectionLabel(minigame, 'edge-0', 'Changed')
  assert(denied.error)
  assert.equal(denied.document, minigame)
  assert.equal(connectionPresentation(minigame.connections[0], minigame.rectangles[0]).label, 'Win')
  const normal = toggleMinigame(minigame, 'root').document
  assert.equal(canEditConnectionLabel(normal, 'edge-0'), true)
  assert.equal(connectionPresentation(normal.connections[0], normal.rectangles[0]).label, 'Original route')
})


test('outcome and type changes recalculate through history without adding derived actions', () => {
  const original = graph([['root', 'A'], ['root', 'B']])
  let history = createHistory(original)
  history = recordHistory(history, toggleMinigame(history.present, 'root').document)
  assert.equal(analyzeGraph(history.present).labels.size, 0)
  history = recordHistory(history, assignOutcome(history.present, 'edge-0', 'win').document)
  history = recordHistory(history, assignOutcome(history.present, 'edge-1', 'lose').document)
  assert.deepEqual(labels(history.present), { root: '1', A: '2a', B: '2b' })
  const beforeAnalysis = JSON.stringify(history)
  analyzeGraph(history.present)
  assert.equal(JSON.stringify(history), beforeAnalysis)
  assert.equal(history.past.length, 3)
  history = stepHistory(history, 'undo')
  assert.equal(analyzeGraph(history.present).labels.size, 0)
  history = stepHistory(history, 'redo')
  assert.deepEqual(labels(history.present), { root: '1', A: '2a', B: '2b' })
  history = stepHistory(stepHistory(stepHistory(history, 'undo'), 'undo'), 'undo')
  assert.equal(history.present, original)
  assert.deepEqual(labels(history.present), { root: '1', A: '2a', B: '2b' })
})
