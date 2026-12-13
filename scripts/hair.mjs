// Carve a continuous rolled relief out of the skull itself. Adaptive edge
// bisection keeps the same vertex on either side of every refined boundary.
import { BufferGeometry, Float32BufferAttribute } from 'three'
const { sin, cos, hypot, atan2, exp, abs, min, max } = Math
const G = (x, w) => exp(-(x * x) / (w * w))
const smooth = (a, b, x) => {
  const t = min(1, max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
function relief([x, y, z]) {
  const a = atan2(-x, y * 0.755)
  const h = Math.sqrt(a * a + 0.002)
  const radial = hypot(x, y * 0.755)
  const b = atan2(radial, z + 0.07)
  const curl = 0.052 * sin(10 * a + 1.2) + 0.058 * sin(5 * a + 0.57) + 0.016 * sin(16 * a + 0.11)
  const start =
    0.62 + 0.391 * smooth(0.15, 1.37, h) + 0.749 * smooth(1.32, 1.795, h) + 0.41 * smooth(1.58, 2.59, h)
  const l = b - start + curl
  const edge = smooth(-0.06, 0.16, l) * smooth(-1.13, -0.79, y) * smooth(-0.75, -0.15, y - 0.9 * z)
  const nape = smooth(-0.1, -0.65, y)
  const wave = 0.064 * sin(10 * a + 4 * b) + 0.025 * cos(14 * a - 4 * b) + 0.056 * sin(5 * a + 7 * b)
  const X = 0.77 * x + 0.635 * (0.836 * z - 0.548 * y)
  const Y = 0.836 * y + 0.548 * z + 0.084 * X
  const U = X - 0.084 * Y - 0.44
  const az = atan2(Y, -U)
  const arc = hypot(U, Y * 0.98) - 0.88 + 0.048 * sin(15 * az + 0.5) + 0.041 * sin(8 * az - 0.6)
  const blend = smooth(-0.87, -0.03, a) * smooth(1.91, 1.37, a) * smooth(2.01, 1.39, b)
  const band =
    (b - 0.72 + ((0.72 - start) * 0.59 + curl * 0.7 + wave * 0.44) * smooth(2.74, 1.22, b)) *
      (1 - blend) +
    (arc + 0.136) * 1.28 * blend
  const turn = atan2(y + 0.56, z + 0.47)
  const radius = hypot(y + 0.56, z + 0.47)
  const lock = smooth(0.69, 0.26, radius) * smooth(0.23, 0.47, abs(x))
  const phase = band * 31 + 0.51 * sin(10 * band + 2 * a) + 0.24 * sin(4 * a - 7 * band)
  const spiral = radius * 33 - turn - 0.88 * cos(turn)
  const ridge = (t) =>
    -0.049 * cos(t) - 0.008 * cos(2 * t) + 0.005 * cos(t * 3 + 0.6) + 0.002 * sin(t * 5 + 1.2)
  const roll = lock * ridge(spiral) + (1 - lock) * ridge(phase)
  const lift =
    (0.141 +
      0.26 * nape +
      0.026 * cos(5 * a + z * 6) +
      0.014 * sin(11 * a - z * 4) +
      roll +
      0.036 * G(l - 0.112, 0.105)) *
    edge
  const length = hypot(x, y * 0.68, z + 0.05) || 1
  return [
    x + (lift * x) / length,
    y + (lift * 0.68 * y) / length,
    z + (lift * (z + 0.05)) / length + 0.02 * edge * G(l - 0.15, 0.314) * smooth(-0.1, 0.54, y),
    edge,
    roll,
  ]
}
export function hair(h) {
  const { position, color } = h.attributes
  const p = [],
    c = [],
    indices = [],
    mid = new Map()
  const end = h.userData.earStart ?? position.count
  for (let i = 0; i < position.count; i++) {
    p.push(Array.from(position.array.slice(i * 3, i * 3 + 3)))
    c.push(Array.from(color.array.slice(i * 3, i * 3 + 3)))
  }
  const length = (a, b) => Math.hypot(p[a][0] - p[b][0], p[a][1] - p[b][1], p[a][2] - p[b][2])
  const mean = (a, b) => a.map((x, i) => (x + b[i]) * 0.5)
  function tri(i, j, k, depth = 0) {
    const d = [length(i, j), length(j, k), length(k, i)]
    const l = max(...d)
    if (l < 0.0125 || depth > 11) {
      indices.push(i, j, k)
      return
    }
    if (l === d[1]) [i, j, k] = [j, k, i]
    else if (l === d[2]) [i, j, k] = [k, i, j]
    const center = mean(p[i], p[j])
    const [x, y, z] = center
    if (y < -1.12 || z > 0.865 || (z > 0.59 && y < 0.24) || (y < -0.38 && z > 0.09)) {
      indices.push(i, j, k)
      return
    }
    const key = min(i, j) * 1e6 + max(i, j)
    let m = mid.get(key)
    if (m === undefined) {
      m = p.length
      p.push(center)
      c.push(mean(c[i], c[j]))
      mid.set(key, m)
    }
    tri(i, m, k, depth + 1)
    tri(m, j, k, depth + 1)
  }
  const idx = h.index.array
  for (let t = 0; t < idx.length; t += 3) {
    const i = idx[t],
      j = idx[t + 1],
      k = idx[t + 2]
    if (i >= end || Math.max(p[i][1], p[j][1], p[k][1]) < -1.15) indices.push(i, j, k)
    else tri(i, j, k)
  }
  const weights = []
  for (let i = 0; i < p.length; i++) {
    if (i >= end && i < position.count) {
      weights.push(0)
      continue
    }
    const [x, y, z, w, r] = relief(p[i])
    p[i] = [x, y, z]
    weights.push(w)
    c[i] = c[i].map((v) => v * (1 + w * (r * 1.6 - 0.093)))
  }
  // Ease the high-curvature ridges where multiple waves meet at the crown.
  const amount = p.map(
    ([x, y, z], i) => weights[i] * smooth(0.46, 0.91, y) * smooth(-0.59, -0.14, x) * 0.68,
  )
  const edges = []
  for (let i = 0; i < indices.length; i += 3)
    for (let j = 0; j < 3; j++) {
      const a = indices[i + j],
        b = indices[i + ((j + 1) % 3)]
      if (amount[a]) edges.push([a, b])
    }
  const accum = new Float64Array(p.length * 4)
  for (let k = 0; k < 23; k++) {
    accum.fill(0)
    for (const [a, b] of edges) {
      for (let j = 0; j < 3; j++) accum[4 * a + j] += p[b][j]
      accum[4 * a + 3]++
    }
    for (let i = 0; i < p.length; i++)
      if (accum[4 * i + 3])
        for (let j = 0; j < 3; j++)
          p[i][j] += amount[i] * (accum[4 * i + j] / accum[4 * i + 3] - p[i][j])
  }
  const geo = new BufferGeometry()
  geo.userData = h.userData
  geo.userData.lashEnd = position.count
  geo.setAttribute('position', new Float32BufferAttribute(p.flat(), 3))
  geo.setAttribute('color', new Float32BufferAttribute(c.flat(), 3))
  geo.setAttribute('weight', new Float32BufferAttribute(weights, 1))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}
