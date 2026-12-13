import { BufferGeometry, Float32BufferAttribute } from 'three'

const { sin, cos, PI, abs, exp, max, min } = Math
const bell = (a: number, s: number) => exp(-(a * a) / (s * s))
const clamp = (v: number) => min(1, max(0, v))
function fade(lo: number, hi: number, v: number) {
  const t = clamp((v - lo) / (hi - lo))
  return t * t * (3 - 2 * t)
}

// Cubic loft through the skull, jaw, throat, and base. Measured in the head's
// frame. The bottom rim is level once the head is inclined by 32 degrees.
// front Y,Z   half-width   back Y,Z   side height adjustment   flatness   steps
const rings = [
  [1.245, -0.075, 0.001, 1.245, -0.077, 0, 0, 4],
  [1.222, 0.145, 0.21, 1.222, -0.3, 0, 0.01, 6],
  [1.154, 0.365, 0.409, 1.154, -0.54, 0, 0.03, 6],
  [1.033, 0.575, 0.58, 1.033, -0.747, 0, 0.07, 6],
  [0.863, 0.737, 0.731, 0.863, -0.896, 0, 0.13, 6],
  [0.661, 0.842, 0.815, 0.661, -1.006, 0, 0.19, 6],
  [0.455, 0.88, 0.853, 0.455, -1.069, 0, 0.237, 7],
  [0.296, 0.883, 0.857, 0.296, -1.087, 0, 0.241, 9],
  [0.177, 0.86, 0.85, 0.177, -1.091, 0, 0.227, 14],
  [0.083, 0.851, 0.845, 0.083, -1.083, 0, 0.225, 12],
  [-0.005, 0.858, 0.848, -0.005, -1.066, 0, 0.231, 10],
  [-0.129, 0.87, 0.85, -0.129, -1.026, 0, 0.231, 9],
  [-0.236, 0.873, 0.839, -0.236, -0.958, -0.001, 0.217, 14],
  [-0.322, 0.876, 0.822, -0.322, -0.873, -0.006, 0.182, 12],
  [-0.412, 0.883, 0.799, -0.403, -0.779, -0.016, 0.131, 8],
  [-0.503, 0.89, 0.772, -0.473, -0.705, -0.022, 0.093, 12],
  [-0.574, 0.892, 0.748, -0.535, -0.668, -0.021, 0.068, 11],
  [-0.642, 0.889, 0.725, -0.587, -0.657, -0.021, 0.043, 11],
  [-0.729, 0.878, 0.699, -0.645, -0.661, -0.018, 0.02, 8],
  [-0.833, 0.874, 0.656, -0.713, -0.685, -0.015, -0.009, 6],
  [-0.946, 0.871, 0.602, -0.79, -0.723, -0.012, -0.028, 5],
  [-1.047, 0.844, 0.554, -0.869, -0.773, -0.005, -0.045, 4],
  [-1.112, 0.778, 0.525, -0.937, -0.817, 0.002, -0.046, 4],
  [-1.147, 0.67, 0.514, -0.998, -0.862, 0.018, -0.043, 4],
  [-1.148, 0.504, 0.506, -1.057, -0.909, 0.022, -0.035, 4],
  [-1.139, 0.311, 0.506, -1.118, -0.957, 0.021, -0.022, 4],
  [-1.171, 0.15, 0.51, -1.181, -1.006, 0.019, -0.008, 4],
  [-1.274, 0.022, 0.519, -1.254, -1.064, 0.015, 0, 4],
  [-1.457, -0.098, 0.532, -1.343, -1.133, 0, 0, 4],
  [-1.746, -0.245, 0.54, -1.469, -1.227, 0, 0, 4],
  [-2.001, -0.356, 0.557, -1.588, -1.322, 0, 0, 4],
  [-2.224, -0.421, 0.597, -1.723, -1.437, 0, 0, 4],
  [-2.395, -0.455, 0.648, -1.832, -1.556, 0, 0, 3],
  [-2.52, -0.46, 0.691, -1.855, -1.612, 0, 0, 2],
  [-2.565, -0.462, 0.699, -1.852, -1.633, 0, 0, 2],
  [-2.609, -0.483, 0.699, -1.869, -1.667, 0, 0, 2],
  [-2.622, -0.499, 0.692, -1.889, -1.672, 0, 0, 2],
  [-2.624, -0.515, 0.676, -1.907, -1.662, 0, 0, 2],
  [-2.592, -0.571, 0.612, -1.943, -1.611, 0, 0, 1],
]
function interpolate(i: number, t: number) {
  return rings[i].slice(0, 7).map((v, k) => {
    const a = rings[max(0, i - 1)][k],
      b = rings[i + 1][k],
      c = rings[min(rings.length - 1, i + 2)][k]
    return v + 0.5 * t * (b - a + t * (2 * a - 5 * v + 4 * b - c + t * (3 * (v - b) + c - a)))
  })
}

