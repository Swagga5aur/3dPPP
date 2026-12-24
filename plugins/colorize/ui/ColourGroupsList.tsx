// SPDX-License-Identifier: AGPL-3.0-only
// A picture's colours as they are taken: each group side by side in a frame,
// those left out faded and apart. Clicks pick colours; the buttons join the
// picked, part them, or leave them out.

import { useEffect, useState, type ReactNode } from 'react'
import { InfoDot } from '../../../src/ui/InfoDot'
import { headsOf } from '../core/colourGroups'
import type { Hex } from '../../../src/paint/palette'
import { useT } from '../useT'

export function ColourGroupsList({
  groups,
  onJoin,
  onSplit,
  onLeaveOut,
  children,
}: {
  groups: { key: string; colours: Hex[]; of: number[] }
  onJoin: (picked: number[]) => void
  onSplit: (picked: number[]) => void
  onLeaveOut: (picked: number[]) => void
  children?: ReactNode
}) {
  const t = useT()
  const [picked, setPicked] = useState<number[]>([])
  useEffect(() => setPicked([]), [groups.key])
  const out = groups.of.map((g, i) => (g < 0 ? i : -1)).filter((i) => i >= 0)
  const swatch = (i: number) => (
    <button
      key={i}
      className={'colorize-swatch' + (picked.includes(i) ? ' on' : '') + (groups.of[i] < 0 ? ' out' : '')}
      style={{ background: groups.colours[i] }}
      aria-pressed={picked.includes(i)}
      data-test={`colorize-project-colour-${i}`}
      title={t(groups.of[i] < 0 ? 'colorize.project.colours.swatch.out' : 'colorize.project.colours.swatch', { n: i + 1 })}
      onClick={() => setPicked((p) => (p.includes(i) ? p.filter((k) => k !== i) : [...p, i]))}
    />
  )
  const allOut = picked.length > 0 && picked.every((i) => groups.of[i] < 0)
  const done = (f: (p: number[]) => void) => () => {
    f(picked)
    setPicked([])
  }
  return (
    <div data-test="colorize-project-colours-list">
      <div className="sec-head">
        {t('colorize.project.colours.name')}
        <InfoDot title={t('colorize.project.colours.name')}>
          <p>{t('colorize.project.colours.info')}</p>
        </InfoDot>
      </div>
      <div className="colorize-groups">
        {headsOf(groups.of).map((h) => (
          <span key={h} className="colorize-group">
            {groups.of.map((g, i) => (g === h ? swatch(i) : null))}
          </span>
        ))}
        {out.length > 0 && <span className="colorize-group out">{out.map(swatch)}</span>}
      </div>
      <div className="toolrow">
        <button data-test="colorize-project-colours-join" disabled={picked.length < 2} onClick={done(onJoin)} title={t('colorize.project.colours.join.title')}>
          {t('colorize.project.colours.join')}
        </button>
        <button data-test="colorize-project-colours-split" disabled={picked.length === 0} onClick={done(onSplit)} title={t('colorize.project.colours.split.title')}>
          {t('colorize.project.colours.split')}
        </button>
        <button
          data-test="colorize-project-colours-out"
          disabled={picked.length === 0}
          onClick={done(onLeaveOut)}
          title={t(allOut ? 'colorize.project.colours.in.title' : 'colorize.project.colours.out.title')}
        >
          {t(allOut ? 'colorize.project.colours.in' : 'colorize.project.colours.out')}
        </button>
      </div>
      {children}
    </div>
  )
}
