import { Vector3 as V } from 'three'
// Extremal samples of each cut surface, clipped to a slightly inset convex
// Voronoi cell. The separator planes leave an air gap even on concave curls.
const dirs = Array.from({ length: 32 }, (_, i) => {
  const z = (i + 0.5) / 16 - 1,
    r = Math.sqrt(1 - z * z)
  return new V(r * Math.cos(2.4 * i), r * Math.sin(2.4 * i), z)
})
export function properties(pieces, sites, vertices, faces, links) {
  const exposed = pieces.map(() => new Set())
  for (const k of faces) exposed[vertices[k * 12 + 11]].add(k)
  pieces.forEach((part, id) => {
    if (!part.area) throw Error('empty site ' + id)
    const origin = new V(...sites[id]),
      centroid = new V(...part.center)
    const points = [...exposed[id]].map((k) => new V().fromArray(vertices, k * 12))
    const planes = sites
      .map((s, j) => {
        if (j === id) return null
        const normal = new V(...s).sub(origin)
        const half = normal.length() / 2
        return { normal: normal.normalize(), offset: half - Math.min(0.006, half * 0.06) }
      })
      .filter(Boolean)
    const inner = []
    for (const v of dirs) {
      let best = -Infinity,
        pt
      for (const sample of points)
        if (sample.dot(v) > best) {
          best = sample.dot(v)
          pt = sample
        }
      const vector = pt.clone().sub(origin)
      let f = 1
      for (const { normal, offset } of planes) {
        const d = vector.dot(normal)
        if (d > offset) f = Math.min(f, offset / d)
      }
      inner.push(...origin.clone().addScaledVector(vector, f).sub(centroid).toArray())
    }
    part.hull = inner.map((x) => +x.toFixed(6))
    part.samples = points.length
    part.mass = +Math.max(0.0012, part.area * 0.4).toFixed(7)
    part.bonds = [...links[id]].map(([i, b]) => [
      i,
      +b.length.toFixed(6),
      ...b.mid
        .multiplyScalar(1 / b.length)
        .toArray()
        .map((x) => +x.toFixed(6)),
    ])
    if (!part.bonds.length) throw Error('isolated ' + id)
  })
}
// Restrict whisper growth to a pair of connected paths on the actual cut graph.
export function tracePaths(segments, points, vertices, pieces) {
  const graph = new Map()
  for (const [a, b] of segments) {
    const d = new V().fromArray(points[a]).distanceTo(new V().fromArray(points[b]))
    for (const [from, to] of [
      [a, b],
      [b, a],
    ]) {
      if (!graph.has(from)) graph.set(from, [])
      graph.get(from).push([to, d])
    }
  }
  const near = (x, y, z, valid = () => true) => {
    let best = Infinity,
      k
    for (const i of graph.keys()) {
      const d = new V(x, y, z).distanceToSquared(new V().fromArray(points[i]))
      if (d < best && valid(i)) {
        best = d
        k = i
      }
    }
    return k
  }
  // The rim of the eye socket is clear ivory. Start outside the cobalt petal.
  const start = near(-0.5592, 0.062, 0.6235)
  const distance = new Map([[start, 0]]),
    prev = new Map(),
    queue = [start]
  while (queue.length) {
    queue.sort((a, b) => distance.get(b) - distance.get(a))
    const a = queue.pop()
    for (const [b, d] of graph.get(a)) {
      const v = distance.get(a) + d
      if (v < (distance.get(b) ?? Infinity)) {
        distance.set(b, v)
        prev.set(b, a)
        queue.push(b)
      }
    }
  }
  const path = new Map()
  for (const [x, y, z] of [
    [-0.33, -0.46, 0.87],
    [-0.82, -0.18, 0.28],
    [-0.52, -0.71, 0.66],
  ]) {
    let i = near(x, y, z, (k) => distance.has(k))
    while (i !== undefined && !path.has(i)) {
      path.set(i, distance.get(i))
      i = prev.get(i)
    }
  }
  const scale = 1.6 / Math.max(...path.values())
  let n = 0
  for (const [a, b, f, g, h, k, i, j] of segments) {
    const ok = path.has(a) && path.has(b)
    for (const [i, j] of [
      [f, a],
      [g, a],
      [h, b],
      [k, b],
    ])
      vertices[12 * i + 10] = ok ? path.get(j) * scale : 9
    if (ok) {
      const d = scale * Math.min(path.get(a), path.get(b))
      const length = new V().fromArray(points[a]).distanceTo(new V().fromArray(points[b]))
      if (length > 1e-8) (pieces[i].trace ??= []).push([j, d, length])
      n++
    }
  }
  console.log(
    'whisper origin',
    points[start].slice(0, 3),
    'segments',
    n,
    'length',
    Math.max(...path.values()),
  )
}