// Bilateral relief. The parameters represent landmarks on the undecorated
// surface; shaded details travel with the corresponding vertices when cut.
function face(x: number, y: number) {
  let z = 0,
    dy = 0,
    r = 1,
    g = 1,
    b = 1
  const G = (u: number, v: number, w: number, h: number) => bell(x - u, w) * bell(y - v, h)
  const tint = (m: number, R: number, G: number, B: number) => {
    r *= 1 + (R - 1) * m
    g *= 1 + (G - 1) * m
    b *= 1 + (B - 1) * m
  }
  // Zygomatic prominence, masseter, cheek hollow, jaw and chin pad.
  z +=
    0.067 * G(0.47, -0.152, 0.265, 0.212) +
    0.016 * G(0.54, -0.32, 0.218, 0.24) -
    0.026 * G(0.544, -0.496, 0.194, 0.249) +
    0.021 * G(0.637, -0.561, 0.136, 0.18) +
    0.048 * G(0.16, -0.484, 0.269, 0.235) -
    0.011 * G(0, -0.79, 0.264, 0.087) +
    0.051 * G(0, -0.94, 0.276, 0.149) -
    0.022 * G(0.402, -0.697, 0.15, 0.195)
  z -= 0.026 * G(0.72, 0.206, 0.117, 0.238)

  // Orbital rim with a descending tail, globe under the lids and tear trough.
  const u = (x - 0.35) / 0.211
  const brow = 0.311 + 0.025 * u - 0.06 * u * u
  const arch = fade(1.32, 0.4, u) * fade(-1.17, -0.77, u)
  z += 0.053 * bell(y - brow, 0.086) * bell(u, 1.22) + 0.022 * G(0.145, 0.28, 0.118, 0.11)
  z += arch * bell(y - brow, 0.028) * (0.009 + 0.0004 * cos(126 * x - 77 * (y - brow)))
  tint(arch * bell(y - brow, 0.037), 0.86, 0.78, 0.74)
  z -= 0.119 * G(0.338, 0.117, 0.251, 0.154) + 0.019 * G(0.19, 0.042, 0.085, 0.115)
  z += 0.12 * G(0.354, 0.127, 0.161, 0.12) + 0.019 * G(0.39, 0.025, 0.169, 0.062)
  // Engraved brow, curved towards the temporal ridge.
  const strand = bell(y - brow - 0.021, 0.023) * fade(1.17, 0.66, abs(u))
  z += strand * (0.003 + 0.0006 * sin(225 * x - 85 * y))
  tint(strand, 0.81, 0.72, 0.65)
  const ey = 0.068 + 0.014 * u + 0.016 * u * u,
    lid = y - ey
  const extent = fade(1.085, 0.76, abs(u))
  z +=
    extent *
      (0.021 * bell(lid - 0.051, 0.067) + 0.008 * bell(lid + 0.024, 0.046) - 0.011 * bell(lid, 0.013)) -
    0.003 * bell(lid - 0.154 + 0.051 * u * u, 0.032) * fade(0.986, 0.58, abs(u)) -
    0.006 * bell(lid + 0.068, 0.048) * bell(u, 1.07)
  z -= 0.012 * G(0.151, 0.076, 0.031, 0.033) + 0.012 * G(0.575, 0.103, 0.036, 0.026)
  tint(0.24 * G(0.304, 0.125, 0.26, 0.144), 0.62, 0.53, 0.58)
  tint(extent * bell(lid, 0.014), 0.043, 0.029, 0.033)
  tint(fade(1.05, 0.84, abs(u)) * bell(lid, 0.008), 0.02, 0.013, 0.015)

  // Glabella, bridge, sidewalls, bulb, columella and alar wings.
  z +=
    0.071 * G(0, 0.207, 0.139, 0.185) +
    0.168 * G(0, -0.065, 0.133, 0.247) +
    0.066 * G(0, -0.196, 0.109, 0.141) +
    0.112 * G(0, -0.247, 0.148, 0.108) +
    0.043 * G(0.048, -0.251, 0.088, 0.079) +
    0.029 * G(0, -0.282, 0.088, 0.074) +
    0.052 * G(0, -0.344, 0.041, 0.059) +
    0.083 * G(0.144, -0.286, 0.046, 0.054) +
    0.031 * G(0.146, -0.327, 0.048, 0.05) +
    0.007 * G(0.147, -0.196, 0.088, 0.104)
  z -=
    0.015 * G(0.189, -0.302, 0.019, 0.05) +
    0.013 * G(0.154, -0.365, 0.067, 0.022) +
    0.009 * G(0.134, -0.261, 0.038, 0.058)
  const nareY = y + 0.324 + (0.004 * (x - 0.105)) / 0.053
  const nostril = bell(x - 0.09, 0.041) * bell(nareY, 0.023)
  z -= 0.006 * nostril
  dy -= 0.032 * G(0, -0.321, 0.044, 0.064) + 0.025 * G(0.143, -0.301, 0.055, 0.06) - 0.022 * nostril
  tint(0.98 * fade(0.118, 0.3, nostril), 0.18, 0.103, 0.064)
  tint(0.38 * G(0.119, -0.331, 0.12, 0.045), 0.37, 0.25, 0.18)

  // Philtrum, bow and vermilion roll. Parting and lower lip are offset
  // independently so their profiles read even from below.
  z +=
    0.024 * G(0.041, -0.454, 0.056, 0.095) +
    0.023 * G(0, -0.45, 0.127, 0.109) +
    0.014 * G(0.16, -0.535, 0.126, 0.099) -
    0.01 * G(0.294, -0.546, 0.04, 0.093)
  const t = x / 0.291,
    width = fade(1.08, 0.56, t)
  const line = -0.594 - 0.022 * t * t + 0.006 * bell(x - 0.086, 0.061) - 0.001 * bell(x, 0.05)
  const m = y - line
  const w = max(0.21, 1 - 0.65 * t * t)
  const up = m - (0.057 + 0.017 * bell(x - 0.082, 0.051)) * w
  const low = m + 0.078 * w + 0.007 * bell(x, 0.114)
  z +=
    width *
    (0.054 * bell(up, 0.083 * w) +
      0.051 * bell(low, 0.083 * w) +
      0.021 * bell(m, 0.181) -
      0.025 * bell(m, 0.026))
  z +=
    0.008 * G(0, -0.558, 0.064, 0.031) +
    0.014 * G(0, -0.675, 0.177, 0.069) -
    0.024 * G(0.283, -0.606, 0.042, 0.041)
  z += 0.0015 * width * bell(m, 0.088) * cos(x * 227 + sin(95 * x) + 4 * m)
  tint(width * bell(up, 0.069 * w), 0.62, 0.53, 0.64)
  tint(width * bell(low, 0.071 * w), 0.71, 0.63, 0.75)
  tint(fade(1.06, 0.84, t) * bell(m, 0.017), 0.17, 0.126, 0.093)
  return [z, dy, r, g, b]
}

