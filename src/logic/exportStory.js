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
export function buildStoryExport(canvas, graph, { includeLayout = false } = {}) {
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
    const requiresChoiceText = !node.isMinigame && orderedConnections.length > 1
    for (const edge of orderedConnections) {
      if (!exportIds.has(edge.targetId)) {
        throw new Error(`Arrow "${visibleArrowLabel(edge, nodes, graph, firstNodeId)}" points outside the numbered story. Fix the connection before exporting.`)
      }
      nextID.push(exportIds.get(edge.targetId))
      if (!node.isMinigame && orderedConnections.length > 1) {
        const labelText = typeof edge.label === 'string' ? edge.label.trim() : ''
        if (requiresChoiceText && !labelText) {
          throw new Error(`Arrow "${visibleArrowLabel(edge, nodes, graph, firstNodeId)}" must have text because "${visibleNodeLabel(node, graph, firstNodeId)}" has multiple next connections.`)
        }
        choice.push(labelText)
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
      ...(includeLayout ? { editor: { x: node.x, y: node.y, width: node.width, height: node.height } } : {}),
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

export function exportStory(canvas, graph, options = {}) {
  try {
    const { exportedNodes, unreachableCount } = buildStoryExport(canvas, graph, options)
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

export function importStoryJson(rawText) {
  let data
  try {
    data = JSON.parse(rawText)
  } catch {
    throw new Error('Invalid JSON file.')
  }
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('Story JSON must be a non-empty array of nodes.')
  }

  const timestamp = Date.now()
  const storyIdToId = new Map()
  const itemById = new Map()

  data.forEach((item, index) => {
    if (!item || typeof item.storyID !== 'string' || !item.storyID.trim()) {
      throw new Error(`Node at index ${index} is missing a valid storyID.`)
    }
    const id = `import-${timestamp}-${index}`
    storyIdToId.set(item.storyID, id)
    itemById.set(id, item)
  })

  const firstNodeId = storyIdToId.get(data[0].storyID)

  // BFS from firstNodeId to assign column (level) for auto-layout.
  const levels = new Map([[firstNodeId, 0]])
  const queue = [firstNodeId]
  for (let i = 0; i < queue.length; i++) {
    const currentId = queue[i]
    const currentItem = itemById.get(currentId)
    const nextIds = Array.isArray(currentItem.nextID) ? currentItem.nextID : []
    for (const targetStoryId of nextIds) {
      const targetId = storyIdToId.get(targetStoryId)
      if (!targetId) continue
      if (!levels.has(targetId)) {
        levels.set(targetId, levels.get(currentId) + 1)
        queue.push(targetId)
      }
    }
  }

  // Group nodes by level (unreachable nodes go to the last column).
  const maxLevel = Math.max(0, ...levels.values())
  const columns = new Map()
  for (const [id] of itemById) {
    const level = levels.get(id) ?? maxLevel + 1
    if (!columns.has(level)) columns.set(level, [])
    columns.get(level).push(id)
  }

  const rectangles = []
  const connections = []
  const layoutIds = new Set()
  let edgeIndex = 0
  let nextMinigameNumber = 1

  for (const [level, ids] of columns) {
    ids.forEach((id, rowIndex) => {
      const item = itemById.get(id)
      const minigameMatch = item.storyID.match(/^M(\d+)$/i)
      const isMinigame = item.text?.[0] === '(minigame)' || Boolean(minigameMatch)
      const minigameNumber = isMinigame
        ? (minigameMatch ? Number(minigameMatch[1]) : nextMinigameNumber++)
        : null
      const editor = item.editor
      const hasLayout = editor && Number.isFinite(editor.x) && Number.isFinite(editor.y) && Number.isFinite(editor.width) && Number.isFinite(editor.height)
      if (hasLayout) layoutIds.add(id)

      rectangles.push({
        id,
        x: hasLayout ? editor.x : 100 + level * 280,
        y: hasLayout ? editor.y : 100 + rowIndex * 140,
        width: hasLayout ? editor.width : 200,
        height: hasLayout ? editor.height : 90,
        text: isMinigame ? '' : (Array.isArray(item.text) ? (item.text[0] ?? '') : ''),
        isMinigame,
        ...(minigameNumber != null ? { minigameNumber } : {}),
        ...(item.backgroundImg ? { backgroundImg: item.backgroundImg } : {}),
        ...(item.backgroundMusic ? { backgroundMusic: item.backgroundMusic } : {}),
      })

      const nextIds = Array.isArray(item.nextID) ? item.nextID : []
      nextIds.forEach((targetStoryId, idx) => {
        const targetId = storyIdToId.get(targetStoryId)
        if (!targetId) return
        const edge = {
          id: `import-edge-${timestamp}-${edgeIndex++}`,
          sourceId: id,
          targetId,
        }
        if (isMinigame) {
          edge.outcome = idx === 0 ? 'win' : 'lose'
        } else if (Array.isArray(item.choice) && typeof item.choice[idx] === 'string' && item.choice[idx].trim()) {
          edge.label = item.choice[idx].trim()
        }
        connections.push(edge)
      })
    })
  }

  return { rectangles, connections, firstNodeId, layoutIds }
}
