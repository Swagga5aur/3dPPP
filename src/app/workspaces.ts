// SPDX-License-Identifier: AGPL-3.0-only
// Which workspaces are on offer. This app is Colourise, Rig and Assemble, all
// of them plugins; the measuring workspaces of ScanRuler underneath are only
// shown in a build, or a test, that has no plugin with a workspace.

import type { ScanRulerPlugin } from '../plugins/api'
import { plugins } from '../plugins/registry'
import { CORE_WORKSPACES, type Workspace } from '../state/shellStore'

type PluginWorkspace = NonNullable<ScanRulerPlugin['workspace']>

/** The plugins' workspaces, in the order of their tabs. */
export const pluginWorkspaces = (): PluginWorkspace[] =>
  plugins()
    .flatMap((p) => (p.workspace ? [p.workspace] : []))
    .sort((a, b) => a.order - b.order)

export const measuringShown = (): boolean => pluginWorkspaces().length === 0

export const workspaceIds = (): readonly Workspace[] => (measuringShown() ? CORE_WORKSPACES : pluginWorkspaces().map((w) => w.id))