export function createHead(): BufferGeometry {
  const geometry = new BufferGeometry(),
    positions: number[] = [],
    colors: number[] = [],
    indices: number[] = []
  const n = 248
  function strip(start: number, count: number, flip = false) {
    for (let j = 0; j < count; j++) {
      const a = start + j,
        b = start + ((j + 1) % count),
        c = a + count,
        d = b + count
      if (flip) indices.push(a, b, c, b, d, c)
      else indices.push(a, c, b, b, c, d)
    }
  }
  function cap(start: number, count: number, flip = false) {
    for (let j = 1; j < count - 1; j++) {
      if (flip) indices.push(start, start + j + 1, start + j)
      else indices.push(start, start + j, start + j + 1)
    }
  }
  for (let i = 0; i < rings.length - 1; i++)
    for (let k = 0; k < rings[i][7]; k++) {
      const [fy, fz, w, by, bz, lift, flat] = interpolate(i, k / rings[i][7])
      const start = positions.length / 3
      if (start > 0) strip(start - n, n)
      for (let j = 0; j < n; j++) {
        const p = (j * 2) / n - 1
        const angle = PI * (0.365 * p + 0.635 * p * p * p),
          s = sin(angle),
          c = cos(angle)
        let x = w * s,
          y = (fy + by + (fy - by) * c) * 0.5 + lift * s * s,
          z = (fz + bz + (fz - bz) * c) * 0.5 + flat * max(0, c) * s * s
        let r = 1,
          g = 1,
          b = 1
        if (c > 0 && fy > -1.15 && fy < 0.86) {
          const [dz, dy, red, green, blue] = face(abs(x), y),
            weight = fade(0.02, 0.55, c) * fade(-1.15, -1.027, fy)
          y += dy * weight
          z += dz * weight
          r += (red - 1) * weight
          g += (green - 1) * weight
          b += (blue - 1) * weight
        }
        if (i >= 12) {
          const row = i + k / rings[i][7]
          const strength = fade(22, 28, row) * fade(34, 29, row)
          const tendon = 0.031 * bell(abs(angle) - 1.44 + 0.111 * (row - 25), 0.264)
          const bump = strength * (tendon + 0.018 * bell(angle, 0.34))
          x += s * bump
          z += c * bump
          // The neck is broader in its own transverse plane. Scale in the
          // inclined frame to keep the lower moulding in one horizontal plane.
          const flare = fade(-0.73, -1.61, 0.848048 * y + 0.529919 * z)
          const stretch = (0.848048 * z - 0.529919 * y - 0.21) * 0.3 * flare
          x *= 1 + 0.187 * flare
          z += 0.848048 * stretch
          y -= 0.529919 * stretch
        }
        positions.push(x, y, z)
        colors.push(r, g, b)
      }
    }
  cap(0, n)
  cap(positions.length / 3 - n, n, true)
  geometry.userData.earStart = positions.length / 3
  // Separate, closed auricles. The concha curves back into the skull.
  for (const side of [-1, 1]) {
    const count = 72,
      first = positions.length / 3
    for (let j = 0; j <= 44; j++) {
      const radius = j < 36 ? max(0.001, j / 36) : max(0.001, cos((((j - 36) / 8) * PI) / 2))
      for (let k = 0; k < count; k++) {
        const a = (k * 2 * PI) / count,
          u = radius * cos(a),
          v = radius * sin(a)
        const helix = 0.053 * bell(radius - 0.762, 0.203) * fade(-0.91, -0.08, v + 0.3 - u * 0.42)
        const anti = 0.039 * bell(radius - 0.431, 0.125) * fade(-0.55, 0.45, v - 0.91 * u)
        const tragus = 0.072 * bell(u - 0.531, 0.22) * bell(v + 0.128, 0.19)
        const lobe = 0.113 * bell(v + 0.656, 0.215) * bell(u - 0.194, 0.344)
        const ridge =
          0.045 * bell(v + 0.439, 0.152) * bell(u + 0.227, 0.312) +
          0.025 * bell(v - 0.243, 0.122) * bell(u + 0.072, 0.368)
        const basin = bell(u - 0.108, 0.352) * bell(v + 0.106, 0.426)
        const edge = fade(0.812, 1, radius)
        const elevation =
          j < 36
            ? 0.901 +
              (helix + anti + tragus + lobe + ridge - 0.031 * basin) * (1 - 0.55 * edge) -
              0.107 * edge
            : 0.794 - 0.119 * sin((((j - 36) / 8) * PI) / 2)
        const y = -0.473 + v * 0.226 + 0.022 * u * u - 0.011 * u
        const z = 0.175 + u * 0.169 * (1 + 0.214 * v) - 0.063 * v - 0.006 * v * v
        const x =
          side *
          (elevation -
            0.087 +
            0.041 * v -
            0.111 * u -
            0.051 * u * u -
            0.042 * v * v +
            0.027 * bell(v + 0.584, 0.251) * bell(u - 0.285, 0.297))
        positions.push(x, y, z)
        const ao = 1 - 0.92 * basin
        colors.push(ao, ao, ao)
      }
      if (j > 0) strip(first + (j - 1) * count, count, side > 0)
    }
    cap(first, count, side > 0)
    cap(first + 44 * count, count, side < 0)
  }
  geometry.userData.earEnd = positions.length / 3
  // Fine tapered lashes, rooted in the curved lid profile.
  for (const side of [-1, 1])
    for (let i = 0; i < 35; i++) {
      const start = positions.length / 3
      const u = -0.84 + (1.765 * (i + 0.28 * sin(9 * i))) / 34,
        x = 0.35 + 0.211 * u
      const y = 0.068 + 0.014 * u + 0.016 * u * u,
        s = x / 0.845,
        c = Math.sqrt(1 - s * s)
      const z = (-0.232 + 1.934 * c) * 0.5 + 0.225 * c * s * s + face(x, y)[0]
      const length = (0.85 + 0.21 * sin(2.45 * i)) * (0.4 + 0.54 * bell(u - 0.3, 0.74))
      for (let j = 0; j < 6; j++) {
        const t = j * 0.2
        const radius = 0.0022 * (1 - 0.97 * t)
        for (let k = 0; k < 5; k++) {
          const theta = (k * 2 * PI) / 5
          positions.push(
            side * (x + t * length * (0.023 + 0.018 * u + 0.011 * sin(i * 1.7)) + radius * cos(theta)),
            y + 0.003 + length * (0.03 * t * t - 0.014 * t) + radius * sin(theta),
            z - 0.002 + t * (0.012 + 0.036 * length),
          )
          colors.push(0.16, 0.107, 0.09)
        }
        if (j > 0) strip(start + (j - 1) * 5, 5, side > 0)
      }
      cap(start, 5, side > 0)
      cap(start + 25, 5, side < 0)
    }
  // Blend the facial planes in head space. Apply the same deformation to
  // the lashes to keep their roots seated at every viewing angle.
  for (let i = 0; i < positions.length; i += 3) {
    if (i >= geometry.userData.earStart * 3 && i < geometry.userData.earEnd * 3) continue
    const x = positions[i],
      y = positions[i + 1],
      z = positions[i + 2]
    const front = fade(0.095, 0.49, z)
    if (z < -0.6) continue
    const orbit = fade(-0.18, 0.056, y) * fade(0.78, 0.31, y)
    const bridge = bell(y + 0.206, 0.143) * bell(x, 0.133)
    const jaw = fade(-0.183, -1.16, y)
    const mouth = bell(y + 0.598, 0.222)
    const cheek = bell(y + 0.218, 0.192) * bell(abs(x) - 0.539, 0.24)
    const mandible = bell(y + 1.135, 0.23) * bell(z - 0.231, 0.292) * fade(-0.6, -0.2, z)
    positions[i] *=
      1 -
      0.057 * mandible -
      0.098 * cheek * front -
      front *
        (0.061 * orbit +
          0.31 * mouth * bell(x, 0.54) +
          0.061 * jaw +
          0.114 * bell(y + 0.297, 0.164) * bell(x, 0.227))
    positions[i + 1] +=
      0.023 * mandible +
      front *
        (-0.072 * orbit -
          0.026 * bridge +
          0.133 * jaw +
          0.017 * mouth +
          0.012 * bell(y + 0.32, 0.117) * bell(x, 0.215))
    positions[i + 2] += front * (0.163 * jaw + 0.01 * mouth - 0.029 * cheek - 0.023 * bridge)
  }
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}
