// SPDX-License-Identifier: AGPL-3.0-only
// Asked before a skeleton is suggested: which of the parts that look like
// wings are. It lies over the view without covering the model, which shows
// the parts in the same colours and can be turned and clicked meanwhile.

import { useEffect } from 'react'
import { setWing, WING_COLOURS, WING_KINDS } from '../app/rigActions'
import { useRig } from '../state/rigStore'
import { useT } from '../useT'

const cancel = () => useRig.setState({ asking: null })

export function WingDialog({ onDone }: { onDone: () => void }) {
  const t = useT()
  const wings = useRig((s) => s.wings)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancel()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  return (
    <div className="rig-wings" role="dialog" aria-label={t('rig.wings.name')} data-test="rig-wings">
      <div className="sec-head">{t('rig.wings.name')}</div>
      <p className="hint">{t('rig.wings.text')}</p>
      {wings.map((kind, i) => (
        <div className="rig-wing" key={i}>
          <span className="rig-dot" style={{ background: WING_COLOURS[i] }} />
          <span>{t('rig.wings.part', { n: i + 1 })}</span>
          <div className="moderow rig-three" role="radiogroup" aria-label={t('rig.wings.part', { n: i + 1 })}>
            {WING_KINDS.map((k) => (
              <button key={k} role="radio" aria-checked={kind === k} className={kind === k ? 'on' : undefined} data-test={`rig-wing-${i + 1}-${k}`} title={t(`rig.wings.${k}.title`)} onClick={() => setWing(i, k)}>
                {t(`rig.wings.${k}`)}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="toolrow">
        <button data-test="rig-wings-cancel" onClick={cancel}>
          {t('rig.wings.cancel')}
        </button>
        <button className="primary" data-test="rig-wings-done" onClick={onDone}>
          {t('rig.wings.done')}
        </button>
      </div>
    </div>
  )
}
