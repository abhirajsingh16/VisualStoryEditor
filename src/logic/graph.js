import { visibleNodeLabel } from './displayLabels.js'

export const OUTCOMES = ['win', 'lose']
const outcomeLabels = { win: 'Win', lose: 'Lose' }
const isOutcome = (value) => OUTCOMES.includes(value)

export function branchLetters(index) {
  let number = index + 1
  let result = ''
  while (number > 0) {
    number--
    result = String.fromCharCode(97 + number % 26) + result
    number = Math.floor(number / 26)
  }
  return result
}

// Exclude geometry, content, and minigame identifiers: these cannot affect numbering.
export function graphKey({ rectangles, connections, firstNodeId }) {
  return JSON.stringify({
    rectangles: rectangles.map(({ id, isMinigame }) => ({ id, isMinigame: !!isMinigame })),
    connections: connections.map(({ id, sourceId, targetId, outcome }) => ({ id, sourceId, targetId, outcome: outcome ?? null })),
    firstNodeId,
  })
}

export function analyzeGraphKey(key) {
  return analyzeGraph(JSON.parse(key))
}

export function validateMinigame(node, outgoing) {
  if (!node.isMinigame) return { complete: true, invalid: false, messages: [] }
  const wins = outgoing.filter((edge) => edge.outcome === 'win').length
  const losses = outgoing.filter((edge) => edge.outcome === 'lose').length
  const unassigned = outgoing.filter((edge) => !isOutcome(edge.outcome)).length
  const messages = []
  if (unassigned) messages.push(`${unassigned} connection${unassigned === 1 ? '' : 's'} need an explicit Win/Lose outcome.`)
  if (!wins) messages.push('Missing Win connection.')
  if (!losses) messages.push('Missing Lose connection.')
  if (wins > 1) messages.push('Multiple Win connections: clear an outcome or delete an extra connection.')
  if (losses > 1) messages.push('Multiple Lose connections: clear an outcome or delete an extra connection.')
  return {
    complete: wins === 1 && losses === 1 && outgoing.length === 2,
    invalid: unassigned > 0 || wins > 1 || losses > 1,
    messages,
  }
}

function orderedConnections(node, edges) {
  if (!node.isMinigame) return edges
  // Missing outcomes are never guessed: validation blocks reachable numbering.
  return [...edges].sort((a, b) => {
    const rank = (edge) => edge.outcome === 'win' ? 0 : edge.outcome === 'lose' ? 1 : 2
    return rank(a) - rank(b)
  })
}

// Tarjan finds the actual cycle members, not acyclic descendants of a cycle.
function cycleMembers(ids, successors) {
  let nextIndex = 0
  const indices = new Map()
  const low = new Map()
  const stack = []
  const onStack = new Set()
  const cycles = new Set()
  function visit(id) {
    indices.set(id, nextIndex)
    low.set(id, nextIndex++)
    stack.push(id)
    onStack.add(id)
    for (const target of successors.get(id)) {
      if (!indices.has(target)) {
        visit(target)
        low.set(id, Math.min(low.get(id), low.get(target)))
      } else if (onStack.has(target)) {
        low.set(id, Math.min(low.get(id), indices.get(target)))
      }
    }
    if (low.get(id) !== indices.get(id)) return
    const component = []
    let member
    do {
      member = stack.pop()
      onStack.delete(member)
      component.push(member)
    } while (member !== id)
    if (component.length > 1 || successors.get(id).includes(id)) {
      component.forEach((nodeId) => cycles.add(nodeId))
    }
  }
  ids.forEach((id) => { if (!indices.has(id)) visit(id) })
  return cycles
}

function sameAssignments(left, right) {
  return left.size === right.size && [...left].every(([id, branch]) => right.get(id) === branch)
}

