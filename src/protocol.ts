export type ResponseMetrics = {
  completedAt: number
  rate: number | null
  cost: number | null
  tokens: number | null
  models: string[]
}

export type Snapshot =
  | { state: 'empty' | 'no-workspace' | 'remote' | 'unavailable' | 'error' }
  | {
      state: 'ready'
      sessions: { value: string; label: string }[]
      sessionId: string
      model: string | null
      modelUsage: { model: string; calls: number; subagentCalls: number }[]
      progressRate: number | null
      progressCount: number
      progressTokens: number | null
      status: 'running' | 'succeeded' | 'failed' | 'interrupted' | 'waiting'
      cost: number | null
      averageRate: number | null
      measuredCount: number
      responseCount: number
      outputTokens: number | null
      responses: ResponseMetrics[]
      steps: ResponseMetrics[]
    }

declare module 'orca' {
  interface PluginRequests {
    'metrics.get': { input: { sessionId: string | null }; output: Snapshot }
  }
}
