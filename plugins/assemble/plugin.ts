// SPDX-License-Identifier: AGPL-3.0-only
// The Assemble workspace, as the app finds it: see src/plugins/api.ts for
// what each part of this is to the app. The model cut into pieces to print —
// flat across, as a slicer cuts, or along a ring drawn round a limb on its
// surface — with pegs and holes, or holes for dowels, made in the two pieces
// of each cut so they go back together; the painted colours carried onto the
// pieces; and the pieces out as one 3MF.

import type { ScanRulerPlugin } from '../../src/plugins/api'
import { onScan } from '../../src/app/scanEvents'
import { faceInHand } from './app/cutInHand'
import { registerAssembleHistory } from './app/assembleHistory'
import { useAssemblePlugin } from './app/useAssemblePlugin'
import { useAssemble } from './state/assembleStore'
import { AssembleNotices } from './ui/AssembleNotices'
import './ui/assemble.css'
import { msg } from './words'

/** The pieces and the cut in hand put away: another scan starts afresh. */
const forget = () =>
  useAssemble.setState({ pieces: [], selected: null, tool: null, ringStops: [], ringClosed: false, connectors: [], placing: false, notice: null, paintVersion: null, scale: 1 })

const plugin: ScanRulerPlugin = {
  id: 'assemble',
  name: msg('assemble.tab.label'),
  workspace: {
    id: 'assemble',
    label: msg('assemble.tab.label'),
    title: msg('assemble.tab.title'),
    icon: 'split',
    order: 40,
  },
  keyboard: {
    keydown(e) {
      if (e.key !== 'Escape') return false
      const s = useAssemble.getState()
      // Escape stops placing connectors, then puts the cut away.
      if (s.placing) {
        s.setPlacing(false)
        return true
      }
      if (s.tool) {
        s.setTool(null)
        return true
      }
      return false
    },
    confirmable() {
      const s = useAssemble.getState()
      return s.tool && !s.busy && faceInHand() ? () => document.querySelector<HTMLButtonElement>('[data-test="assemble-make-cut"]')?.click() : null
    },
  },
  notices: AssembleNotices,
  usePlugin: useAssemblePlugin,
  install() {
    registerAssembleHistory()
    onScan({ loaded: forget, swapped: forget })
  },
}

export default plugin
