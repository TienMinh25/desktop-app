export function extractSseLines(value: string, flush: boolean): {
  lines: Array<{ line: string; delimiterBytes: number }>
  remainder: string
} {
  const lines: Array<{ line: string; delimiterBytes: number }> = []
  let lineStart = 0
  let position = 0

  while (position < value.length) {
    const character = value[position]
    if (character !== "\r" && character !== "\n") {
      position += 1
      continue
    }
    if (character === "\r" && position === value.length - 1 && !flush) break

    const isCrLf = character === "\r" && value[position + 1] === "\n"
    const delimiterCharacters = isCrLf ? 2 : 1
    lines.push({ line: value.slice(lineStart, position), delimiterBytes: delimiterCharacters })
    position += delimiterCharacters
    lineStart = position
  }

  let remainder = value.slice(lineStart)
  if (flush && remainder) {
    lines.push({ line: remainder, delimiterBytes: 0 })
    remainder = ""
  }
  return { lines, remainder }
}

