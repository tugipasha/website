// Offline only. Simplify each shard independently. Do not move or merge
// boundary vertices. Rendering and collision shapes share the same cuts.
import { MeshoptEncoder as enc } from 'meshoptimizer/encoder'
import { MeshoptSimplifier as sim } from 'meshoptimizer/simplifier'
await Promise.all([enc.ready, sim.ready])
export function optimizeShell(v, index, outer, seams, walls, pieces, compact = false, original) {
  const n = v.length / 12
  const fixed = new Uint8Array(n)
  const rim = index.subarray(index.length - walls)
  for (const id of rim) fixed[id] = 1
  const near = [],
    far = []
  for (let i = outer; i < outer + seams; i += 3) {
    const a = index[i],
      b = index[i + 1],
      c = index[i + 2]
    // Paths off the voice/flash graph carry a sentinel distance of 9.
    const selected = Math.min(v[a * 12 + 10], v[b * 12 + 10], v[c * 12 + 10]) < 8 * 1024
    ;(selected ? near : far).push(a, b, c)
  }
  const reverse = new Uint32Array(n)
  function shell(src, inside) {
    const groups = Array.from({ length: pieces.length }, () => [])
    for (const id of src) groups[v[id * 12 + 11]].push(id)
    const output = new Uint32Array(src.length)
    let count = 0
    for (const [piece, ids] of groups.entries()) {
      if (!ids.length) continue
      const globalIds = Array.from(new Set(ids))
      const points = new Float32Array(globalIds.length * 3)
      const attrs = new Float32Array(globalIds.length * 7)
      const lock = new Uint8Array(globalIds.length)
      for (const [i, id] of globalIds.entries()) {
        reverse[id] = i
        lock[i] = fixed[id]
        for (let j = 0; j < 3; j++) {
          points[i * 3 + j] = original[id * 12 + j]
          attrs[i * 7 + j] = v[id * 12 + 3 + j] / 1e4
          attrs[i * 7 + j + 3] = v[id * 12 + 6 + j] / 1024
        }
        attrs[i * 7 + 6] = v[id * 12 + 10] / 1024
      }
      const local = Uint32Array.from(ids, (id) => reverse[id])
      const amount = compact ? (inside ? 0.24 : 1) : inside ? 0.12 : 0.275
      const target = 3 * Math.max(6, Math.floor((ids.length / 3) * amount))
      const weights = inside
        ? [0.018, 0.018, 0.018, 0, 0, 0, 0]
        : [0.045, 0.045, 0.045, 0.017, 0.017, 0.017, 0.046]
      let [reduced] =
        target < local.length
          ? sim.simplifyWithAttributes(
              local,
              points,
              3,
              attrs,
              7,
              weights,
              lock,
              target,
              inside ? 0.009 : 0.003,
              ['LockBorder', 'ErrorAbsolute'],
            )
          : [local]
      // Quantisation can turn a tiny hair curl into coincident points.
      // If the simplifier dropped a physical rim endpoint, keep this patch.
      if (reduced !== local) {
        const used = new Set(reduced)
        const xyz = (i) =>
          v[globalIds[i] * 12] + ',' + v[globalIds[i] * 12 + 1] + ',' + v[globalIds[i] * 12 + 2]
        let coords
        for (let i = 0; i < lock.length; i++) {
          if (!lock[i] || used.has(i)) continue
          coords ??= new Set(Array.from(used, xyz))
          if (!coords.has(xyz(i))) {
            reduced = local
            break
          }
        }
      }
      if (!inside) pieces[piece].samples = new Set(reduced).size
      for (const id of reduced) output[count++] = globalIds[id]
    }
    return output.subarray(0, count)
  }
  if (!pieces.length) return { vertices: v, indices: index, outer, local: 0 }
  const front = shell(index.subarray(0, outer), false)
  const back = shell(index.subarray(outer + seams, index.length - walls), true)
  const parts = [front, back, rim, new Uint32Array(near), new Uint32Array(far)]
  // Keep groups contiguous but optimize post-transform vertex reuse inside each.
  const out = new Uint32Array(front.length + back.length + seams + walls)
  let offset = 0
  for (const part of parts) {
    if (!part.length) continue
    const [remap, size] = enc.reorderMesh(part, true, false)
    const inverse = new Uint32Array(size)
    for (let i = 0; i < remap.length; i++) if (remap[i] < size) inverse[remap[i]] = i
    for (const id of part) out[offset++] = inverse[id]
  }
  const [remap, total] = sim.compactMesh(out)
  const vertices = new Int16Array(total * 12)
  for (let old = 0; old < remap.length; old++) {
    const to = remap[old]
    if (to < total) vertices.set(v.subarray(old * 12, old * 12 + 12), to * 12)
  }
  console.log(
    'Surface / inside / walls / local seam / other seam',
    parts.map((p) => p.length / 3),
  )
  return { vertices, indices: out, outer: front.length, local: near.length }
}

// Reduce the source surface *before* cutting for devices without accelerated
// WebGL. Pin a seed inside each cell, including thin slivers near the ear.
export function compactSurface(points, indices, ids, warped, sites) {
  const coords = new Float32Array(points.length * 3),
    attrs = new Float32Array(points.length * 7)
  const best = new Float64Array(sites.length).fill(Infinity)
  const seeds = new Int32Array(sites.length).fill(-1)
  const lock = new Uint8Array(points.length)
  for (let i = 0; i < points.length; i++) {
    const site = ids[i]
    const p = points[i]
    const facial = p[2] > 0.6 && p[1] > -1.12 && p[10] < 0.5
    const detail = facial ? 2.8 : p[10] > 0.6 ? 0.88 : 1
    let d = 0
    for (let k = 0; k < 3; k++) {
      coords[i * 3 + k] = p[k]
      attrs[i * 7 + k] = p[k + 3] * detail
      attrs[i * 7 + 3 + k] = p[k + 6] * detail
      d += (warped[i][k] - sites[site][k]) ** 2
    }
    attrs[i * 7 + 6] = p[10]
    if (d < best[site]) {
      best[site] = d
      seeds[site] = i
    }
  }
  for (const i of seeds) lock[i] = 1
  const [mesh] = sim.simplifyWithAttributes(
    Uint32Array.from(indices),
    coords,
    3,
    attrs,
    7,
    [0.042, 0.042, 0.042, 0.056, 0.056, 0.056, 0.05],
    lock,
    3 * 21300,
    0.035,
    ['ErrorAbsolute'],
  )
  console.log('Reduced surface before cutting', mesh.length / 3)
  return mesh
}