export function analyzeGraph({ rectangles, connections, firstNodeId }) {
  const nodes = new Map(rectangles.map((node) => [node.id, node]))
  const outgoing = new Map(rectangles.map((node) => [node.id, []]))
  for (const edge of connections) outgoing.get(edge.sourceId)?.push(edge)
  const validation = new Map(rectangles.map((node) => [node.id, validateMinigame(node, outgoing.get(node.id))]))
  const labels = new Map()
  const levels = new Map()
  const assignments = new Map()
  const merges = new Map()
  const reachable = new Set()
  const cycleNodes = new Set()
  const diagnostics = []
  const warnings = rectangles.filter((node) => node.isMinigame && !validation.get(node.id).complete)
    .map((node) => ({ nodeId: node.id, message: validation.get(node.id).messages.join(' ') }))
  const nodeStates = new Map(rectangles.map((node) => [node.id, {
    label: null, status: 'unassigned', cycle: false, ...validation.get(node.id),
    outputs: node.isMinigame
      ? OUTCOMES.map((outcome) => ({ outcome, label: outcomeLabels[outcome] }))
      : [{ outcome: null, label: '→' }],
  }]))
  const result = { labels, levels, assignments, merges, reachable, cycleNodes, nodeStates, diagnostics, warnings, status: 'no-crown', message: 'Set a first node to generate branch labels.' }
  if (!nodes.has(firstNodeId)) return result

  const successors = new Map(rectangles.map((node) => [node.id,
    [...new Set(orderedConnections(node, outgoing.get(node.id)).map((edge) => edge.targetId).filter((id) => nodes.has(id)))],
  ]))
  const visit = [firstNodeId]
  for (let index = 0; index < visit.length; index++) {
    const id = visit[index]
    if (reachable.has(id)) continue
    reachable.add(id)
    visit.push(...successors.get(id))
  }
  nodeStates.forEach((state, id) => { state.status = reachable.has(id) ? 'pending' : 'unconnected' })
  const fail = (status, message) => {
    labels.clear()
    assignments.clear()
    result.status = status
    result.message = message
    nodeStates.forEach((state, id) => {
      state.label = null
      if (reachable.has(id)) state.status = 'unavailable'
    })
    return result
  }

  cycleMembers(reachable, successors).forEach((id) => {
    cycleNodes.add(id)
    nodeStates.get(id).cycle = true
  })
  if (cycleNodes.size) {
    diagnostics.push({ code: 'cycle', nodeIds: [...cycleNodes] })
    return fail('cycle', 'Numbering unavailable: the reachable graph contains a cycle. Remove a loop connection to restore numbering; cycle nodes are highlighted in red.')
  }
  const invalidMinigames = [...reachable].filter((id) => validation.get(id).invalid)
  const dangling = connections.filter((edge) => reachable.has(edge.sourceId) && !nodes.has(edge.targetId))
  if (invalidMinigames.length || dangling.length) {
    diagnostics.push({ code: 'invalid-connections', nodeIds: invalidMinigames, connectionIds: dangling.map((edge) => edge.id) })
    return fail('invalid-connections', 'Numbering unavailable: assign distinct Win/Lose outcomes to the highlighted minigame connections, or resolve invalid connection targets. Existing connections have been preserved.')
  }

  const parents = new Map([...reachable].map((id) => [id, []]))
  for (const source of reachable) successors.get(source).forEach((target) => parents.get(target).push(source))
  const degrees = new Map([...parents].map(([id, values]) => [id, values.length]))
  const order = [...reachable].filter((id) => degrees.get(id) === 0)
  for (let index = 0; index < order.length; index++) {
    for (const target of successors.get(order[index])) {
      degrees.set(target, degrees.get(target) - 1)
      if (degrees.get(target) === 0) order.push(target)
    }
  }
  const rank = new Map(order.map((id, index) => [id, index]))
  // The analysis-only exit is a Symbol, so it cannot collide with a permanent ID.
  const exit = Symbol('common exit')
  const postDominators = new Map([[exit, new Set([exit])]])
  for (const id of [...order].reverse()) {
    const destinations = successors.get(id).length ? successors.get(id) : [exit]
    const intersection = new Set(postDominators.get(destinations[0]))
    for (const destination of destinations.slice(1)) {
      for (const candidate of intersection) {
        if (!postDominators.get(destination).has(candidate)) intersection.delete(candidate)
      }
    }
    postDominators.set(id, new Set([id, ...intersection]))
  }
  const closing = new Map()
  for (const id of order) {
    if (successors.get(id).length < 2) continue
    const strict = [...postDominators.get(id)].filter((candidate) => candidate !== id)
    const immediate = strict.find((candidate) => strict.every((other) => postDominators.get(candidate).has(other)))
    // A split ending only at the virtual exit stays active on every real node.
    merges.set(id, immediate === exit ? null : immediate)
    if (immediate !== exit) closing.set(immediate, [...(closing.get(immediate) ?? []), id])
  }

  for (const id of order) {
    const incoming = parents.get(id)
    levels.set(id, id === firstNodeId ? 1 : 1 + Math.max(...incoming.map((parent) => levels.get(parent))))
    const candidates = incoming.map((parent) => {
      const active = new Map(assignments.get(parent))
      const destinations = successors.get(parent)
      if (destinations.length > 1) active.set(parent, destinations.indexOf(id))
      for (const split of closing.get(id) ?? []) active.delete(split)
      return active
    })
    if (candidates.some((candidate) => !sameAssignments(candidate, candidates[0]))) {
      diagnostics.push({ code: 'ambiguous', nodeIds: [id], assignments: candidates.map((candidate) => [...candidate]) })
      return fail('ambiguous', 'Numbering unavailable: conflicting branch assignments meet before their required merge. Resolve the cross-connections; no branch assignment was guessed.')
    }
    const active = candidates[0] ?? new Map()
    assignments.set(id, active)
    const suffix = [...active].sort(([a], [b]) => rank.get(a) - rank.get(b)).map(([, branch]) => branchLetters(branch)).join('')
    labels.set(id, `${levels.get(id)}${suffix}`)
  }
  const owners = new Map()
  for (const [id, label] of labels) {
    if (owners.has(label)) {
      diagnostics.push({ code: 'duplicate-label', label, nodeIds: [owners.get(label), id] })
      return fail('duplicate-label', `Numbering unavailable: multiple nodes generated label ${label}. Resolve the ambiguous branch structure.`)
    }
    owners.set(label, id)
  }
  labels.forEach((label, id) => {
    nodeStates.get(id).label = label
    nodeStates.get(id).status = 'numbered'
  })
  result.status = 'ready'
  result.message = warnings.length ? 'Branch labels are current. Incomplete minigames are marked; editing can continue.' : 'Branch labels are current.'
  return result
}

