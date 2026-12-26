const MAX_DECODE_TOKENS_PER_SECOND = 3_000
const MIN_REASONING_CHARACTERS_PER_TOKEN = 1
const MS_PER_SECOND = 1_000

export function providerDuration(time, tokens, reasoning, reasoningLength) {
  if (!Number.isFinite(time.streamed) || !Number.isFinite(time.created)) return null
  const request = Math.max(0, time.streamed - time.created)
  const hidden = reasoningLength < reasoning * MIN_REASONING_CHARACTERS_PER_TOKEN
  if (!Number.isFinite(time.firstToken) || hidden) return request
  const decode = Math.max(0, time.streamed - time.firstToken)
  return tokens > (decode / MS_PER_SECOND) * MAX_DECODE_TOKENS_PER_SECOND ? request : decode
}

export function tokensPerSecond(tokens, durationMs) {
  if (!(tokens > 0 && durationMs > 0)) return null
  return tokens / (durationMs / MS_PER_SECOND)
}
