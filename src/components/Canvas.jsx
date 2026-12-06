import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  analyzeGraphKey, graphKey, connectionGeometry, outputAnchor, connectionPresentation,
  connectNodes, toggleMinigame as toggleMinigameNode,
  canEditConnectionLabel, setConnectionLabel, removeNode, removeConnection, toggleFirstNode,
} from '../logic/graph.js'
import { createHistory, recordHistory, stepHistory, sameDocument } from '../logic/history.js'
import { exportStory, importStoryJson } from '../logic/exportStory.js'
import { visibleNodeLabel } from '../logic/displayLabels.js'

function rectangleBetween(start, end) {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  }
}

function localPoint(event, area) {
  const bounds = area.getBoundingClientRect()
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
}

function worldPoint(point, view) {
  return { x: (point.x - view.x) / view.zoom, y: (point.y - view.y) / view.zoom }
}

function hitRectangle(items, point) {
  return [...items].reverse().find((item) => point.x >= item.x && point.x <= item.x + item.width && point.y >= item.y && point.y <= item.y + item.height)
}

const STORAGE_KEY = 'visual-story-editor-document'

function loadStoredDocument() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed?.rectangles) && Array.isArray(parsed?.connections)) {
        return { rectangles: parsed.rectangles, connections: parsed.connections, firstNodeId: parsed.firstNodeId ?? null }
      }
    }
  } catch {
    // Ignore storage or parse errors
  }
  return { rectangles: [], connections: [], firstNodeId: null }
}

// Only document data belongs in history. Viewport and UI state stay independent.
function useCanvasHistory() {
  const [document, setDocument] = useState(loadStoredDocument)
  const currentRef = useRef(document)
  const historyRef = useRef(createHistory(document))
  const transactionRef = useRef(null)
  const [availability, setAvailability] = useState({ canUndo: false, canRedo: false })

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(document))
    } catch {
      // Ignore storage errors
    }
  }, [document])

  const refresh = useCallback(() => {
    const pending = transactionRef.current && !sameDocument(transactionRef.current, currentRef.current)
    setAvailability({ canUndo: !!pending || historyRef.current.past.length > 0, canRedo: !pending && historyRef.current.future.length > 0 })
  }, [])
  const commit = useCallback(() => {
    transactionRef.current = null
    historyRef.current = recordHistory(historyRef.current, currentRef.current)
    refresh()
  }, [refresh])
  const begin = useCallback(() => {
    commit()
    transactionRef.current = currentRef.current
  }, [commit])
  const change = useCallback((updater) => {
    const next = updater(currentRef.current)
    if (sameDocument(currentRef.current, next)) return
    if (!transactionRef.current) historyRef.current = recordHistory(historyRef.current, next)
    currentRef.current = next
    setDocument(next)
    refresh()
  }, [refresh])
  const cancel = useCallback(() => {
    if (transactionRef.current) {
      currentRef.current = transactionRef.current
      setDocument(transactionRef.current)
      transactionRef.current = null
    }
    refresh()
  }, [refresh])
  const travel = useCallback((direction) => {
    commit()
    historyRef.current = stepHistory(historyRef.current, direction)
    currentRef.current = historyRef.current.present
    setDocument(currentRef.current)
    refresh()
  }, [commit, refresh])
  const setRectangles = useCallback((update) => change((state) => ({ ...state, rectangles: typeof update === 'function' ? update(state.rectangles) : update })), [change])
  return { ...document, ...availability, change, begin, commit, cancel, travel, setRectangles }
}

const minimumSize = 48
const resizeHandles = [
  { side: 'left', className: 'left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize' },
  { side: 'right', className: 'right-0 top-1/2 translate-x-1/2 -translate-y-1/2 cursor-ew-resize' },
  { side: 'top', className: 'left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize' },
  { side: 'bottom', className: 'left-1/2 bottom-0 -translate-x-1/2 translate-y-1/2 cursor-ns-resize' },
]

function resizeRectangle(original, side, delta) {
  const rectangle = { ...original }
  if (side === 'left') {
    rectangle.width = Math.max(minimumSize, original.width - delta.x)
    rectangle.x = original.x + original.width - rectangle.width
  } else if (side === 'right') {
    rectangle.width = Math.max(minimumSize, original.width + delta.x)
  } else if (side === 'top') {
    rectangle.height = Math.max(minimumSize, original.height - delta.y)
    rectangle.y = original.y + original.height - rectangle.height
  } else {
    rectangle.height = Math.max(minimumSize, original.height + delta.y)
  }
  return rectangle
}

function CrownIcon({ className = 'h-5 w-5' }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="m3 6 5 4 4-7 4 7 5-4-2 12H5L3 6Zm3 15h12" />
  </svg>
}

