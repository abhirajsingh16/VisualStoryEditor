import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'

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

function connectionPoints(source, target) {
  const start = { x: source.x + source.width, y: source.y + source.height / 2 }
  const center = { x: target.x + target.width / 2, y: target.y + target.height / 2 }
  const dx = start.x - center.x || (start.y === center.y ? -1 : 0)
  const dy = start.y - center.y
  // Intersect the line with the target boundary, including targets above or left.
  const scale = 1 / Math.max(Math.abs(dx) / (target.width / 2), Math.abs(dy) / (target.height / 2))
  return { start, end: { x: center.x + dx * scale, y: center.y + dy * scale } }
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
function InlineEditor({ initialValue, label, prefix, maxLength, onCommit, onCancel }) {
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
      }} className="min-w-0 flex-1 select-text bg-transparent text-xs outline-none" />
  </div>
}

function MinigameLabel({ rectangle, crowned, onSelect, onNumberChange }) {
  const [editing, setEditing] = useState(false)
  const headerWidth = Math.max(64, String(rectangle.minigameNumber).length * 8 + 20) + (crowned ? 28 : 0)
  const insetX = Math.min(12, rectangle.width / 4)
  const insetY = Math.min(12, rectangle.height / 4)
  return <svg data-minigame-label={rectangle.id} x={insetX} y={insetY} width={Math.max(1, rectangle.width - insetX * 2)} height={Math.min(20, rectangle.height / 2)}
    viewBox={`0 0 ${headerWidth} 20`} preserveAspectRatio="xMinYMin meet">
    <foreignObject width={headerWidth - (crowned ? 28 : 0)} height="20"
      onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
      {editing ? <InlineEditor initialValue={String(rectangle.minigameNumber)} label="Minigame number" prefix="M" maxLength={16}
        onCommit={(value) => { onNumberChange(value); setEditing(false) }} onCancel={() => setEditing(false)} /> :
        <button type="button" title="Double-click to edit minigame number" onClick={onSelect}
          onDoubleClick={() => { onSelect(); setEditing(true) }}
          className="block h-5 max-w-full truncate rounded px-1 text-left text-xs font-bold leading-5 text-indigo-900 hover:bg-white/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-indigo-500">M{rectangle.minigameNumber}</button>}
    </foreignObject>
    {crowned && <svg data-crown-badge={rectangle.id} aria-label="First node" x={headerWidth - 20} y="2" width="16" height="16" viewBox="0 0 24 24"
      className="pointer-events-none fill-amber-400 stroke-amber-900" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="m3 6 5 4 4-7 4 7 5-4-2 12H5L3 6Zm3 15h12" />
    </svg>}
  </svg>
}

const textClass = 'box-border whitespace-pre-wrap break-words [overflow-wrap:anywhere] p-3 font-sans text-sm leading-5 text-slate-800'
const initialView = { x: 0, y: 0, zoom: 1 }
const buttonClass = 'flex h-10 w-10 items-center justify-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2'

