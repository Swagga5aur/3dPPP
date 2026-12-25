// SPDX-License-Identifier: AGPL-3.0-only
// The Colourise workspace, as the app finds it: see src/plugins/api.ts for
// what each part of this is to the app. Colours painted by hand on the scan,
// shown while the workspace is on screen; each change a step of the undo
// history, kept in a project, and exported as a coloured 3MF.

import type { ScanRulerPlugin } from '../../src/plugins/api'
import { onScan } from '../../src/app/scanEvents'
import { useHistory } from '../../src/state/historyStore'
import { useMark } from '../../src/state/markStore'
import { useColorize } from './state/colorizeStore'
import { useColorizePlugin } from './app/useColorizePlugin'
import { registerColorizeHistory } from './app/colorizeHistory'
import { cancelPair, forgetModel, setRegionPick } from './app/pictureProjection'
import { colorizeSection } from './app/projectSection'
import { registerProjectSection } from '../../src/app/projectSections'
import './ui/colorize.css'
import { msg } from './words'

const plugin: ScanRulerPlugin = {
  id: 'colorize',
  name: msg('colorize.tab.label'),
  workspace: {
    id: 'colorize',
    label: msg('colorize.tab.label'),
    title: msg('colorize.tab.title'),
    icon: 'scanColours',
    order: 30,
  },
  keyboard: {
    keydown(e) {
      // Escape gives the camera back from a marking gesture, as every
      // marking does; what is marked stays.
      if (e.key === 'Escape' && useMark.getState().gesture !== null) {
        useMark.getState().setGesture(null)
        return true
      }
      // Escape stops picking a pair of points for a picture.
      if (e.key === 'Escape' && useColorize.getState().projStep !== null) {
        cancelPair()
        return true
      }
      // Escape stops placing colour spots.
      if (e.key === 'Escape' && useColorize.getState().projSpotting) {
        useColorize.setState({ projSpotting: false })
        return true
      }
      // And picking colours off it.
      if (e.key === 'Escape' && useColorize.getState().projPickRegion) {
        setRegionPick(false)
        return true
      }
      return false
    },
  },
  usePlugin: useColorizePlugin,
  install() {
    registerColorizeHistory()
    registerProjectSection(colorizeSection)
    // The colours are by triangle: a new scan starts in its file's colours or
    // bare, and so does another version of this one, whose triangles are not
    // the ones painted — but for one an undo brings back, which has the paint
    // it had then. The paint of the scan is read afresh.
    // A picture's pairs of points were picked on the scan that went.
    onScan({
      loaded: () => {
        useColorize.getState().attach(null)
        forgetModel()
      },
      swapped: () => {
        useColorize.getState().attach(null)
        if (useHistory.getState().restoring) useColorize.setState({ fileTake: false })
        forgetModel()
      },
    })
  },
}

export default plugin
