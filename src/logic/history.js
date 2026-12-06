export function sameDocument(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

export function createHistory(document) {
  return { past: [], present: document, future: [] }
}

export function recordHistory(history, document) {
  if (sameDocument(history.present, document)) return history
  return { past: [...history.past, history.present], present: document, future: [] }
}

export function stepHistory(history, direction) {
  if (direction === 'undo' && history.past.length) {
    return {
      past: history.past.slice(0, -1),
      present: history.past.at(-1),
      future: [...history.future, history.present],
    }
  }
  if (direction === 'redo' && history.future.length) {
    return {
      past: [...history.past, history.present],
      present: history.future.at(-1),
      future: history.future.slice(0, -1),
    }
  }
  return history
}