export default function Canvas() {
  const [tool, setTool] = useState('move')
  const [rectangles, setRectangles] = useState([])
  const [connections, setConnections] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [selectedConnectionId, setSelectedConnectionId] = useState(null)
  const [firstNodeId, setFirstNodeId] = useState(null)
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
  const nextIdRef = useRef(1)

  function selectRectangle(id) {
    setSelectedId(id)
    setSelectedConnectionId(null)
  }

  const deleteConnection = useCallback((id) => {
    setConnections((items) => items.filter((item) => item.id !== id))
    setSelectedConnectionId((current) => current === id ? null : current)
    setEditingConnectionId((current) => current === id ? null : current)
  }, [])

  function selectConnection(event, id, fromLabel = false) {
    if (event.button !== 0 || !event.isPrimary || gestureRef.current || (!fromLabel && tool !== 'move' && tool !== 'delete')) return
    event.stopPropagation()
    event.preventDefault()
    setEditingId(null)
    setSelectedId(null)
    if (tool === 'delete') deleteConnection(id)
    else setSelectedConnectionId(id)
  }

  const updateView = useCallback((next) => {
    viewRef.current = next
    setView(next)
  }, [])

  const cancelGesture = useCallback(() => {
    const gesture = gestureRef.current
    gestureRef.current = null
    if (gesture?.kind === 'move' || gesture?.kind === 'resize') {
      setRectangles((items) => items.map((item) => item.id === gesture.original.id ? { ...item, x: gesture.original.x, y: gesture.original.y, width: gesture.original.width, height: gesture.original.height } : item))
    }
    if (gesture?.kind === 'pan') updateView(gesture.view)
    setPreview(null)
    setConnectionPreview(null)
    setDragging(false)
    if (gesture?.area.hasPointerCapture(gesture.pointerId)) {
      gesture.area.releasePointerCapture(gesture.pointerId)
    }
  }, [updateView])

  const deleteRectangle = useCallback((id) => {
    setRectangles((items) => items.filter((item) => item.id !== id))
    setConnections((items) => items.filter((item) => item.sourceId !== id && item.targetId !== id))
    setSelectedId((current) => current === id ? null : current)
    setSelectedConnectionId(null)
    setEditingConnectionId(null)
    setFirstNodeId((current) => current === id ? null : current)
    setEditingId((current) => current === id ? null : current)
    setEditingCommentId((current) => current === id ? null : current)
  }, [])

  const finishComment = useCallback((id) => {
    setEditingCommentId((current) => current === id ? null : current)
    setRectangles((items) => items.map((item) => {
      if (item.id !== id || item.comment?.trim()) return item
      const { comment: _comment, ...rest } = item
      return rest
    }))
  }, [])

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
    setEditingId(null)
    selectRectangle(rectangle.id)
    setEditingCommentId(rectangle.id)
  }

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        cancelGesture()
        setEditingId(null)
        if (editingCommentId !== null) finishComment(editingCommentId)
        return
      }
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('textarea, input, select'))) return
      if ((event.key === 'Delete' || event.key === 'Backspace') && (selectedId !== null || selectedConnectionId !== null)) {
        event.preventDefault()
        cancelGesture()
        if (selectedConnectionId !== null) deleteConnection(selectedConnectionId)
        else deleteRectangle(selectedId)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [cancelGesture, deleteRectangle, deleteConnection, selectedId, selectedConnectionId, editingCommentId, finishComment])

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
    setEditingId(null)
    if (event.button === 0) {
      selectRectangle(hit?.id ?? null)
      if (tool === 'delete') {
        if (hit) deleteRectangle(hit.id)
        return
      }
      if (tool === 'text') {
        if (hit) setEditingId(hit.id)
        return
      }
    }
    const kind = event.button === 1 ? 'pan' : tool === 'rectangle' ? 'draw' : hit ? 'move' : 'pan'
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
      setConnectionPreview({ sourceId: gesture.sourceId, end })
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
      if (target && target.id !== gesture.sourceId) {
        const connection = { id: nextIdRef.current++, sourceId: gesture.sourceId, targetId: target.id }
        setConnections((items) => items.some((item) => item.sourceId === connection.sourceId && item.targetId === connection.targetId) ? items : [...items, connection])
      }
    }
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
    setEditingId(null)
    const area = areaRef.current
    area.setPointerCapture(event.pointerId)
    const start = worldPoint(localPoint(event, area), viewRef.current)
    gestureRef.current = { kind: 'resize', side, area, pointerId: event.pointerId, original: rectangle, start, view: viewRef.current }
    setDragging(side === 'left' || side === 'right' ? 'resize-horizontal' : 'resize-vertical')
  }

  function startConnection(event, rectangle) {
    event.stopPropagation()
    if (tool !== 'move' || event.button !== 0 || !event.isPrimary || gestureRef.current) return
    event.preventDefault()
    setEditingId(null)
    selectRectangle(rectangle.id)
    const area = areaRef.current
    area.setPointerCapture(event.pointerId)
    const end = worldPoint(localPoint(event, area), viewRef.current)
    gestureRef.current = { kind: 'connect', area, pointerId: event.pointerId, sourceId: rectangle.id, view: viewRef.current }
    setConnectionPreview({ sourceId: rectangle.id, end })
    setDragging('connect')
  }

  function editOnDoubleClick(event) {
    if (tool !== 'move' || event.target.closest('button, textarea, input')) return
    const hit = hitRectangle(rectangles, worldPoint(localPoint(event, areaRef.current), viewRef.current))
    if (!hit) return
    cancelGesture()
    setTool('text')
    selectRectangle(hit.id)
    setEditingId(hit.id)
  }

  function toggleMinigame() {
    if (!selected || gestureRef.current) return
    setRectangles((items) => {
      const current = items.find((item) => item.id === selectedId)
      if (!current) return items
      const used = new Set(items.filter((item) => item.isMinigame).map((item) => String(item.minigameNumber)))
      let number = 1
      while (used.has(String(number))) number++
      return items.map((item) => item.id === selectedId
        ? { ...item, isMinigame: !current.isMinigame, minigameNumber: current.isMinigame ? null : number }
        : item)
    })
  }

  function changeMinigameNumber(id, value) {
    const match = /^(\d+)([a-z]*)$/i.exec(value.trim())
    if (!match) return
    const number = Number(match[1])
    if (!Number.isSafeInteger(number) || number < 1) return
    const name = `${number}${match[2].toLowerCase()}`
    setRectangles((items) => {
      if (items.some((item) => item.id !== id && item.isMinigame && String(item.minigameNumber) === name)) return items
      return items.map((item) => item.id === id && item.isMinigame ? { ...item, minigameNumber: name } : item)
    })
  }

  function editConnectionLabel(event, id) {
    event.stopPropagation()
    if (tool !== 'move' || gestureRef.current) return
    setEditingId(null)
    setSelectedId(null)
    setSelectedConnectionId(id)
    setEditingConnectionId(id)
  }

  function saveConnectionLabel(id, value) {
    const label = value.trim()
    setConnections((items) => items.map((item) => {
      if (item.id !== id) return item
      const { label: _label, ...rest } = item
      return label ? { ...rest, label } : rest
    }))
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
      <div role="toolbar" aria-label="Drawing tools" className="absolute left-1/2 top-4 z-10 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg shadow-slate-900/10">
        {[
          { id: 'move', label: 'Move', icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
              <path d="M8 13V6a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v7-3a1.5 1.5 0 0 1 3 0v6a6 6 0 0 1-6 6h-1a6 6 0 0 1-4.8-2.4L4 14a1.5 1.5 0 0 1 2.3-1.9L8 14" />
            </svg>
          ) },
          { id: 'rectangle', label: 'Rectangle', icon: '▭' },
          { id: 'delete', label: 'Delete', icon: (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
              <path d="M3 6h18M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M5 6l1 14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-14M10 10v7M14 10v7" />
            </svg>
          ) },
          { id: 'text', label: 'Text', icon: 'T' },
        ].map((item) => (
          <button key={item.id} type="button" aria-label={item.label} title={item.label} aria-pressed={tool === item.id}
            onClick={() => { cancelGesture(); setEditingId(null); setTool(item.id) }}
            className={`${buttonClass} text-xl ${tool === item.id ? 'bg-blue-100 text-blue-700' : 'text-slate-600 hover:bg-slate-100'}`}>
            <span aria-hidden="true">{item.icon}</span>
          </button>
        ))}
        <button type="button" aria-label="Set as first node" title="Set as first node" disabled={!selected}
          aria-pressed={selectedId !== null && firstNodeId === selectedId}
          onClick={() => setFirstNodeId((current) => current === selectedId ? null : selectedId)}
          className={`${buttonClass} ${selectedId !== null && firstNodeId === selectedId ? 'bg-amber-100 text-amber-800' : 'text-slate-600 hover:bg-slate-100'} disabled:cursor-not-allowed disabled:opacity-40`}><CrownIcon /></button>
        <button type="button" aria-label="Toggle minigame" title="Toggle minigame" disabled={!selected} aria-pressed={!!selected?.isMinigame}
          onClick={toggleMinigame} className={`${buttonClass} ${selected?.isMinigame ? 'bg-indigo-100 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'} disabled:cursor-not-allowed disabled:opacity-40`}>
          <span aria-hidden="true" className="relative h-6 w-6 text-xl font-black leading-6">
            <span className="absolute left-0.5 top-0.5 text-indigo-900/50">M</span><span className="absolute left-0 top-0 text-indigo-500">M</span>
          </span>
        </button>
        <button type="button" aria-label="Comment" title="Comment" disabled={!selected} onClick={() => editComment(selected)} className={`${buttonClass} text-xl text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40`}>#</button>
        <button type="button" disabled={!selected} onClick={fitToText} className="h-10 whitespace-nowrap rounded-lg px-3 text-xs font-medium text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40">Fit to Text</button>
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
            const { start, end } = connectionPoints(source, target)
            const coordinates = { x1: start.x * view.zoom + view.x, y1: start.y * view.zoom + view.y, x2: end.x * view.zoom + view.x, y2: end.y * view.zoom + view.y }
            const isSelected = selectedConnectionId === connection.id
            return <g key={connection.id}>
              <line data-connection-id={connection.id} data-selected={isSelected} {...coordinates}
                className={isSelected ? 'stroke-blue-600' : 'stroke-slate-500'} strokeWidth={isSelected ? 3 : 2}
                markerEnd={`url(#${isSelected ? `${markerId}-selected` : markerId})`} />
              <line data-connection-hit={connection.id} {...coordinates} stroke="transparent" strokeWidth="18"
                className={tool === 'move' || tool === 'delete' ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'}
                onPointerDown={(event) => selectConnection(event, connection.id)}
                onDoubleClick={(event) => editConnectionLabel(event, connection.id)} />
              {(connection.label || editingConnectionId === connection.id) && (
                <g transform={`translate(${(start.x + end.x) / 2 * view.zoom + view.x} ${(start.y + end.y) / 2 * view.zoom + view.y}) scale(${view.zoom})`}>
                  <foreignObject data-connection-label={connection.id} x="-90" y="-32" width="180" height="28" className="pointer-events-auto"
                    onPointerDown={(event) => { if (editingConnectionId !== connection.id) selectConnection(event, connection.id, true); event.stopPropagation() }}
                    onDoubleClick={(event) => editConnectionLabel(event, connection.id)}>
                    {editingConnectionId === connection.id ? <InlineEditor initialValue={connection.label ?? ''} label="Connection label" maxLength={80}
                      onCommit={(value) => saveConnectionLabel(connection.id, value)} onCancel={() => setEditingConnectionId(null)} /> :
                      <div className="flex h-full items-center justify-center">
                        <button type="button" title={connection.label} className="max-w-full truncate rounded border border-slate-200 bg-white/95 px-2 py-1 text-xs leading-4 text-slate-600">{connection.label}</button>
                      </div>}
                  </foreignObject>
                </g>
              )}
            </g>
          })}
          {connectionPreview && (() => {
            const source = rectangles.find((item) => item.id === connectionPreview.sourceId)
            if (!source) return null
            return <line x1={(source.x + source.width) * view.zoom + view.x} y1={(source.y + source.height / 2) * view.zoom + view.y} x2={connectionPreview.end.x * view.zoom + view.x} y2={connectionPreview.end.y * view.zoom + view.y} className="stroke-slate-500" strokeWidth="2" strokeDasharray="6 4" markerEnd={`url(#${markerId})`} />
          })()}
        </svg>
        {rectangles.map((rectangle) => (
          <div key={rectangle.id} data-rectangle-id={rectangle.id} data-first-node={firstNodeId === rectangle.id} data-minigame={!!rectangle.isMinigame} className={`absolute ${firstNodeId === rectangle.id ? 'bg-amber-200' : rectangle.isMinigame ? 'bg-purple-200' : 'bg-blue-500/10'} ${selectedId === rectangle.id ? 'ring-2 ring-blue-400 ring-offset-2' : ''}`} style={rectangleStyle(rectangle)}>
            <div className="pointer-events-none absolute inset-0 border-2 border-blue-600" />
            {/* SVG scales the text/editor with the world while keeping its font and padding consistent. */}
            <svg className="h-full w-full overflow-visible" viewBox={`0 0 ${rectangle.width} ${rectangle.height}`}>
              <foreignObject x="2" y="2" width={Math.max(1, rectangle.width - 4)} height={Math.max(1, rectangle.height - 4)}>
                {editingId === rectangle.id ? (
                  <textarea ref={editorRef} aria-label="Rectangle text" value={rectangle.text ?? ''}
                    onChange={(event) => { const text = event.target.value; setRectangles((items) => items.map((item) => item.id === rectangle.id ? { ...item, text } : item)) }}
                    onBlur={() => setEditingId(null)}
                    onPointerDown={(event) => event.stopPropagation()}
                    onDoubleClick={(event) => event.stopPropagation()}
                    className={`${textClass} ${firstNodeId === rectangle.id || rectangle.isMinigame ? 'pt-9' : ''} block h-full w-full resize-none cursor-text select-text border-0 bg-transparent outline-none`} />
                ) : <div className={`${textClass} ${firstNodeId === rectangle.id || rectangle.isMinigame ? 'pt-9' : ''} pointer-events-none h-full overflow-hidden`}>{rectangle.text}</div>}
              </foreignObject>
            {(rectangle.comment || editingCommentId === rectangle.id) && (
              <RectangleComment rectangle={rectangle} editing={editingCommentId === rectangle.id}
                onEdit={() => editComment(rectangle)}
                onChange={(comment) => setRectangles((items) => items.map((item) => item.id === rectangle.id ? { ...item, comment } : item))}
                onFinish={() => finishComment(rectangle.id)} />
            )}
              {rectangle.isMinigame && <MinigameLabel rectangle={rectangle} crowned={firstNodeId === rectangle.id}
                onSelect={() => { setEditingId(null); selectRectangle(rectangle.id) }} onNumberChange={(value) => changeMinigameNumber(rectangle.id, value)} />}
              {firstNodeId === rectangle.id && !rectangle.isMinigame && (
                <svg data-crown-badge={rectangle.id} aria-label="First node" x={Math.min(12, rectangle.width / 4)} y={Math.min(12, rectangle.height / 4)}
                  width={Math.min(16, rectangle.width / 3, rectangle.height / 3)} height={Math.min(16, rectangle.width / 3, rectangle.height / 3)}
                  viewBox="0 0 24 24" className="pointer-events-none fill-amber-400 stroke-amber-900" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m3 6 5 4 4-7 4 7 5-4-2 12H5L3 6Zm3 15h12" />
                </svg>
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
            <button type="button" aria-label={`Connect rectangle ${rectangle.id}`} title="Drag to connect" disabled={tool !== 'move'}
              onPointerDown={(event) => startConnection(event, rectangle)}
              onDoubleClick={(event) => event.stopPropagation()}
              className="absolute left-full top-1/2 z-10 ml-4 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-blue-300 bg-white text-xl text-blue-600 shadow-sm enabled:cursor-crosshair disabled:pointer-events-none disabled:opacity-40">→</button>
          </div>
        ))}
        {preview && <div className="pointer-events-none absolute border-2 border-dashed border-blue-600 bg-blue-500/10" style={rectangleStyle(preview)} />}
      </div>
      {selected && <div ref={measureRef} aria-hidden="true" className={`${textClass} ${firstNodeId === selected.id || selected.isMinigame ? 'pt-9' : ''} pointer-events-none invisible absolute left-0 top-0`} style={{ width: Math.max(1, selected.width - 4) }}>{(selected.text ?? '') + '\u200b'}</div>}
      <div role="group" aria-label="Canvas zoom" className="absolute bottom-4 right-4 flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-lg shadow-slate-900/10">
        <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => zoomFromCenter(1 / 1.2)} className={`${buttonClass} text-slate-600 hover:bg-slate-100`}>−</button>
        <span className="min-w-14 text-center text-xs tabular-nums text-slate-600">{Number((view.zoom * 100).toFixed(2))}%</span>
        <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => zoomFromCenter(1.2)} className={`${buttonClass} text-slate-600 hover:bg-slate-100`}>+</button>
        <button type="button" onClick={fitAll} className="h-10 rounded-lg px-3 text-xs font-medium text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">Fit all</button>
      </div>
    </section>
  )
}
