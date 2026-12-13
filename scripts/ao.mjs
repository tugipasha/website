// Integrate visibility over a Fibonacci sphere of orthographic depth buffers.
export function shade(p, n, ids, count = 76) {
  const size = 768,
    m = p.length / 3
  const u = new Float32Array(m),
    v = u.slice(),
    w = u.slice(),
    ao = u.slice(),
    total = u.slice()
  const z = new Float32Array(size * size)
  for (let k = 0; k < count; k++) {
    const t = 2.399963 * k,
      a = ((k + 0.5) * 2) / count - 1,
      b = Math.sqrt(1 - a * a),
      s = Math.sin(t),
      c = Math.cos(t)
    z.fill(-1000)
    for (let i = 0; i < m; i++) {
      const x = p[3 * i],
        y = p[3 * i + 1],
        d = p[3 * i + 2]
      u[i] = (x * c - d * s) * 143 + 384
      v[i] = (-a * (x * s + d * c) + b * y) * 143 + 384
      w[i] = b * (x * s + d * c) + a * y
    }
    for (let j = 0; j < ids.length; j += 3) {
      const A = ids[j],
        B = ids[j + 1],
        C = ids[j + 2]
      const x = u[A],
        y = v[A],
        ex = u[B] - x,
        ey = v[B] - y,
        fx = u[C] - x,
        fy = v[C] - y
      const det = ex * fy - ey * fx
      if (det < 0.001) continue
      const r = Math.min(size - 1, Math.max(x, u[B], u[C])),
        d = Math.min(size - 1, Math.max(y, v[B], v[C]))
      const l = Math.max(0, Math.ceil(Math.min(x, u[B], u[C])))
      for (let yy = Math.max(0, Math.ceil(Math.min(y, v[B], v[C]))); yy <= d; yy++)
        for (let xx = l; xx <= r; xx++) {
          const h = (xx - x) * fy - (yy - y) * fx,
            f = ex * (yy - y) - ey * (xx - x)
          if (h >= 0 && f >= 0 && h + f <= det) {
            const idx = yy * size + xx
            z[idx] = Math.max(z[idx], w[A] + (h * (w[B] - w[A]) + f * (w[C] - w[A])) / det)
          }
        }
    }
    for (let i = 0; i < m; i++) {
      const cos = b * (n[i * 3] * s + n[i * 3 + 2] * c) + a * n[i * 3 + 1]
      if (cos > 0) {
        total[i] += cos
        const depth = z[Math.round(u[i]) + Math.round(v[i]) * size] - w[i]
        if (depth > 0.004 / Math.max(cos, 0.25)) ao[i] += cos / (1 + depth * 1.3)
      }
    }
  }
  for (let i = 0; i < m; i++) ao[i] = 1 - ao[i] / (total[i] || 1)
  for (let iter = 0; iter < 2; iter++) {
    total.fill(0)
    u.fill(0)
    for (let j = 0; j < ids.length; j += 3) {
      const A = ids[j],
        B = ids[j + 1],
        C = ids[j + 2]
      const avg = (ao[A] + ao[B] + ao[C]) / 3
      u[A] += avg
      u[B] += avg
      u[C] += avg
      total[A]++
      total[B]++
      total[C]++
    }
    for (let i = 0; i < m; i++) ao[i] = 0.28 * ao[i] + 0.72 * (u[i] / total[i] || ao[i])
  }
  return ao
}
