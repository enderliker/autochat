export async function readJsonBounded<T = unknown>(response: Response, maximumBytes: number): Promise<T> {
  const advertisedLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(advertisedLength) && advertisedLength > maximumBytes) {
    await response.body?.cancel()
    throw new Error('response_too_large')
  }
  if (!response.body) throw new Error('empty_response_body')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maximumBytes) {
        await reader.cancel()
        throw new Error('response_too_large')
      }
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
    return JSON.parse(text) as T
  } finally {
    reader.releaseLock()
  }
}

export async function readTextBounded(response: Response, maximumBytes: number): Promise<string> {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maximumBytes) { await reader.cancel(); break }
      text += decoder.decode(value, { stream: true })
    }
    return text + decoder.decode()
  } catch { return '' } finally { reader.releaseLock() }
}
