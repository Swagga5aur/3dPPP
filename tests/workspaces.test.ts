// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => vi.resetModules())

describe('the workspaces on offer', () => {
  it('are Colourise, Rig and Assemble, in the order a figure goes through them', async () => {
    const { installPlugins } = await import('../src/plugins/registry')
    const { measuringShown, workspaceIds } = await import('../src/app/workspaces')
    installPlugins()
    expect(workspaceIds()).toEqual(['colorize', 'rig', 'assemble'])
    expect(measuringShown()).toBe(false)
  })

  it('takes a picture dropped anywhere for Colourise’s panel, not for the 2D sheet', async () => {
    const { installPlugins } = await import('../src/plugins/registry')
    const { openAnyFile } = await import('../src/app/openAny')
    const { useStore } = await import('../src/state/store')
    installPlugins()
    const openImage = vi.fn(async () => {}), openFile = vi.fn(async () => {}), other = async () => {}
    await openAnyFile(new File([''], 'drawing.png'), { openFile, openImage, openNominal: other, openProject: other })
    expect(openImage).not.toHaveBeenCalled()
    expect(useStore.getState().errorText).not.toBeNull()
    await openAnyFile(new File([''], 'figure.3mf'), { openFile, openImage, openNominal: other, openProject: other })
    expect(openFile).toHaveBeenCalledOnce()
  })
})
