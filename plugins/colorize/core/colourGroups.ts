// SPDX-License-Identifier: AGPL-3.0-only
// A picture's colours as they are taken: for each, the colour of its group —
// the first of the group, which is its most common, as the colours are listed
// most common first — or −1 for one left out. Each change gives a new list.

/** The colours picked, and the groups they are in, made one group. */
export function joined(of: readonly number[], picked: readonly number[]): number[] {
  if (picked.length < 2) return of.slice()
  const groups = new Set(picked.map((i) => (of[i] >= 0 ? of[i] : i)))
  const members = of.map((_, i) => i).filter((i) => picked.includes(i) || (of[i] >= 0 && groups.has(of[i])))
  const head = Math.min(...members)
  return of.map((g, i) => (members.includes(i) ? head : g))
}

/** Each colour picked put where `to` says; a group whose first colour left
 *  takes its next as its head. */
function moved(of: readonly number[], picked: readonly number[], to: (i: number) => number): number[] {
  const out = of.slice()
  for (const i of picked) {
    const was = out[i]
    out[i] = to(i)
    if (was === i) {
      const rest = out.map((_, k) => k).filter((k) => k !== i && out[k] === i)
      for (const k of rest) out[k] = rest[0]
    }
  }
  return out
}

/** Each colour picked taken on its own again. */
export const parted = (of: readonly number[], picked: readonly number[]): number[] => moved(of, picked, (i) => i)

/** The colours picked left out — or, all left out already, taken again. */
export function leftOut(of: readonly number[], picked: readonly number[]): number[] {
  return picked.every((i) => of[i] < 0) ? parted(of, picked) : moved(of, picked, () => -1)
}

/** The colours that paint, each group by its first. */
export const headsOf = (of: readonly number[]): number[] => [...new Set(of.filter((g) => g >= 0))].sort((a, b) => a - b)
