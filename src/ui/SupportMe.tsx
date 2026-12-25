// SPDX-License-Identifier: AGPL-3.0-only
// Support me: a key in the status strip, and the ways to give something back
// above it once it is pressed. It never opens by itself, and is not there at
// all while no link is given (brand.ts).

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { SUPPORT_LINKS } from '../brand'
import { useT } from '../i18n/react'

const ICONS = { paypal: '💙', coffee: '☕' } as const

export function SupportMe({ links = SUPPORT_LINKS }: { links?: typeof SUPPORT_LINKS }) {
  // How far from the window's right edge the key ends, while it is open.
  const [right, setRight] = useState<number | null>(null)
  const key = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLElement>(null)
  const t = useT()
  const open = right !== null

  useEffect(() => {
    if (!open) return
    const close = () => setRight(null)
    const away = (e: PointerEvent) => {
      const on = e.target as Node
      if (!box.current?.contains(on) && !key.current?.contains(on)) close()
    }
    // Escape closes this alone, not what is under way in the workspace.
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      close()
      key.current?.focus()
    }
    window.addEventListener('pointerdown', away, true)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', away, true)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('resize', close)
    }
  }, [open])

  const given = links.filter((l) => l.href)
  if (given.length === 0) return null
  return (
    <>
      <button
        ref={key}
        className={open ? 'on' : undefined}
        data-test="support-me"
        aria-expanded={open}
        aria-label={t('support.me')}
        title={t('support.me')}
        onClick={() => setRight(open ? null : Math.max(8, window.innerWidth - (key.current?.getBoundingClientRect().right ?? 0)))}
      >
        <span aria-hidden="true">♥</span> <span className="btxt">{t('support.me')}</span>
      </button>
      {open &&
        createPortal(
          <aside ref={box} className="supportpop" data-test="support-links" style={{ right }}>
            <p>{t('support.text')}</p>
            {given.map((l) => (
              <a key={l.kind} className={`sc-btn ${l.kind}`} data-test={`support-${l.kind}`} href={l.href} target="_blank" rel="noopener noreferrer" onClick={() => setRight(null)}>
                <span className="sc-icon" aria-hidden="true">
                  {ICONS[l.kind]}
                </span>
                {t(`support.${l.kind}`)}
              </a>
            ))}
          </aside>,
          document.body,
        )}
    </>
  )
}
