// SPDX-License-Identifier: AGPL-3.0-only
// The Rig workspace's part of a project file, under the key `rig`: the
// skeleton and its pose, and the area that stays still in a file of its own
// (src/paint/paintFile.ts). The surface is hung on it again when the
// workspace is next opened. Absent with no joints placed and nothing fixed.

import type { ProjectSection } from '../../../src/app/projectSections'
import { array, fields, invalid, object } from '../../../src/core/project/validation'
import { MessageError } from '../../../src/i18n'
import { decodePaint, encodePaint } from '../../../src/paint/paintFile'
import type { PaintSnapshot } from '../../../src/paint/trianglePaint'
import { inOrder, MAX_JOINTS, quatUnit, type Joint, type Quat } from '../core/skeleton'
import { SOFT, useRig } from '../state/rigStore'
import { msg } from '../words'
import { restoreFixed } from './rigHistory'

const FIXED_MEMBER = 'rig-fixed.bin'

export interface RigPart {
  joints: Joint[]
  pose: Record<string, Quat>
  /** The painted area's member and the mesh it was painted on, how softly it
   *  ends, and what each of its labels goes with — a joint, or 0 to stay
   *  still, which all do without it. Absent: nothing stays still. */
  fixed?: { member: string; mesh: string; soft: number; owners?: number[] }
}

/** Areas already turned into bytes, so that the same one saves the same. */
const encoded = new WeakMap<PaintSnapshot, Uint8Array>()
/** Areas read from a file, kept from their check until they are put in place. */
const decoded = new WeakMap<object, PaintSnapshot>()

const numbers = (raw: unknown, count: number, where: string): number[] => {
  const list = array(raw, where)
  if (list.length !== count || !list.every((x) => typeof x === 'number' && Number.isFinite(x))) invalid(where)
  return list as number[]
}

function validate(raw: unknown): RigPart {
  const x = object(raw, 'rig')
  const joints = array(x.joints, 'rig.joints')
  if (joints.length > MAX_JOINTS) invalid('rig.joints')
  // Each hangs from one already read, so there is one first and no ring.
  const ids = new Set<number>()
  let firsts = 0
  const read = joints.map((j): Joint => {
    const { id, parent, at, stiff } = object(j, 'rig.joints')
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 1 || ids.has(id)) invalid('rig.joints')
    if (parent === null) firsts++
    else if (typeof parent !== 'number' || !ids.has(parent)) invalid('rig.joints')
    if (typeof stiff !== 'number' || !(stiff >= 0 && stiff <= 1)) invalid('rig.joints')
    ids.add(id as number)
    return { id: id as number, parent: parent as number | null, at: numbers(at, 3, 'rig.joints') as Joint['at'], stiff: stiff as number }
  })
  if (read.length > 0 && firsts !== 1) invalid('rig.joints')
  const pose: Record<string, Quat> = {}
  for (const [id, q] of Object.entries(object(x.pose, 'rig.pose'))) if (ids.has(Number(id))) pose[id] = quatUnit(numbers(q, 4, 'rig.pose') as unknown as Quat)
  if (x.fixed === undefined) return { joints: read, pose }
  const fixed = object(x.fixed, 'rig.fixed')
  fields(fixed, 'member mesh', 'string', 'rig.fixed') // i18n-ok: the file's own field names
  if (typeof fixed.soft !== 'number' || !(fixed.soft >= 0 && fixed.soft <= 1)) invalid('rig.fixed')
  if (fixed.owners !== undefined) {
    const owners = array(fixed.owners, 'rig.fixed')
    if (owners.length > 255 || !owners.every((o) => o === 0 || ids.has(o as number))) invalid('rig.fixed')
  }
  return { joints: read, pose, fixed: fixed as unknown as RigPart['fixed'] }
}

const put = ({ joints, pose, fixed }: RigPart, area: PaintSnapshot | null) => {
  restoreFixed(area)
  useRig.setState({ joints, pose, owners: fixed?.owners ?? [0], paintFor: 'still', limbs: null, soft: fixed?.soft ?? SOFT, nextId: Math.max(0, ...joints.map((j) => j.id)) + 1, selected: joints.at(-1)?.id ?? null, mode: 'build', clashes: null, notice: null })
}

export const rigSection: ProjectSection<RigPart> = {
  key: 'rig',
  collect({ scanSaved, addMember }) {
    const { joints, pose, fixed, owners, soft } = useRig.getState()
    if (!scanSaved || (joints.length === 0 && !fixed)) return undefined
    const part: RigPart = { joints: inOrder(joints), pose }
    if (fixed) {
      let bytes = encoded.get(fixed)
      if (!bytes) encoded.set(fixed, (bytes = encodePaint(fixed)))
      addMember(FIXED_MEMBER, bytes)
      part.fixed = { member: FIXED_MEMBER, mesh: fixed.key, soft, owners: [...owners] }
    }
    return part
  },
  members: (part) => (part.fixed ? [part.fixed.member] : []),
  prepare(value, { members }) {
    const part = value === undefined ? { joints: [], pose: {} } : validate(value)
    if (part.fixed) {
      const bytes = members.get(part.fixed.member)
      if (!bytes) throw new MessageError(msg('project.missing', { member: part.fixed.member }))
      decoded.set(value as object, decodePaint(bytes, part.fixed.mesh, 'rig.fixed'))
    }
    return () => put(part, decoded.get(value as object) ?? null)
  },
  // Again once the scan is in place: its loading put the last skeleton away.
  async restore(value) {
    put(validate(value), decoded.get(value) ?? null)
  },
  hasContent: (part) => part.joints.length > 0 || part.fixed !== undefined,
  holdsWork: () => useRig.getState().joints.length > 0 || useRig.getState().fixed !== null,
  holds: () => ({ joints: useRig.getState().joints.length }),
  scaleHolds: () => {
    const n = useRig.getState().joints.length
    return n > 0 ? [msg('rig.joints.count', { n })] : []
  },
  watch: (changed) =>
    useRig.subscribe((s, was) => {
      if (s.joints !== was.joints || s.pose !== was.pose || s.fixed !== was.fixed || s.soft !== was.soft) changed()
    }),
}
