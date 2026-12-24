// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Stefan Hermann (CNC Kitchen) <stefan@cnckitchen.com>
// Changed for 3dPPP in December 2026: says who made this version, what it is
// made from and where its source is, in place of ScanRuler's imprint.

// About: who made this, from what, under which licence, and what it keeps in
// the browser. Opened from the status strip.

import type { ReactNode } from 'react'
import { ORIGIN_URL, SOURCE_URL } from '../brand'
import { plugins } from '../plugins/registry'
import { useStore } from '../state/store'
import { APP_VERSION } from '../version'
import { useModal } from './modalFocus'
import { useT } from '../i18n/react'

const to = (href: string) => (words: ReactNode) => (
  <a href={href} target="_blank" rel="noopener noreferrer">
    {words}
  </a>
)

export function ImprintModal() {
  const open = useStore((s) => s.imprintOpen)
  const close = useStore((s) => s.openImprint)
  const t = useT()

  // Escape closes it; the focus is in it while it is open (modalFocus).
  const dialog = useModal(open, () => close(false))

  if (!open) return null
  // The plugins' notices on the third-party software they ship.
  const notices = plugins().flatMap((p) => (p.notices ? [{ id: p.id, Notices: p.notices }] : []))
  return (
    <div className="modalback" onClick={() => close(false)}>
      <div
        ref={dialog}
        className="modal imprint"
        data-test="imprint-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="imprint-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modalhead">
          <h2 id="imprint-title">{t('imprint.title')}</h2>
          <button className="x" onClick={() => close(false)} aria-label={t('common.close')}>
            ×
          </button>
        </div>
        <p className="dim" data-test="imprint-version">
          {t('imprint.version', { version: APP_VERSION })}
        </p>
        <p>{t.rich('imprint.made', undefined, { me: to('https://github.com/Swagga5aur') })}</p>
        <p>{t.rich('imprint.origin', undefined, { origin: to(ORIGIN_URL) })}</p>

        <h3>{t('imprint.licence')}</h3>
        <p>
          {t.rich('imprint.licence.text', undefined, {
            licence: to('https://www.gnu.org/licenses/agpl-3.0.html'),
            source: to(SOURCE_URL),
          })}
        </p>
        <p>{t('imprint.warranty')}</p>

        <h3>{t('imprint.thirdParty')}</h3>
        <p>{t('imprint.libraries')}</p>
        {notices.map(({ id, Notices }) => (
          <Notices key={id} />
        ))}

        <h3>{t('imprint.privacy')}</h3>
        <ul>
          <li>{t('imprint.local')}</li>
          <li>{t('imprint.storage')}</li>
          <li>{t.rich('imprint.links')}</li>
          <li>{t.rich('imprint.hosting', undefined, { policy: to('https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement') })}</li>
          <li>{t('imprint.noTracking')}</li>
        </ul>
      </div>
    </div>
  )
}