function RectangleComment({ rectangle, editing, onEdit, onChange, onFinish }) {
  const inputRef = useRef(null)
  const contentRef = useRef(null)
  const [height, setHeight] = useState(32)
  useLayoutEffect(() => {
    const content = contentRef.current
    const measure = () => setHeight(content.offsetHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(content)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (editing) inputRef.current?.focus()
  }, [editing])
  const commentClass = 'block w-full min-h-8 whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-md border border-slate-200 bg-slate-50 p-2 text-left font-sans text-xs leading-4 text-slate-500'
  return (
    <foreignObject data-comment-id={rectangle.id} x="0" y={-(height + 16)} width={rectangle.width} height={height} className="cursor-text"
      onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
      <div ref={contentRef}>
      {editing ? (
        <div className="relative">
          {/* Matching text metrics grow the editor upward without a fixed row count. */}
          <div aria-hidden="true" className={`${commentClass} invisible`}>{(rectangle.comment ?? '') + '\u200b'}</div>
          <textarea ref={inputRef} aria-label="Rectangle comment" value={rectangle.comment ?? ''}
            onChange={(event) => onChange(event.target.value)} onBlur={onFinish}
            className={`${commentClass} absolute inset-0 h-full resize-none overflow-hidden select-text outline-none focus:border-blue-300 focus:ring-1 focus:ring-blue-200`} />
        </div>
      ) : (
        <button type="button" aria-label="Edit rectangle comment" onClick={onEdit} className={`${commentClass} hover:border-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300`}>{rectangle.comment}</button>
      )}
      </div>
    </foreignObject>
  )
}

// Each editor owns its draft: Escape never writes to the canvas state.
function InlineEditor({ initialValue, label, prefix, maxLength, centered = false, onCommit, onCancel }) {
  const [draft, setDraft] = useState(initialValue)
  const inputRef = useRef(null)
  const rootRef = useRef(null)
  const finishedRef = useRef(false)
  const finish = useCallback((save) => {
    if (finishedRef.current) return
    finishedRef.current = true
    if (save) onCommit(draft)
    else onCancel()
  }, [draft, onCommit, onCancel])
  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])
  useEffect(() => {
    const outside = (event) => {
      if (!rootRef.current?.contains(event.target)) finish(true)
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [finish])
  return <div ref={rootRef} className="flex h-full w-full items-center rounded border border-blue-400 bg-white px-1 text-xs leading-4 text-slate-800"
    onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
    {prefix && <span className="shrink-0 font-semibold">{prefix}</span>}
    <input ref={inputRef} aria-label={label} inputMode="text" value={draft} maxLength={maxLength}
      onChange={(event) => setDraft(event.target.value)} onBlur={() => finish(true)}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault()
          finish(event.key === 'Enter')
        }
      }} className={`min-w-0 flex-1 select-text bg-transparent text-xs outline-none ${centered ? 'text-center' : ''}`} />
  </div>
}

function nodeHasHeader(rectangle, state, crowned) {
  return !!(state?.label || state?.status === 'unconnected' || rectangle.isMinigame || crowned)
}

function NodeHeader({ rectangle, state, crowned, onSelect }) {
  const graphLabel = state?.label ?? (state?.status === 'unconnected' ? 'Unconnected' : '')
  const graphWidth = graphLabel ? graphLabel.length * 8 + 8 : 0
  const minigameLabel = rectangle.isMinigame ? `M${rectangle.minigameNumber}` : ''
  const minigameWidth = minigameLabel ? minigameLabel.length * 8 + 8 : 0
  const headerWidth = Math.max(32, graphWidth + minigameWidth + (crowned ? 24 : 0))
  const insetX = Math.min(12, rectangle.width / 4)
  const insetY = Math.min(12, rectangle.height / 4)
  if (!nodeHasHeader(rectangle, state, crowned)) return null
  return <svg data-node-header={rectangle.id} x={insetX} y={insetY} width={Math.max(1, rectangle.width - insetX * 2)} height={Math.min(20, rectangle.height / 2)}
    viewBox={`0 0 ${headerWidth} 20`} preserveAspectRatio="xMinYMin meet"
    onPointerDown={(event) => { event.stopPropagation(); onSelect() }} onDoubleClick={(event) => event.stopPropagation()}>
    {graphLabel && <text data-graph-label={rectangle.id} data-label={graphLabel} x="0" y="14" className="fill-slate-800 text-xs font-semibold">
      <title>Automatic graph label (read-only)</title>{graphLabel}
    </text>}
    {minigameLabel && <text data-minigame-label={rectangle.id} data-label={minigameLabel} x={graphWidth} y="14" className="fill-purple-900 text-xs font-bold">
      <title>Minigame identifier (read-only)</title>{minigameLabel}
    </text>}
    {crowned && <svg data-crown-badge={rectangle.id} aria-label="First node" x={graphWidth + minigameWidth + 2} y="2" width="16" height="16" viewBox="0 0 24 24"
      className="pointer-events-none fill-amber-400 stroke-amber-900" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="m3 6 5 4 4-7 4 7 5-4-2 12H5L3 6Zm3 15h12" />
    </svg>}
  </svg>
}

const textClass = 'box-border whitespace-pre-wrap break-words [overflow-wrap:anywhere] p-3 font-sans text-sm leading-5 text-slate-800'
const initialView = { x: 0, y: 0, zoom: 1 }
const buttonClass = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2'

