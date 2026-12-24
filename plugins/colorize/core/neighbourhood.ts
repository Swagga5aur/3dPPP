// SPDX-License-Identifier: AGPL-3.0-only
// What a picture shows round each triangle, not at it alone: the share of
// the surface near it, by area, it shows in each colour. A picture's
// lighting reads a patch of fur's highlights as the skin's colour, say; on
// their own those patches would each claim the skin's colour, but among
// the fur round them they are outvoted.

/** How strongly a picture holds a colour does not belong round a triangle,
 *  from the share of the surface round it shown in colours that say so:
 *  none below 40 per cent, whole above 60 — a majority, not a mean. A mean
 *  makes all of fur lit here and there read as partly skin, and so tells
 *  the fur's colour from the skin's less than the single spots it began
 *  with. */
export function outvoted(share: number): number {
  return Math.min(1, Math.max(0, (share - 0.4) / 0.2))
}

/** The labels of the surface round each triangle, by share of its area:
 *  cells of a grid `cell` across, each taking the labelled area in itself
 *  and the 26 about it. A triangle unlabelled (0) adds nothing — a picture
 *  that does not show it says nothing of it. */
export class LabelNeighbourhood {
  private readonly cellOf: Int32Array
  private readonly shares: (Float32Array | null)[]

  constructor(positions: Float32Array, indices: Uint32Array, labels: Int32Array, cell: number) {
    const n = Math.floor(indices.length / 3)
    let most = 0
    for (let t = 0; t < n; t++) most = Math.max(most, labels[t])
    const keys = new Map<string, number>()
    const where: [number, number, number][] = []
    const sums: Float64Array[] = []
    this.cellOf = new Int32Array(n)
    for (let t = 0; t < n; t++) {
      const a = indices[t * 3] * 3, b = indices[t * 3 + 1] * 3, c = indices[t * 3 + 2] * 3
      const x = Math.floor((positions[a] + positions[b] + positions[c]) / 3 / cell)
      const y = Math.floor((positions[a + 1] + positions[b + 1] + positions[c + 1]) / 3 / cell)
      const z = Math.floor((positions[a + 2] + positions[b + 2] + positions[c + 2]) / 3 / cell)
      const key = `${x},${y},${z}`
      let id = keys.get(key)
      if (id === undefined) {
        id = where.push([x, y, z]) - 1
        keys.set(key, id)
        sums.push(new Float64Array(most + 1))
      }
      this.cellOf[t] = id
      if (labels[t] <= 0) continue
      const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
      const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
      sums[id][labels[t]] += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
    }
    this.shares = where.map(([x, y, z]) => {
      const out = new Float32Array(most + 1)
      let all = 0
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++) {
            const id = keys.get(`${x + dx},${y + dy},${z + dz}`)
            if (id === undefined) continue
            const s = sums[id]
            for (let l = 1; l <= most; l++) {
              out[l] += s[l]
              all += s[l]
            }
          }
      if (!(all > 0)) return null
      for (let l = 1; l <= most; l++) out[l] /= all
      return out
    })
  }

  /** The share of each label round triangle `t`, by label (index 0
   *  unused); null where nothing round it is labelled. */
  share(t: number): Float32Array | null {
    return this.shares[this.cellOf[t]]
  }
}
