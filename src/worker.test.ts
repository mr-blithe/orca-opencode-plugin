import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as worker from './worker.mjs'

test('does not read a local session for a remote workspace with the same name', async () => {
  const context = { workspaceId: 'folder:one', branch: '', displayName: 'Demo', terminals: [] }
  const folder = { name: 'Demo', kind: 'folder', path: '/code/demo', branch: null }
  const host = mockHost({
    results: {
      'workspace.readContext': context,
      'workspace.list': {
        workspaces: [
          { ...folder, id: 'folder:two', hostId: 'local' },
          { ...folder, id: 'folder:one', hostId: 'ssh:host' }
        ],
        truncated: false
      }
    }
  })
  const mounted = await mountWorker(worker, { host })
  try {
    assert.deepEqual(await mounted.request('metrics.get', { sessionId: null }), { state: 'remote' })
    assert.deepEqual(mounted.refusals, [])
  } finally {
    await mounted.deactivate()
  }
})

test('skips workspace enumeration if there is no active workspace', async () => {
  const host = mockHost({ results: { 'workspace.readContext': null } })
  const mounted = await mountWorker(worker, { host })
  try {
    assert.deepEqual(await mounted.request('metrics.get', { sessionId: null }), { state: 'no-workspace' })
    assert.deepEqual(host.callsOf('workspace.list'), [])
  } finally {
    await mounted.deactivate()
  }
})
