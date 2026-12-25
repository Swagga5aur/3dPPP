// SPDX-License-Identifier: AGPL-3.0-only
// What this app is called and where its source is. The licence asks that anyone
// using it over a network can get the source of the version they are using, so
// a build put online says which that is (see .github/workflows/pages.yml).

export const APP_NAME = '3dPPP'

export const SOURCE_URL: string = import.meta.env?.VITE_SOURCE_URL || 'https://github.com/Swagga5aur/3dPPP'

/** The project this one is made from. */
export const ORIGIN_URL = 'https://github.com/CNCKitchen/scanruler'

/** Where a tip can be given, listed under "Support me" in the status strip.
 *  One without an address is not shown. */
export const SUPPORT_LINKS: readonly { kind: 'paypal' | 'coffee'; href: string }[] = [
  { kind: 'paypal', href: 'https://www.paypal.com/paypalme/Swagga5aur' },
  { kind: 'coffee', href: 'https://buymeacoffee.com/swagga5aur' },
]
