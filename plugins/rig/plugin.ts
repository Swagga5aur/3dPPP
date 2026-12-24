// SPDX-License-Identifier: AGPL-3.0-only
// The Rig workspace, as the app finds it: see src/plugins/api.ts for what
// each part of this is to the app. A simple skeleton placed inside the model
// by clicks, the parts that are to stay still painted, the model posed by
// dragging it, its painted colours kept, and
// the posed model saved or handed on to be cut into pieces.

import { onScan } from '../../src/app/scanEvents'
import { registerProjectSection } from '../../src/app/projectSections'
import type { ScanRulerPlugin } from '../../src/plugins/api'
import { rigSection } from './app/projectSection'
import { removeJoint, takeBack } from './app/rigActions'
import { registerRigHistory } from './app/rigHistory'
import { useRigPlugin } from './app/useRigPlugin'
import { RIG_START, useRig } from './state/rigStore'
import './ui/rig.css'
import { msg } from './words'

const plugin: ScanRulerPlugin = {
  id: 'rig',
  name: msg('rig.tab.label'),
  workspace: {
    id: 'rig',
    label: msg('rig.tab.label'),
    title: msg('rig.tab.title'),
    icon: 'rig',
    // Between Colourise and Assemble: painted, posed, then cut.
    order: 35,
    useBusy: () => {
      const { busy, mode } = useRig()
      return busy ? { label: msg(mode === 'build' ? 'rig.suggest.working' : 'rig.pose.working') } : null
    },
  },
  keyboard: {
    keydown(e) {
      const { mode, selected, busy } = useRig.getState()
      if ((e.key === 'Delete' || e.key === 'Backspace') && mode === 'build' && selected !== null && !busy) {
        removeJoint(selected)
        return true
      }
      return false
    },
  },
  usePlugin: useRigPlugin,
  install() {
    registerRigHistory()
    registerProjectSection(rigSection)
    onScan({
      loaded: () => {
        takeBack()
        useRig.setState({ ...RIG_START })
      },
      // The same part, edited: the skeleton still fits it, and hangs on the
      // new surface when it is next posed.
      swapped: () => {
        takeBack()
        useRig.setState({ mesh: null, area: null, bound: null, clashes: null })
      },
    })
  },
}

export default plugin