export function connectionPresentation(connection, source) {
  if (!source?.isMinigame) return { label: connection.label ?? '', editable: true, invalid: false }
  return { label: outcomeLabels[connection.outcome] ?? 'Assign outcome', editable: false, invalid: !isOutcome(connection.outcome) }
}

export function outputAnchor(node, outcome) {
  const fraction = node.isMinigame && outcome === 'win' ? 1 / 3 : node.isMinigame && outcome === 'lose' ? 2 / 3 : 1 / 2
  return { x: node.x + node.width, y: node.y + node.height * fraction }
}

export function connectionGeometry(source, target, connection = {}) {
  const start = outputAnchor(source, connection.outcome)
  const center = { x: target.x + target.width / 2, y: target.y + target.height / 2 }
  const dx = start.x - center.x || (start.y === center.y ? -1 : 0)
  const dy = start.y - center.y
  const scale = 1 / Math.max(Math.abs(dx) / (target.width / 2), Math.abs(dy) / (target.height / 2))
  const end = { x: center.x + dx * scale, y: center.y + dy * scale }
  const offset = source.isMinigame && connection.outcome === 'lose' ? 18 : -18
  return { start, end, labelPoint: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 + offset } }
}

const failure = (document, error) => ({ document, error })
const success = (document) => ({ document, error: null })

export function connectNodes(document, edge) {
  const source = document.rectangles.find((node) => node.id === edge.sourceId)
  const target = document.rectangles.find((node) => node.id === edge.targetId)
  if (!source || !target) return failure(document, 'Both ends of a connection must be rectangles.')
  if (source.id === target.id) return failure(document, 'A node cannot connect to itself.')
  if (document.connections.some((item) => item.id === edge.id)) return failure(document, 'Connection IDs must be unique.')
  if (source.isMinigame) {
    if (!isOutcome(edge.outcome)) return failure(document, 'Choose the Win or Lose output handle.')
    if (document.connections.some((item) => item.sourceId === source.id && item.outcome === edge.outcome)) {
      return failure(document, `This minigame already has a ${outcomeLabels[edge.outcome]} connection. Delete or reassign it first.`)
    }
  } else if (document.connections.some((item) => item.sourceId === source.id && item.targetId === target.id)) {
    return failure(document, 'These nodes already have a connection in this direction.')
  }
  return success({ ...document, connections: [...document.connections, { ...edge, outcome: source.isMinigame ? edge.outcome : null }] })
}