export default function Canvas() {
  const [tool, setTool] = useState('move')
  const { rectangles, connections, firstNodeId, setRectangles,
    change: changeDocument, begin: beginHistory, commit: commitHistory, cancel: cancelHistory, travel: travelHistory, canUndo, canRedo } = useCanvasHistory()
  const [selectedId, setSelectedId] = useState(null)
  const [selectedConnectionId, setSelectedConnectionId] = useState(null)
  const [editingConnectionId, setEditingConnectionId] = useState(null)
  const [editingId, setEditingId] = useState(null)
  const [editingCommentId, setEditingCommentId] = useState(null)
  const [connectionPreview, setConnectionPreview] = useState(null)
  const measureRef = useRef(null)
  const editorRef = useRef(null)
  const markerId = useId()
  const selected = rectangles.find((item) => item.id === selectedId)
  const [preview, setPreview] = useState(null)
  const [view, setView] = useState(initialView)
  const [dragging, setDragging] = useState(false)
  const areaRef = useRef(null)
  const viewRef = useRef(initialView)
  const gestureRef = useRef(null)
  // Monotonic IDs deliberately do not rewind with history.
  const nextIdRef = useRef(1)
  const editingSessionRef = useRef(null)
  const [actionError, setActionError] = useState(null)
  const [showInstructions, setShowInstructions] = useState(false)
  const topologyKey = graphKey({ rectangles, connections, firstNodeId })
  const fileInputRef = useRef(null)
  const handleImportFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const imported = importStoryJson(text)
      const measurer = window.document.createElement('div')
      measurer.style.position = 'absolute'
      measurer.style.visibility = 'hidden'
      measurer.style.pointerEvents = 'none'
      measurer.style.left = '0'
      measurer.style.top = '0'
      window.document.body.appendChild(measurer)
      try {
        imported.rectangles = imported.rectangles.map((rect) => {
          if (imported.layoutIds?.has(rect.id)) return rect
          measurer.className = `${textClass} pt-9`
          measurer.style.width = `${Math.max(1, rect.width - 4)}px`
          measurer.textContent = `${rect.text ?? ''}\u200b`
          return { ...rect, height: Math.max(minimumSize, measurer.scrollHeight + 4) }
        })
      } finally {
        measurer.remove()
      }
      runGraphAction(() => ({
        document: {
          rectangles: imported.rectangles,
          connections: imported.connections,
          firstNodeId: imported.firstNodeId,
        },
        error: null,
      }))
      setSelectedId(null)
      setSelectedConnectionId(null)
      setActionError(null)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to import story JSON.')
    }
  }
  const graph = useMemo(() => analyzeGraphKey(topologyKey), [topologyKey])

  const endText = useCallback(() => {
    if (editingSessionRef.current?.kind === 'text') {
      editingSessionRef.current = null
      commitHistory()
    }
    setEditingId(null)
  }, [commitHistory])

  function beginText(id) {
    endText()
    beginHistory()
    editingSessionRef.current = { kind: 'text', id }
    setEditingId(id)
  }

  useEffect(() => {
    if (editingId === null) return
    const outside = (event) => {
      if (!event.target.closest('textarea[aria-label="Rectangle text"]')) endText()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [editingId, endText])

  function runGraphAction(action) {
    let error = null
    changeDocument((document) => {
      const result = action(document)
      error = result.error
      return result.document
    })
    setActionError(error)
  }

  function selectRectangle(id) {
    setSelectedId(id)
    setSelectedConnectionId(null)
  }

  const deleteConnection = useCallback((id) => {
    changeDocument((document) => removeConnection(document, id))
    setSelectedConnectionId((current) => current === id ? null : current)
    setEditingConnectionId((current) => current === id ? null : current)
  }, [changeDocument])

  function selectConnection(event, id, fromLabel = false) {
    if (event.button !== 0 || !event.isPrimary || gestureRef.current || (!fromLabel && tool !== 'move' && tool !== 'delete' && tool !== 'text')) return
    event.stopPropagation()
    event.preventDefault()
    endText()
    setSelectedId(null)
    if (tool === 'delete') deleteConnection(id)
    else {
      setSelectedConnectionId(id)
      if (tool === 'text' && canEditConnectionLabel({ rectangles, connections }, id)) setEditingConnectionId(id)
    }
  }

  const updateView = useCallback((next) => {
    viewRef.current = next
    setView(next)
  }, [])

  const cancelGesture = useCallback(() => {
    const gesture = gestureRef.current
    gestureRef.current = null
    if (gesture && gesture.kind !== 'pan') cancelHistory()
    if (gesture?.kind === 'pan') updateView(gesture.view)
    setPreview(null)
    setConnectionPreview(null)
    setDragging(false)
    if (gesture?.area.hasPointerCapture(gesture.pointerId)) {
      gesture.area.releasePointerCapture(gesture.pointerId)
    }
  }, [updateView, cancelHistory])

  const deleteRectangle = useCallback((id) => {
    changeDocument((document) => removeNode(document, id))
    setSelectedId((current) => current === id ? null : current)
    setSelectedConnectionId(null)
    setEditingConnectionId(null)
    setEditingId((current) => current === id ? null : current)
    setEditingCommentId((current) => current === id ? null : current)
  }, [changeDocument])

  const finishComment = useCallback((id) => {
    setEditingCommentId((current) => current === id ? null : current)
    setRectangles((items) => items.map((item) => {
      if (item.id !== id || item.comment?.trim()) return item
      const { comment: _comment, ...rest } = item
      return rest
    }))
    if (editingSessionRef.current?.kind === 'comment' && editingSessionRef.current.id === id) {
      editingSessionRef.current = null
      commitHistory()
    }
  }, [setRectangles, commitHistory])

  useEffect(() => {
    if (editingCommentId === null) return
    function handleOutside(event) {
      if (!event.target.closest(`[data-comment-id="${editingCommentId}"]`)) finishComment(editingCommentId)
    }
    // Capture also covers canvas interactions which prevent the default focus change.
    document.addEventListener('pointerdown', handleOutside, true)
    return () => document.removeEventListener('pointerdown', handleOutside, true)
  }, [editingCommentId, finishComment])

  function editComment(rectangle) {
    cancelGesture()
    endText()
    selectRectangle(rectangle.id)
    beginHistory()
    editingSessionRef.current = { kind: 'comment', id: rectangle.id }
    setEditingCommentId(rectangle.id)
  }

  const restoreHistory = useCallback((direction) => {
    cancelGesture()
    editingSessionRef.current = null
    travelHistory(direction)
    setEditingId(null)
    setEditingCommentId(null)
    setEditingConnectionId(null)
    setSelectedId(null)
    setSelectedConnectionId(null)
    setActionError(null)
  }, [cancelGesture, travelHistory])

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        cancelGesture()
        endText()
        if (editingCommentId !== null) finishComment(editingCommentId)
        return
      }
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('textarea, input, select'))) return
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        restoreHistory(event.shiftKey ? 'redo' : 'undo')
        return
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && (selectedId !== null || selectedConnectionId !== null)) {
        event.preventDefault()
        cancelGesture()
        if (selectedConnectionId !== null) deleteConnection(selectedConnectionId)
        else deleteRectangle(selectedId)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [cancelGesture, deleteRectangle, deleteConnection, selectedId, selectedConnectionId, editingCommentId, finishComment, endText, restoreHistory])

  useEffect(() => {
    if (editingId !== null) editorRef.current?.focus()
  }, [editingId])

  const zoomAt = useCallback((point, factor) => {
    if (gestureRef.current) return
    const current = viewRef.current
    const zoom = Math.max(0.0001, Math.min(8, current.zoom * factor))
    const world = worldPoint(point, current)
    updateView({ x: point.x - world.x * zoom, y: point.y - world.y * zoom, zoom })
  }, [updateView])

  useEffect(() => {
    const area = areaRef.current
    function handleWheel(event) {
      if (event.target.closest('textarea, input')) return
      event.preventDefault()
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? area.clientHeight : 1)
      zoomAt(localPoint(event, area), Math.exp(-Math.max(-500, Math.min(500, delta)) * 0.002))
    }
    // A non-passive listener prevents page scrolling and browser pinch zoom here.
    area.addEventListener('wheel', handleWheel, { passive: false })
    return () => area.removeEventListener('wheel', handleWheel)
  }, [zoomAt])

  function startInteraction(event) {
    if (gestureRef.current || !event.isPrimary || (event.button !== 0 && event.button !== 1)) return
    event.preventDefault()
    const area = event.currentTarget
    const point = localPoint(event, area)
    const current = viewRef.current
    const start = worldPoint(point, current)
    const hit = hitRectangle(rectangles, start)
    endText()
    if (event.button === 0) {
      selectRectangle(hit?.id ?? null)
      if (tool === 'delete') {
        if (hit) deleteRectangle(hit.id)
        return
      }
      if (tool === 'text') {
        if (hit) beginText(hit.id)
        return
      }
    }
    const kind = event.button === 1 ? 'pan' : tool === 'rectangle' ? 'draw' : hit ? 'move' : 'pan'
    if (kind !== 'pan') beginHistory()
    area.setPointerCapture(event.pointerId)
    gestureRef.current = { kind, area, pointerId: event.pointerId, point, start, view: current, original: hit }
    setDragging(kind)
    if (kind === 'draw') setPreview(rectangleBetween(start, start))
  }

  function updateInteraction(event) {
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    const point = localPoint(event, gesture.area)
    const end = worldPoint(point, gesture.view)
    if (gesture.kind === 'pan') {
      updateView({ ...gesture.view, x: gesture.view.x + point.x - gesture.point.x, y: gesture.view.y + point.y - gesture.point.y })
    } else if (gesture.kind === 'move') {
      setRectangles((items) => items.map((item) => item.id === gesture.original.id
        ? { ...item, x: gesture.original.x + end.x - gesture.start.x, y: gesture.original.y + end.y - gesture.start.y }
        : item))
    } else if (gesture.kind === 'resize') {
      const resized = resizeRectangle(gesture.original, gesture.side, { x: end.x - gesture.start.x, y: end.y - gesture.start.y })
      setRectangles((items) => items.map((item) => item.id === resized.id ? { ...item, x: resized.x, y: resized.y, width: resized.width, height: resized.height } : item))
    } else if (gesture.kind === 'connect') {
      setConnectionPreview({ sourceId: gesture.sourceId, outcome: gesture.outcome, end })
    } else {
      setPreview(rectangleBetween(gesture.start, end))
    }
  }

  function finishInteraction(event) {
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    updateInteraction(event)
    if (gesture.kind === 'draw') {
      const rectangle = rectangleBetween(gesture.start, worldPoint(localPoint(event, gesture.area), gesture.view))
      if (rectangle.width * gesture.view.zoom >= 5 && rectangle.height * gesture.view.zoom >= 5) {
        const savedRectangle = { id: nextIdRef.current++, ...rectangle, text: '' }
        setRectangles((items) => [...items, savedRectangle])
        selectRectangle(savedRectangle.id)
      }

    }
    if (gesture.kind === 'connect') {
      const target = hitRectangle(rectangles, worldPoint(localPoint(event, gesture.area), gesture.view))
      if (target) {
        const connection = { id: nextIdRef.current++, sourceId: gesture.sourceId, targetId: target.id, outcome: gesture.outcome }
        runGraphAction((document) => connectNodes(document, connection))
      }
    }
    if (gesture.kind !== 'pan') commitHistory()
    gestureRef.current = null
    setPreview(null)
    setConnectionPreview(null)
    setDragging(false)
    if (gesture.area.hasPointerCapture(event.pointerId)) gesture.area.releasePointerCapture(event.pointerId)
  }

  function cancelInteraction(event) {
    if (gestureRef.current?.pointerId === event.pointerId) cancelGesture()
  }

  function startResize(event, rectangle, side) {
    event.stopPropagation()
    if (tool !== 'move' || event.button !== 0 || !event.isPrimary || gestureRef.current) return
    event.preventDefault()
    endText()
    const area = areaRef.current
    beginHistory()
    area.setPointerCapture(event.pointerId)
    const start = worldPoint(localPoint(event, area), viewRef.current)
    gestureRef.current = { kind: 'resize', side, area, pointerId: event.pointerId, original: rectangle, start, view: viewRef.current }
    setDragging(side === 'left' || side === 'right' ? 'resize-horizontal' : 'resize-vertical')
  }

  function startConnection(event, rectangle, outcome) {
    event.stopPropagation()
    if (tool !== 'move' || event.button !== 0 || !event.isPrimary || gestureRef.current) return
    event.preventDefault()
    endText()
    selectRectangle(rectangle.id)
    const area = areaRef.current
    beginHistory()
    area.setPointerCapture(event.pointerId)
    const end = worldPoint(localPoint(event, area), viewRef.current)
    gestureRef.current = { kind: 'connect', area, pointerId: event.pointerId, sourceId: rectangle.id, outcome, view: viewRef.current }
    setConnectionPreview({ sourceId: rectangle.id, outcome, end })
    setDragging('connect')
  }

  function editOnDoubleClick(event) {
    if (tool !== 'move' || event.target.closest('button, textarea, input')) return
    const hit = hitRectangle(rectangles, worldPoint(localPoint(event, areaRef.current), viewRef.current))
    if (!hit) return
    cancelGesture()
    setTool('text')
    selectRectangle(hit.id)
    beginText(hit.id)
  }

  function toggleMinigame() {
    if (!selected || gestureRef.current) return
    runGraphAction((document) => toggleMinigameNode(document, selectedId))
  }

  function editConnectionLabel(event, id) {
    event.stopPropagation()
    if ((tool !== 'move' && tool !== 'text') || gestureRef.current || !canEditConnectionLabel({ rectangles, connections }, id)) return
    endText()
    setSelectedId(null)
    setSelectedConnectionId(id)
    setEditingConnectionId(id)
  }

  function saveConnectionLabel(id, value) {
    runGraphAction((document) => setConnectionLabel(document, id, value))
    setEditingConnectionId(null)
  }

  function fitToText() {
    if (!selected || !measureRef.current || gestureRef.current) return
    const height = Math.max(minimumSize, measureRef.current.scrollHeight + 4)
    setRectangles((items) => items.map((item) => item.id === selectedId ? { ...item, height } : item))
  }

  function fitAll() {
    if (gestureRef.current) return
    if (!rectangles.length) return updateView(initialView)
    const left = Math.min(...rectangles.map((item) => item.x))
    const top = Math.min(...rectangles.map((item) => item.y))
    const right = Math.max(...rectangles.map((item) => item.x + item.width))
    const bottom = Math.max(...rectangles.map((item) => item.y + item.height))
    const { clientWidth: width, clientHeight: height } = areaRef.current
    const zoom = Math.min(1, Math.max(1, width - 64) / (right - left), Math.max(1, height - 160) / (bottom - top))
    updateView({ zoom, x: width / 2 - (left + right) / 2 * zoom, y: height / 2 + 24 - (top + bottom) / 2 * zoom })
  }

  function rectangleStyle(rectangle) {
    return {
      left: rectangle.x * view.zoom + view.x,
      top: rectangle.y * view.zoom + view.y,
      width: rectangle.width * view.zoom,
      height: rectangle.height * view.zoom,
    }
  }

  function zoomFromCenter(factor) {
    const area = areaRef.current
    zoomAt({ x: area.clientWidth / 2, y: area.clientHeight / 2 }, factor)
  }

  return (
    <section className="relative w-full overflow-hidden rounded-lg border border-slate-300 bg-white">
      <div role="toolbar" aria-label="Drawing tools" className="absolute left-1/2 top-4 z-30 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center overflow-x-auto gap-1 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg shadow-slate-900/10">
        <button type="button" aria-label="Undo" title="Undo (Ctrl/Cmd+Z)" disabled={!canUndo}
          onClick={() => restoreHistory('undo')} className={`${buttonClass} text-xl text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40`}>↶</button>
        <button type="button" aria-label="Redo" title="Redo (Ctrl/Cmd+Shift+Z)" disabled={!canRedo}
          onClick={() => restoreHistory('redo')} className={`${buttonClass} text-xl text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40`}>↷</button>
        {[
          { id: 'move', label: 'Move', icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
              <path d="M8 13V6a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v7-3a1.5 1.5 0 0 1 3 0v6a6 6 0 0 1-6 6h-1a6 6 0 0 1-4.8-2.4L4 14a1.5 1.5 0 0 1 2.3-1.9L8 14" />
            </svg>
          ) },
          { id: 'rectangle', label: 'Rectangle', icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
              <rect x="3" y="5" width="18" height="14" rx="2" />
            </svg>
          ) },
          { id: 'delete', label: 'Delete', icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
              <path d="M3 6h18M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7M14 10v7" />
            </svg>
          ) },
          { id: 'text', label: 'Text', icon: 'T' },
        ].map((item) => (
          <button key={item.id} type="button" aria-label={item.label} title={item.label} aria-pressed={tool === item.id}
            onClick={() => { cancelGesture(); endText(); setTool(item.id) }}
            className={`${buttonClass} text-xl ${tool === item.id ? 'bg-blue-100 text-blue-700' : 'text-slate-600 hover:bg-slate-100'}`}>
            <span aria-hidden="true">{item.icon}</span>
          </button>
        ))}
        <button type="button" aria-label="Set as first node" title="Set as first node" disabled={!selected}
          aria-pressed={selectedId !== null && firstNodeId === selectedId}
          onClick={() => runGraphAction((document) => toggleFirstNode(document, selectedId))}
          className={`${buttonClass} ${selectedId !== null && firstNodeId === selectedId ? 'bg-amber-100 text-amber-800' : 'text-slate-600 hover:bg-slate-100'} disabled:cursor-not-allowed disabled:opacity-40`}><CrownIcon /></button>
        <button type="button" aria-label="Toggle minigame" title="Toggle minigame" disabled={!selected} aria-pressed={!!selected?.isMinigame}
          onClick={toggleMinigame} className={`${buttonClass} ${selected?.isMinigame ? 'bg-indigo-100 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'} disabled:cursor-not-allowed disabled:opacity-40`}>
          <span aria-hidden="true" className="relative h-6 w-6 text-xl font-black leading-6">
            <span className="absolute left-0.5 top-0.5 text-indigo-900/50">M</span><span className="absolute left-0 top-0 text-indigo-500">M</span>
          </span>
        </button>
        <button type="button" aria-label="Comment" title="Comment" disabled={!selected} onClick={() => editComment(selected)} className={`${buttonClass} text-xl text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40`}>#</button>
        <button type="button" disabled={!selected} onClick={fitToText} className="h-10 whitespace-nowrap rounded-lg px-3 text-xs font-medium text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40">Fit to Text</button>
        <button type="button" aria-label="Import JSON" title="Import JSON"
          onClick={() => fileInputRef.current?.click()}
          className="h-10 shrink-0 whitespace-nowrap rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">Import JSON</button>
        <input ref={fileInputRef} type="file" accept=".json,application/json" onChange={handleImportFile} className="hidden" />
        <button type="button" aria-label="Export JSON" title="Export JSON"
          onClick={() => setActionError(exportStory({ rectangles, connections, firstNodeId }, graph).error)}
          className="h-10 shrink-0 whitespace-nowrap rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">Export JSON</button>
        <button type="button" aria-label="Export with positioning data" title="Export with positioning data"
          onClick={() => setActionError(exportStory({ rectangles, connections, firstNodeId }, graph, { includeLayout: true }).error)}
          className="h-10 shrink-0 whitespace-nowrap rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">Export w/ Layout</button>
        <button type="button" aria-label="Clear all" title="Clear all" disabled={!rectangles.length}
          onClick={() => {
            cancelGesture()
            endText()
            setSelectedId(null)
            setSelectedConnectionId(null)
            runGraphAction(() => ({ document: { rectangles: [], connections: [], firstNodeId: null }, error: null }))
          }}
          className="h-10 shrink-0 whitespace-nowrap rounded-lg border border-slate-200 px-3 text-xs font-medium text-rose-600 hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:cursor-not-allowed disabled:opacity-40">Clear All</button>
        <p aria-live="polite" className="sr-only">{tool} tool active. Escape cancels the current interaction.</p>
      </div>
      <div
        ref={areaRef}
        role="region"
        aria-label="Infinite rectangle canvas"
        onDoubleClick={editOnDoubleClick}
        onPointerDown={startInteraction}
        onPointerMove={updateInteraction}
        onPointerUp={finishInteraction}
        onPointerCancel={cancelInteraction}
        onLostPointerCapture={cancelInteraction}
        onAuxClick={(event) => { if (event.button === 1) event.preventDefault() }}
        className={`relative h-[calc(100dvh-2px)] min-h-80 w-full touch-none select-none overflow-hidden ${dragging === 'resize-horizontal' ? 'cursor-ew-resize' : dragging === 'resize-vertical' ? 'cursor-ns-resize' : dragging && dragging !== 'draw' ? 'cursor-grabbing' : tool === 'rectangle' ? 'cursor-crosshair' : tool === 'move' ? 'cursor-grab' : tool === 'text' ? 'cursor-text' : 'cursor-default'}`}
      >
        <svg aria-label="Connections" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
          <defs>
            <marker id={markerId} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" className="fill-slate-500" />
            </marker>
            <marker id={`${markerId}-selected`} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" className="fill-blue-600" />
            </marker>
          </defs>
          {connections.map((connection) => {
            const source = rectangles.find((item) => item.id === connection.sourceId)
            const target = rectangles.find((item) => item.id === connection.targetId)
            if (!source || !target) return null
            const { start, end } = connectionGeometry(source, target, connection)
            const coordinates = { x1: start.x * view.zoom + view.x, y1: start.y * view.zoom + view.y, x2: end.x * view.zoom + view.x, y2: end.y * view.zoom + view.y }
            const isSelected = selectedConnectionId === connection.id
            return <g key={connection.id}>
              <line data-connection-id={connection.id} data-source-id={connection.sourceId} data-target-id={connection.targetId} data-outcome={connection.outcome ?? ''} data-selected={isSelected} {...coordinates}
                className={isSelected ? 'stroke-blue-600' : 'stroke-slate-500'} strokeWidth={isSelected ? 3 : 2}
                markerEnd={`url(#${isSelected ? `${markerId}-selected` : markerId})`} />
              <line data-connection-hit={connection.id} {...coordinates} stroke="transparent" strokeWidth="18"
                className={tool === 'move' || tool === 'delete' ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'}
                onPointerDown={(event) => selectConnection(event, connection.id)}
                onDoubleClick={(event) => editConnectionLabel(event, connection.id)} />

            </g>
          })}
          {connectionPreview && (() => {
            const source = rectangles.find((item) => item.id === connectionPreview.sourceId)
            if (!source) return null
            const start = outputAnchor(source, connectionPreview.outcome)
            return <line x1={start.x * view.zoom + view.x} y1={start.y * view.zoom + view.y} x2={connectionPreview.end.x * view.zoom + view.x} y2={connectionPreview.end.y * view.zoom + view.y} className="stroke-slate-500" strokeWidth="2" strokeDasharray="6 4" markerEnd={`url(#${markerId})`} />
          })()}
        </svg>
        {rectangles.map((rectangle) => (
          <div key={rectangle.id} data-rectangle-id={rectangle.id} data-first-node={firstNodeId === rectangle.id} data-minigame={!!rectangle.isMinigame} data-graph-status={graph.nodeStates.get(rectangle.id)?.status} data-cycle={graph.nodeStates.get(rectangle.id)?.cycle} className={`absolute ${graph.nodeStates.get(rectangle.id)?.cycle ? 'outline outline-2 outline-offset-4 outline-red-500' : ''} ${firstNodeId === rectangle.id ? 'bg-amber-200' : rectangle.isMinigame ? 'bg-purple-200' : 'bg-blue-500/10'} ${selectedId === rectangle.id ? 'ring-2 ring-blue-400 ring-offset-2' : ''}`} style={rectangleStyle(rectangle)}>
            <div className={`pointer-events-none absolute inset-0 border-2 ${graph.nodeStates.get(rectangle.id)?.cycle ? 'border-red-600' : rectangle.isMinigame && !graph.nodeStates.get(rectangle.id)?.complete ? 'border-dashed border-amber-600' : 'border-blue-600'}`} />
            {/* SVG scales the text/editor with the world while keeping its font and padding consistent. */}
            <svg className="h-full w-full overflow-visible" viewBox={`0 0 ${rectangle.width} ${rectangle.height}`}>
              <foreignObject x="2" y="2" width={Math.max(1, rectangle.width - 4)} height={Math.max(1, rectangle.height - 4)}>
                {editingId === rectangle.id ? (
                  <textarea ref={editorRef} aria-label="Rectangle text" value={rectangle.text ?? ''}
                    onChange={(event) => { const text = event.target.value; setRectangles((items) => items.map((item) => item.id === rectangle.id ? { ...item, text } : item)) }}
                    onBlur={() => endText()}
                    onPointerDown={(event) => event.stopPropagation()}
                    onDoubleClick={(event) => event.stopPropagation()}
                    className={`${textClass} ${nodeHasHeader(rectangle, graph.nodeStates.get(rectangle.id), firstNodeId === rectangle.id) ? 'pt-9' : ''} block h-full w-full resize-none cursor-text select-text border-0 bg-transparent outline-none`} />
                ) : <div className={`${textClass} ${nodeHasHeader(rectangle, graph.nodeStates.get(rectangle.id), firstNodeId === rectangle.id) ? 'pt-9' : ''} pointer-events-none h-full overflow-hidden`}>{rectangle.text}</div>}
              </foreignObject>
            {(rectangle.comment || editingCommentId === rectangle.id) && (
              <RectangleComment rectangle={rectangle} editing={editingCommentId === rectangle.id}
                onEdit={() => editComment(rectangle)}
                onChange={(comment) => setRectangles((items) => items.map((item) => item.id === rectangle.id ? { ...item, comment } : item))}
                onFinish={() => finishComment(rectangle.id)} />
            )}
              <NodeHeader rectangle={rectangle} state={graph.nodeStates.get(rectangle.id)} crowned={firstNodeId === rectangle.id}
                onSelect={() => { endText(); selectRectangle(rectangle.id) }} />
              {rectangle.isMinigame && !graph.nodeStates.get(rectangle.id)?.complete && (
                <foreignObject x="0" y={rectangle.height + 12} width={Math.max(80, rectangle.width)} height="36" className="pointer-events-none">
                  <div className="rounded bg-amber-50 px-2 py-1 text-xs leading-4 text-amber-800">Incomplete Win/Lose outputs</div>
                </foreignObject>
              )}
            </svg>
            {selectedId === rectangle.id && tool === 'move' && resizeHandles.map(({ side, className }) => (
              <button key={side} type="button" aria-label={`Resize ${side}`} title={`Resize ${side}`}
                onPointerDown={(event) => startResize(event, rectangle, side)}
                onDoubleClick={(event) => event.stopPropagation()}
                className={`absolute z-10 flex h-5 w-5 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${className}`}>
                <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm border border-blue-600 bg-white shadow-sm" />
              </button>
            ))}
            <div className="absolute left-full top-1/2 z-10 flex flex-col gap-2"
              style={{ transform: `translateY(-50%) scale(${view.zoom})`, transformOrigin: 'left center', marginLeft: `${16 * view.zoom}px` }}>
              {graph.nodeStates.get(rectangle.id)?.outputs.map((output) => (
                <button key={output.outcome ?? 'normal'} type="button" data-output={output.outcome ?? 'normal'}
                  aria-label={output.outcome ? `Connect ${output.label} from ${visibleNodeLabel(rectangle, graph, firstNodeId)}` : `Connect from ${visibleNodeLabel(rectangle, graph, firstNodeId)}`}
                  title={`Drag to connect${output.outcome ? ` ${output.label}` : ''}`} disabled={tool !== 'move'}
                  onPointerDown={(event) => startConnection(event, rectangle, output.outcome)}
                  onDoubleClick={(event) => event.stopPropagation()}
                  className={`flex h-8 items-center justify-center rounded-full border bg-white shadow-sm enabled:cursor-crosshair disabled:pointer-events-none disabled:opacity-40 ${output.outcome ? 'w-16 text-xs font-semibold' : 'w-8 text-xl'} ${output.outcome === 'win' ? 'border-emerald-300 text-emerald-700' : output.outcome === 'lose' ? 'border-rose-300 text-rose-700' : 'border-blue-300 text-blue-600'}`}>{output.label}</button>
              ))}
            </div>
          </div>
        ))}
        {preview && <div className="pointer-events-none absolute border-2 border-dashed border-blue-600 bg-blue-500/10" style={rectangleStyle(preview)} />}
        <svg aria-label="Connection labels" className="pointer-events-none absolute inset-0 z-20 h-full w-full overflow-visible">
          {[...connections].sort((a, b) => Number(a.id === editingConnectionId) - Number(b.id === editingConnectionId)).map((connection) => {
            const source = rectangles.find((item) => item.id === connection.sourceId)
            const target = rectangles.find((item) => item.id === connection.targetId)
            if (!source || !target) return null
            const { start, end, labelPoint } = connectionGeometry(source, target, connection)
            const outgoingCount = connections.filter((item) => item.sourceId === connection.sourceId).length
            const presentation = connectionPresentation(connection, source, !source.isMinigame && outgoingCount > 1)
            return <g key={connection.id}>
              {tool === 'text' && <line data-connection-text-hit={connection.id}
                x1={start.x * view.zoom + view.x} y1={start.y * view.zoom + view.y}
                x2={end.x * view.zoom + view.x} y2={end.y * view.zoom + view.y}
                stroke="transparent" strokeWidth="18" className="pointer-events-auto cursor-text"
                onPointerDown={(event) => selectConnection(event, connection.id)}
                onDoubleClick={(event) => editConnectionLabel(event, connection.id)} />}
              {(presentation.label || editingConnectionId === connection.id) && (
                <g transform={`translate(${labelPoint.x * view.zoom + view.x} ${labelPoint.y * view.zoom + view.y}) scale(${view.zoom})`}>
                  <foreignObject data-connection-label={connection.id} x="-90" y="-14" width="180" height="28" className={editingConnectionId === connection.id ? 'pointer-events-auto' : 'pointer-events-none'}
                    onPointerDown={(event) => { if (editingConnectionId !== connection.id) selectConnection(event, connection.id, true); event.stopPropagation() }}
                    onDoubleClick={(event) => editConnectionLabel(event, connection.id)}>
                    {editingConnectionId === connection.id ? <InlineEditor initialValue={connection.label ?? ''} label="Connection label" maxLength={80} centered
                      onCommit={(value) => saveConnectionLabel(connection.id, value)} onCancel={() => setEditingConnectionId(null)} /> :
                      <div className="flex h-full items-center justify-center">
                        <button type="button" title={presentation.editable ? presentation.label : `${presentation.label} (fixed outcome)`} className={`pointer-events-auto max-w-full truncate rounded border bg-white/95 px-2 py-1 text-xs leading-4 ${presentation.invalid ? 'border-amber-300 text-amber-800' : 'border-slate-200 text-slate-600'}`}>{presentation.label}</button>
                      </div>}
                  </foreignObject>
                </g>
              )}
            </g>
          })}
        </svg>
      </div>
      <button type="button" onClick={() => setShowInstructions(true)}
        className="absolute left-4 top-4 z-30 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
        Instructions
      </button>
      <aside aria-label="Graph numbering status" className="absolute left-4 top-24 z-30 max-w-72 rounded-lg border border-slate-200 bg-white/95 p-3 text-xs text-slate-600 shadow-sm">
        <p role={graph.diagnostics.length ? 'alert' : 'status'}>{graph.message}</p>
        {graph.warnings.length > 0 && <details className="mt-2 text-amber-800">
          <summary className="cursor-pointer">{graph.warnings.length} incomplete minigame{graph.warnings.length === 1 ? '' : 's'}</summary>
          <ul className="mt-2 max-h-32 space-y-2 overflow-auto">{graph.warnings.map((warning) => <li key={warning.nodeId}>Minigame “{visibleNodeLabel(rectangles.find((node) => node.id === warning.nodeId), graph, firstNodeId)}”: {warning.message}</li>)}</ul>
        </details>}
        {actionError && <p role="alert" className="mt-2 text-red-700">{actionError}</p>}
      </aside>
      {selected && <div ref={measureRef} aria-hidden="true" className={`${textClass} ${nodeHasHeader(selected, graph.nodeStates.get(selected.id), firstNodeId === selected.id) ? 'pt-9' : ''} pointer-events-none invisible absolute left-0 top-0`} style={{ width: Math.max(1, selected.width - 4) }}>{(selected.text ?? '') + '\u200b'}</div>}
      <div role="group" aria-label="Canvas zoom" className="absolute bottom-4 right-4 flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-lg shadow-slate-900/10">
        <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => zoomFromCenter(1 / 1.2)} className={`${buttonClass} text-slate-600 hover:bg-slate-100`}>−</button>
        <span className="min-w-14 text-center text-xs tabular-nums text-slate-600">{Number((view.zoom * 100).toFixed(2))}%</span>
        <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => zoomFromCenter(1.2)} className={`${buttonClass} text-slate-600 hover:bg-slate-100`}>+</button>
        <button type="button" onClick={fitAll} className="h-10 rounded-lg px-3 text-xs font-medium text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">Fit all</button>
      </div>
      {showInstructions && (
        <div role="dialog" aria-modal="true" aria-label="Instructions"
          onClick={() => setShowInstructions(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
          <div onClick={(event) => event.stopPropagation()}
            className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-700 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-lg font-semibold text-slate-900">Instructions</h2>
              <button type="button" aria-label="Close instructions" onClick={() => setShowInstructions(false)}
                className="rounded-lg px-2.5 py-1 text-sm font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-700">Close</button>
            </div>
            <div className="mt-4 space-y-5 text-sm leading-relaxed text-slate-600">
              <section>
                <h3 className="font-semibold uppercase tracking-wide text-slate-800">Instructions</h3>
                <ul className="mt-2 list-disc space-y-1.5 pl-5">
                  <li><strong>Creating a Scene (Rectangle Tool):</strong> Select the Rectangle tool to draw and create a new scene.</li>
                  <li><strong>Scene Structure:</strong> Each rectangle represents a single scene. Connect scenes using arrows to define a story flow.</li>
                  <li><strong>Connecting Arrows (Palm Tool):</strong> Select the palm (Move) tool in order to connect arrows between scenes.</li>
                  <li><strong>Crown Node:</strong> The first scene of the story must be designated as the crown node by selecting the node and clicking on the crown button.</li>
                  <li><strong>Adding Text (T):</strong> Select the T button and then click on any node to edit or add text to a scene. Double clicking a scene also works.</li>
                  <li><strong>Comments (#):</strong> Select the # button to add comments to any scene.</li>
                  <li><strong>Branching:</strong> Whenever a non minigame scene is branched you need to add text to each arrow which represents the choice.</li>
                </ul>
              </section>
              <section>
                <h3 className="font-semibold uppercase tracking-wide text-slate-800">Importing JSON</h3>
                <ul className="mt-2 list-disc space-y-1.5 pl-5">
                  <li>
                    You can try importing some json files from this link:{' '}
                    <a href="https://drive.google.com/drive/folders/1zL_4-eDZRRh-DrkhkqyLOKGqs5kwht8x" target="_blank" rel="noreferrer"
                      className="break-all text-blue-600 underline hover:text-blue-700">
                      https://drive.google.com/drive/folders/1zL_4-eDZRRh-DrkhkqyLOKGqs5kwht8x
                    </a>
                  </li>
                  <li>You can import any JSON file into the website to view it visually.</li>
                  <li>If the file was exported using layout each node&apos;s/scene&apos;s position and size will be restored. Or else only the connections will be visible and the positioning will be a bit off.</li>
                </ul>
              </section>
              <section>
                <h3 className="font-semibold uppercase tracking-wide text-slate-800">Exporting JSON</h3>
                <ul className="mt-2 list-disc space-y-1.5 pl-5">
                  <li><strong>Export JSON:</strong> Button only exports the story/scene data for backend processing.</li>
                  <li><strong>Export w/Layout:</strong> Will export the story/scene data along with positioning of each node as an optional property called <code className="rounded bg-slate-100 px-1 py-0.5 text-slate-800">editor</code>.</li>
                </ul>
              </section>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
