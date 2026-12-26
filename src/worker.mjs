import { resolve } from 'node:path'
import { readSnapshot } from './store.mjs'

export default function activate(orca) {
  orca.panels.handle('metrics.get', async ({ sessionId }) => {
    const context = await orca.host.call('workspace.readContext')
    if (!context?.workspaceId) return { state: 'no-workspace' }
    const { workspaces } = await orca.host.call('workspace.list')
    const workspace = workspaces.find(row => row.id === context.workspaceId)
    if (!workspace?.path) return { state: 'no-workspace' }
    if (workspace.hostId && workspace.hostId !== 'local') return { state: 'remote' }
    return readSnapshot(resolve(workspace.path), sessionId)
  })
}
