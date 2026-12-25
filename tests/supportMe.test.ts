// SPDX-License-Identifier: AGPL-3.0-only
// Support me shows the links that have an address, and nothing without any.

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { SUPPORT_LINKS } from '../src/brand'
import { SupportMe } from '../src/ui/SupportMe'

it('is not there without a link, and closed at first with one', () => {
  expect(renderToStaticMarkup(createElement(SupportMe, { links: [{ kind: 'paypal', href: '' }] }))).toBe('')
  const html = renderToStaticMarkup(createElement(SupportMe, { links: [{ kind: 'coffee', href: 'https://example.org/' }] }))
  expect(html).toContain('aria-expanded="false"')
  expect(html).not.toContain('example.org')
})

it('links safe addresses, none of them ScanRuler’s', () => {
  for (const { href } of SUPPORT_LINKS) if (href) {
    expect(href).toMatch(/^https:\/\//)
    expect(href).not.toMatch(/cnckitchen|CNCStore/i)
  }
})