export function assignOutcome(document, id, outcome) {
  const edge = document.connections.find((item) => item.id === id)
  if (!edge) return failure(document, 'Select an existing connection.')
  if (outcome !== null && !isOutcome(outcome)) return failure(document, 'Choose Win, Lose, or Unassigned.')
  const source = document.rectangles.find((node) => node.id === edge.sourceId)
  if (source?.isMinigame && outcome && document.connections.some((item) => item.id !== id && item.sourceId === edge.sourceId && item.outcome === outcome)) {
    return failure(document, `Another connection already uses ${outcomeLabels[outcome]}. Clear or delete it before assigning this outcome.`)
  }
  return success({ ...document, connections: document.connections.map((item) => item.id === id ? { ...item, outcome } : item) })
}

export function reorderConnection(document, id, direction) {
  const edge = document.connections.find((item) => item.id === id)
  const source = document.rectangles.find((node) => node.id === edge?.sourceId)
  if (!edge || !source) return failure(document, 'Select an existing connection.')
  if (source.isMinigame) return failure(document, 'Minigame branch order is always Win, then Lose.')
  if (direction !== -1 && direction !== 1) return failure(document, 'Choose an earlier or later branch position.')
  const indices = document.connections.flatMap((item, index) => item.sourceId === source.id ? [index] : [])
  const index = indices.findIndex((value) => document.connections[value].id === id)
  const other = index + direction
  if (other < 0 || other >= indices.length) return success(document)
  const connections = [...document.connections]
  ;[connections[indices[index]], connections[indices[other]]] = [connections[indices[other]], connections[indices[index]]]
  return success({ ...document, connections })
}

export function toggleMinigame(document, id) {
  const selected = document.rectangles.find((node) => node.id === id)
  if (!selected) return failure(document, 'Select a rectangle first.')
  const used = new Set(document.rectangles.filter((node) => node.isMinigame).map((node) => String(node.minigameNumber)))
  let number = 1
  while (used.has(String(number))) number++
  return success({ ...document,
    connections: selected.isMinigame ? document.connections : document.connections.filter((edge) => edge.sourceId !== id),
    rectangles: document.rectangles.map((node) => node.id === id
    ? { ...node, isMinigame: !selected.isMinigame, minigameNumber: selected.isMinigame ? null : number }
    : node) })
}

export function connectionControls(document, id, graph) {
  const edge = document.connections.find((item) => item.id === id)
  if (!edge) return null
  const source = document.rectangles.find((node) => node.id === edge.sourceId)
  const outgoing = document.connections.filter((item) => item.sourceId === edge.sourceId)
  const index = outgoing.findIndex((item) => item.id === id)
  return {
    sourceId: edge.sourceId, sourceLabel: visibleNodeLabel(source, graph, document.firstNodeId), isMinigame: !!source?.isMinigame,
    outcome: edge.outcome ?? null, storedLabel: edge.label ?? '',
    canEarlier: !source?.isMinigame && index > 0,
    canLater: !source?.isMinigame && index < outgoing.length - 1,
    orderText: source?.isMinigame ? 'Branch order: Win, then Lose' : `Branch order: ${index + 1} of ${outgoing.length}`,
    options: [{ value: null, label: 'Unassigned', disabled: false }, ...OUTCOMES.map((value) => ({
      value, label: outcomeLabels[value],
      disabled: !!source?.isMinigame && outgoing.some((item) => item.id !== id && item.outcome === value),
    }))],
  }
}

export function canEditConnectionLabel(document, id) {
  const connection = document.connections.find((edge) => edge.id === id)
  if (!connection) return false
  const source = document.rectangles.find((node) => node.id === connection.sourceId)
  return !!source && !source.isMinigame
}

export function setConnectionLabel(document, id, value) {
  if (!canEditConnectionLabel(document, id)) return failure(document, 'Minigame outcome labels are fixed. Assign Win or Lose using the connection controls.')
  const label = value.trim().slice(0, 80)
  return success({ ...document, connections: document.connections.map((edge) => {
    if (edge.id !== id) return edge
    const { label: _label, ...rest } = edge
    return label ? { ...rest, label } : rest
  }) })
}

export function removeNode(document, id) {
  return {
    ...document,
    rectangles: document.rectangles.filter((node) => node.id !== id),
    connections: document.connections.filter((edge) => edge.sourceId !== id && edge.targetId !== id),
    firstNodeId: document.firstNodeId === id ? null : document.firstNodeId,
  }
}

export function removeConnection(document, id) {
  return { ...document, connections: document.connections.filter((edge) => edge.id !== id) }
}

export function toggleFirstNode(document, id) {
  if (!document.rectangles.some((node) => node.id === id)) return failure(document, 'Select a rectangle first.')
  return success({ ...document, firstNodeId: document.firstNodeId === id ? null : id })
}
