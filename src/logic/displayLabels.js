// Presentation only: permanent IDs remain lookup keys and never become fallback labels.
export function visibleNodeLabel(node, graph, firstNodeId) {
  if (!node) return 'Missing node'
  const state = graph?.nodeStates?.get(node.id)
  const branchLabel = state?.label ?? graph?.labels?.get(node.id)
  const minigameLabel = node.isMinigame && node.minigameNumber != null
    ? `M${node.minigameNumber}`
    : ''
  const label = branchLabel || (state?.status === 'unconnected' ? 'Unconnected' : '')
  if (label) return minigameLabel ? `${label} (${minigameLabel})` : label
  if (minigameLabel) return minigameLabel
  return node.id === firstNodeId ? 'Crown node' : 'Unnumbered node'
}

export function visibleArrowLabel(edge, nodes, graph, firstNodeId) {
  return `${visibleNodeLabel(nodes.get(edge.sourceId), graph, firstNodeId)} → ${visibleNodeLabel(nodes.get(edge.targetId), graph, firstNodeId)}`
}

