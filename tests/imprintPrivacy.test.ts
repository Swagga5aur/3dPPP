// SPDX-License-Identifier: AGPL-3.0-only
// What About says the app keeps, fetches and is made from, held against the
// code that does it, in each language.

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import en from '../src/locales/en/settings'
import de from '../src/locales/de/settings'
import { ORIGIN_URL, SOURCE_URL } from '../src/brand'

const said = (words: object): string =>
  Object.entries(words)
    .filter(([key]) => key.startsWith('imprint.'))
    .map(([, text]) => String(text))
    .join(' ')

describe.each([['English', said(en)], ['German', said(de)]])('About, in %s', (_, text) => {
  it('names where the work and the settings are kept, and what a link fetches', () => {
    for (const word of ['IndexedDB', 'localStorage', '?open=']) expect(text).toContain(word)
  })
  it('names the project it is based on, its author, the licence and the changes', () => {
    for (const word of ['ScanRuler', 'CNC Kitchen', 'Stefan Hermann', 'GNU Affero General Public License', '2026']) expect(text).toContain(word)
  })
  it('gives nobody else out as answering for the site', () => {
    expect(text).not.toMatch(/Hergatz|Cloudflare|PayPal/)
  })
})

it('links this version’s source, not the original’s, and keeps the licence', () => {
  expect(SOURCE_URL).not.toBe(ORIGIN_URL)
  expect(readFileSync('LICENSE', 'utf8')).toContain('GNU AFFERO GENERAL PUBLIC LICENSE')
})
