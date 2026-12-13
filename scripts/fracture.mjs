import { properties, tracePaths } from './shell.mjs'
// Voronoi subdivision in a smoothly deformed coordinate system. Each shared edge
// is intersected once, so both halves meet even after non-linear warping.
import { Vector3 as V } from 'three'
const { sin, cos, sqrt, max, min } = Math
function warp([x, y, z]) {
  return [
    x + 0.042 * sin(y * 12 + z * 7) + 0.014 * cos(35 * y + 15 * z) + 0.004 * sin(125 * z + y * 81),
    y + 0.035 * sin(z * 13 + x * 5) + 0.012 * cos(29 * x - 22 * z) + 0.0035 * cos(99 * x + 135 * z),
    z + 0.04 * cos(10 * x + y * 7) + 0.012 * sin(29 * y + 12 * x) + 0.005 * sin(113 * x - 55 * y),
  ]
}
const dist = ([x, y, z], a) => (x - a[0]) ** 2 + (y - a[1]) ** 2 + (z - a[2]) ** 2
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t)
const vec = (p) => new V().fromArray(p)
function sites(points) {
  // Sparse landmarks on the face preserve the expression. Densest at the rear.
  const S = [
    [-0.69, 0.76, 0.12],
    [-0.81, 0.383, 0.032],
    [-0.787, 0.034, -0.369],
    [-0.904, -0.194, 0.072],
    [-0.794, 0.32, 0.391],
    [-0.268, 0.016, 0.96],
    [-0.621, -0.552, 0.505],
    [0.049, -0.951, 0.88],
    [0.544, 0.137, 0.795],
    [-0.008, 0.87, 0.766],
    [-0.58, 0.937, 0.46],
    [0.49, -0.533, 0.55],
    [-0.43, -1.047, 0.15],
    [-0.05, -1.101, 0.347],
  ]
  let r = 93042
  const rand = () => (r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 4294967296
  for (let k = 0; k < 30000 && S.length < 144; k++) {
    const p = points[Math.floor(rand() * points.length)]
    const [x, y, z] = p
    if ((z > 0.24 && y > -0.95 && y < 1.02) || (x < -0.45 && z > -0.54 && y > -0.43 && y < 0.96))
      continue
    const d = min(...S.map((a) => dist(p, a)))
    if (d > (k < 900 ? 0.364 : k < 5000 ? 0.256 : 0.176) ** 2) S.push(p.slice(0, 3))
  }
  // Small splinters where a high-curvature shell changes direction.
  for (const side of [-1, 1]) {
    for (let j = 0; j < 16; j++) {
      const a = [side * (0.91 + 0.17 * rand()), 0.35 + 0.41 * rand(), 0.03 + 0.42 * rand()]
      let v,
        best = Infinity
      for (let k = 0; k < points.length; k += 17) {
        const d = dist(points[k], a)
        if (d < best) {
          best = d
          v = points[k]
        }
      }
      const q = warp(v)
      if (min(...S.map((s) => dist(s, q))) > 0.012) S.push(q)
    }
  }
  return S
}
export function cut(points, indices, { earStart, earEnd, lashEnd }, simplify) {
  const S = sites(points),
    Q = points.map(warp),
    ids = Q.map((q) => {
      let best = Infinity,
        id = -1
      for (let j = 0; j < S.length; j++) {
        const d = dist(q, S[j])
        if (d < best) {
          best = d
          id = j
        }
      }
      return id
    })

  for (let i = 0; i < points.length; i++) {
    // Keep the small auricle undercut on the ear, away from the peeled shell.
    if (i >= earStart && i < earEnd && points[i][0] < 0) ids[i] = 3
  }

  // Retain only sites that actually own some of this sculpted surface.
  const used = new Set(ids),
    map = new Map()
  for (const [j, s] of [...S].entries())
    if (used.has(j)) {
      map.set(j, map.size)
      S[map.size - 1] = s
    }
  S.length = map.size
  for (let j = 0; j < ids.length; j++) ids[j] = map.get(ids[j])
  if (simplify) indices = simplify(points, indices, ids, Q, S)
  const links = S.map(() => new Map()),
    segments = []
  const pieces = S.map(() => ({ center: [0, 0, 0], area: 0 }))
  const vertices = [],
    faces = [],
    interior = [],
    walls = [],
    traces = [],
    joins = new Map(),
    remap = new Map()
  function put(p, id, type = p[9], color = p.slice(6, 9), t = 0) {
    const idx = vertices.length / 12
    vertices.push(...p.slice(0, 6), ...color, type, t, id)
    return idx
  }
  function surface(i, id, inner = false) {
    const key = (i * 256 + id) * 2 + Number(inner)
    let k = remap.get(key)
    if (k == null) {
      let p = points[i]
      if (inner) {
        const thick =
          p[10] > 0.05 ? 0.023 : Math.abs(p[0]) < 0.615 && p[2] > 0.68 && p[1] > -0.8 ? 0.013 : 0.034
        const dir = p[10] > 0.05 ? vec(p).normalize().toArray() : p.slice(3, 6)
        p = p.map((v, j) => (j < 3 ? v - dir[j] * thick : j < 6 ? -v : v))
        k = put(p, id, 3, [0.47, 0.39, 0.29])
      } else k = put(p, id, 0, p.slice(6, 9), p[10])
      remap.set(key, k)
    }
    return k
  }
  function triangle(i, j, k, id) {
    const A = vec(points[i]),
      B = vec(points[j]),
      C = vec(points[k])
    const area = B.clone().sub(A).cross(C.clone().sub(A)).length() / 2
    const piece = pieces[id]
    piece.area += area
    const center = A.add(B)
      .add(C)
      .multiplyScalar(area / 3)
      .toArray()
    for (let l = 0; l < 3; l++) piece.center[l] += center[l]
    faces.push(surface(i, id), surface(j, id), surface(k, id))
    if (!(i >= earEnd && i < lashEnd))
      interior.push(surface(i, id, true), surface(k, id, true), surface(j, id, true))
  }
  function midpoint(a, b) {
    const key = min(a, b) * 1000000 + max(a, b)
    if (joins.has(key)) return joins.get(key)
    const s = S[ids[a]],
      t = S[ids[b]]
    const da = dist(Q[a], t) - dist(Q[a], s),
      db = dist(Q[b], s) - dist(Q[b], t)
    const v = points.push(mix(points[a], points[b], max(0.03, min(0.97, da / (da + db) || 0.5)))) - 1
    joins.set(key, v)
    return v
  }
  const offsets = new Map()
  function wall(i, j, id, trace, other) {
    const a = points[i],
      b = points[j],
      dir = vec(b).sub(vec(a)).normalize()
    const n = vec(a.slice(3))
      .add(vec(b.slice(3)))
      .normalize()
    const perp = dir.clone().cross(n).normalize()
    // Share the two existing edge loops, so the side wall always follows
    // the exact cut. The small rounded bevel is shaded in the rim pass.
    const p = surface(i, id),
      q = surface(j, id)
    const r = surface(i, id, true),
      s = surface(j, id, true)
    walls.push(p, r, q, q, r, s)
    if (!trace) return
    const length = vec(a).distanceTo(vec(b))
    if (length > 1e-8)
      for (const [u, v] of [
        [id, other],
        [other, id],
      ]) {
        if (!links[u].has(v)) links[u].set(v, { length: 0, mid: new V() })
        const link = links[u].get(v)
        link.length += length
        link.mid.addScaledVector(vec(a).add(vec(b)), 0.5 * length)
      }
    for (const k of [i, j]) {
      if (!offsets.has(k)) offsets.set(k, { dir: new V(), edges: [] })
      const group = offsets.get(k)
      if (group.dir.dot(perp) < 0) group.dir.sub(perp)
      else group.dir.add(perp)
    }
    const traceVertex = (a, sign) => {
      return put(a, id, sign > 0 ? 4 : 5, perp.clone().multiplyScalar(sign).toArray(), 9)
    }
    const f = traceVertex(a, 1),
      g = traceVertex(a, -1),
      h = traceVertex(b, 1),
      k = traceVertex(b, -1)
    offsets.get(i).edges.push([f, g, perp])
    offsets.get(j).edges.push([h, k, perp])
    segments.push([i, j, f, g, h, k, id, other])
    traces.push(f, g, h, h, g, k)
  }
  for (let t = 0; t < indices.length; t += 3) {
    let i = indices[t],
      j = indices[t + 1],
      k = indices[t + 2]
    if (ids[i] === ids[j] && ids[j] === ids[k]) {
      triangle(i, j, k, ids[i])
      continue
    }
    if (ids[i] === ids[j]) [i, j, k] = [k, i, j]
    else if (ids[i] === ids[k]) [i, j, k] = [j, k, i]
    if (ids[j] === ids[k]) {
      const a = midpoint(i, j),
        b = midpoint(i, k)
      triangle(i, a, b, ids[i])
      triangle(a, j, k, ids[j])
      triangle(k, b, a, ids[j])
      wall(a, b, ids[i], true, ids[j])
      wall(b, a, ids[j], false)
    } else {
      const c = points.push(mix(mix(points[i], points[j], 0.5), points[k], 1 / 3)) - 1
      for (let l = 0; l < 3; l++) {
        const a = midpoint(i, j),
          b = midpoint(i, k)
        triangle(i, a, c, ids[i])
        triangle(i, c, b, ids[i])
        wall(a, c, ids[i], true, ids[j])
        wall(c, b, ids[i], false)
        ;[i, j, k] = [j, k, i]
      }
    }
  }
  for (const { dir, edges } of offsets.values()) {
    if (edges.length !== 2) continue
    dir.normalize()
    for (const [u, v, d] of edges) {
      const a = dir.dot(d) < 0 ? -1 : 1
      dir
        .clone()
        .multiplyScalar(a)
        .toArray(vertices, u * 12 + 6)
      dir
        .clone()
        .multiplyScalar(-a)
        .toArray(vertices, v * 12 + 6)
    }
  }
  pieces.forEach((p) => (p.center = p.center.map((x) => x / (p.area || 1))))
  if (!simplify) properties(pieces, S, vertices, faces, links)
  tracePaths(segments, points, vertices, pieces)
  return {
    vertices,
    faces: faces.concat(traces, interior, walls),
    walls: walls.length,
    outer: faces.length,
    seams: traces.length,
    pieces,
  }
}
