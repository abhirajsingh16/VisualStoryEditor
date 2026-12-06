import { OUTCOMES, validateMinigame } from './graph.js'
import { visibleNodeLabel, visibleArrowLabel } from './displayLabels.js'

// Initial export policy: only a node without outgoing connections ends a level.
export function isLevelEnd(outgoingConnections) {
  return outgoingConnections.length === 0
}

function invalidNumberingMessage(graph) {
  // Analysis diagnostics may contain internal IDs. Do not expose those messages.
  switch (graph?.status) {
    case 'cycle':
      return 'Numbering is unavailable because the reachable graph contains a cycle. Resolve the highlighted cycle before exporting.'
    case 'ambiguous':
      return 'Numbering is unavailable because branches have conflicting assignments. Resolve the ambiguous branch connections before exporting.'
    case 'duplicate-label':
      return 'Numbering contains duplicate generated labels. Resolve the conflicting branches before exporting.'
    case 'invalid-connections':
      return 'Numbering is unavailable because connections or minigame outcomes are invalid. Resolve them before exporting.'
    default:
      return 'Fix invalid branch numbering before exporting.'
  }
}

function minigameExportId(node, nodeLabel) {
  const identifier = String(node.minigameNumber ?? '').trim()
  const suffix = identifier.replace(/^(?:MG|M)/i, '')
  if (!/^[1-9]\d*[a-z]*$/i.test(suffix)) {
    throw new Error(`Node "${nodeLabel}" has an invalid minigame identifier. Expected a number with an optional letter suffix, such as 1 or M1a.`)
  }
  return `MG${suffix}`
}

function optionalUrl(value) {
  return typeof value === 'string' && value.trim() ? value : null
}

// Consume the canvas's existing analysis; do not calculate another numbering scheme.
export function buildStoryExport(canvas, graph) {
  const { rectangles, connections, firstNodeId } = canvas
  const nodes = new Map(rectangles.map((node) => [node.id, node]))
  if (firstNodeId == null || !nodes.has(firstNodeId)) {
    throw new Error('Set a crown node before exporting.')
  }
  if (nodes.size !== rectangles.length) {
    throw new Error('Some nodes have conflicting identities. Resolve the duplicate nodes before exporting.')
  }

  const outgoing = new Map(rectangles.map((node) => [node.id, []]))
  for (const edge of connections) {
    if (!nodes.has(edge.sourceId) || !nodes.has(edge.targetId)) {
      throw new Error(`Arrow "${visibleArrowLabel(edge, nodes, graph, firstNodeId)}" is broken: its source or destination is missing. Restore or remove it before exporting.`)
    }
    outgoing.get(edge.sourceId).push(edge)
  }

  if (!graph?.reachable?.has(firstNodeId)) {
    throw new Error('Valid branch numbering is required before exporting.')
  }
  const reachableNodes = rectangles.filter((node) => graph.reachable.has(node.id))
  for (const node of reachableNodes) {
    if (!node.isMinigame) continue
    const validation = validateMinigame(node, outgoing.get(node.id))
    if (!validation.complete) {
      throw new Error(`Minigame "${visibleNodeLabel(node, graph, firstNodeId)}" must have exactly one Win and one Lose connection. ${validation.messages.join(' ')}`)
    }
  }
  if (graph.status !== 'ready') {
    throw new Error(invalidNumberingMessage(graph))
  }
  if (reachableNodes.length !== graph.reachable.size || graph.labels.size !== reachableNodes.length) {
    throw new Error('Branch numbering is incomplete or does not match the current canvas.')
  }

  const exportIds = new Map()
  const owners = new Map()
  for (const node of reachableNodes) {
    const branchLabel = graph.labels.get(node.id)
    const level = graph.levels.get(node.id)
    if (typeof branchLabel !== 'string' || !branchLabel.trim() || !Number.isInteger(level) || level < 1) {
      throw new Error(`Node "${visibleNodeLabel(node, graph, firstNodeId)}" has no valid calculated branch label.`)
    }
    const exportId = node.isMinigame ? minigameExportId(node, visibleNodeLabel(node, graph, firstNodeId)) : branchLabel
    if (owners.has(exportId)) {
      const previous = nodes.get(owners.get(exportId))
      throw new Error(`Nodes "${visibleNodeLabel(previous, graph, firstNodeId)}" and "${visibleNodeLabel(node, graph, firstNodeId)}" share export ID "${exportId}". Resolve the duplicate before exporting.`)
    }
    owners.set(exportId, node.id)
    exportIds.set(node.id, exportId)
  }

  // Sort using existing levels and labels, independent of position or locale.
  const remaining = reachableNodes.filter((node) => node.id !== firstNodeId).sort((a, b) => {
    const levelDifference = graph.levels.get(a.id) - graph.levels.get(b.id)
    if (levelDifference) return levelDifference
    const aLabel = graph.labels.get(a.id)
    const bLabel = graph.labels.get(b.id)
    return aLabel < bLabel ? -1 : aLabel > bLabel ? 1 : 0
  })
  const orderedNodes = [nodes.get(firstNodeId), ...remaining]
  const exportedNodes = orderedNodes.map((node) => {
    const storedConnections = outgoing.get(node.id)
    const orderedConnections = node.isMinigame
      ? OUTCOMES.map((outcome) => storedConnections.find((edge) => edge.outcome === outcome))
      : storedConnections
    const nextID = []
    const choice = []
    for (const edge of orderedConnections) {
      if (!exportIds.has(edge.targetId)) {
        throw new Error(`Arrow "${visibleArrowLabel(edge, nodes, graph, firstNodeId)}" points outside the numbered story. Fix the connection before exporting.`)
      }
      nextID.push(exportIds.get(edge.targetId))
      if (!node.isMinigame && orderedConnections.length > 1) {
        choice.push(typeof edge.label === 'string' && edge.label.trim() ? edge.label : '')
      }
    }
    return {
      storyID: exportIds.get(node.id),
      text: [node.isMinigame ? '(minigame)' : (node.text ?? '')],
      backgroundImg: optionalUrl(node.backgroundImg),
      backgroundMusic: optionalUrl(node.backgroundMusic),
      nextID,
      levelEnd: isLevelEnd(storedConnections),
      choice,
      characters: [null],
    }
  })
  return { exportedNodes, unreachableCount: rectangles.length - reachableNodes.length }
}

export function downloadStoryJson(exportedNodes) {
  const blob = new Blob([JSON.stringify(exportedNodes, null, 2)], { type: 'application/json' })
  let url
  let link
  try {
    url = URL.createObjectURL(blob)
    link = document.createElement('a')
    link.href = url
    link.download = 'story.json'
    link.hidden = true
    document.body.appendChild(link)
    link.click()
  } finally {
    link?.remove()
    // Allow the browser to start consuming the URL before releasing it.
    if (url) setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

export function exportStory(canvas, graph) {
  try {
    const { exportedNodes, unreachableCount } = buildStoryExport(canvas, graph)
    if (unreachableCount > 0 && !window.confirm(
      `${unreachableCount} node${unreachableCount === 1 ? ' is' : 's are'} unreachable from the crown. Exclude ${unreachableCount === 1 ? 'it' : 'them'} and download story.json?`,
    )) {
      return { error: null, cancelled: true }
    }
    downloadStoryJson(exportedNodes)
    return { error: null, cancelled: false }
  } catch (error) {
    return { error: `Could not export story.json: ${error instanceof Error ? error.message : 'An unexpected error occurred.'}`, cancelled: false }
  }
}
