// SPDX-License-Identifier: AGPL-3.0-only
// What the imprint owes the library this workspace ships.

import { useT } from '../useT'

export function AssembleNotices() {
  const t = useT()
  return (
    <p>
      {t.rich('assemble.notices.libraries', undefined, {
        manifold: (name) => (
          <a href="https://github.com/elalish/manifold" target="_blank" rel="noopener noreferrer">
            {name}
          </a>
        ),
      })}
    </p>
  )
}
