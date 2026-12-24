// SPDX-License-Identifier: AGPL-3.0-only
// The workspace's state, and what the plugin does with it when the scan
// changes (state/colorizeStore.ts, plugin.ts).
import { beforeEach, describe, expect, it } from 'vitest'
import { scanLoaded, scanSwapped } from '../../../src/app/scanEvents'
import { DEFAULT_PALETTE, hexToRgb } from '../../../src/paint/palette'
import { TrianglePaint } from '../../../src/paint/trianglePaint'
import { handColour, handLabel, useColorize } from '../state/colorizeStore'
import plugin from '../plugin'

const paint = () => new TrianglePaint(new Float32Array(9), Uint32Array.from([0, 1, 2]))

beforeEach(() => {
  useColorize.setState({ palette: [...DEFAULT_PALETTE], active: 0, tool: 'brush', erase: false, paint: null, version: 0 })
})

describe('the palette', () => {
  it('reads #rrggbb in either case, and nothing else', () => {
    expect(hexToRgb('#ff8000')).toEqual([255, 128, 0])
    expect(hexToRgb('#FF8000')).toEqual([255, 128, 0])
    expect(hexToRgb('#f80')).toBeNull()
    expect(hexToRgb('red')).toBeNull()
  })
})

describe('the colorize store', () => {
  it('takes only colours that read, and only indices in the palette', () => {
    const c = useColorize.getState()
    c.setColour(1, 'blue')
    c.setColour(99, '#000000')
    c.setActive(99)
    expect(useColorize.getState().palette).toEqual(DEFAULT_PALETTE)
    expect(useColorize.getState().active).toBe(0)
    useColorize.getState().setColour(0, '#ABCDEF')
    expect(handColour(useColorize.getState())).toBe('#abcdef')
  })

  it('paints with the label of the colour in hand, and a colour picked puts the eraser down', () => {
    useColorize.getState().setErase(true)
    useColorize.getState().setActive(3)
    expect(handLabel(useColorize.getState())).toBe(4)
    expect(useColorize.getState().erase).toBe(false)
  })

  it('raises the version when the paint is changed or replaced', () => {
    const v = useColorize.getState().version
    useColorize.getState().attach(paint())
    useColorize.getState().changed()
    expect(useColorize.getState().version).toBe(v + 2)
  })
})

describe('the plugin, as the scan changes', () => {
  it('lets the paint go on a scan loaded, and on another version of it put in place', () => {
    plugin.install?.()
    useColorize.getState().attach(paint())
    scanLoaded({ positions: new Float32Array(9), indices: Uint32Array.from([0, 1, 2]), modelSize: 1 })
    expect(useColorize.getState().paint).toBeNull()
    useColorize.getState().attach(paint())
    scanSwapped()
    expect(useColorize.getState().paint).toBeNull()
  })
})
