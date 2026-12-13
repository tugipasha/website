import { writeFileSync } from 'node:fs'
import { hair } from './hair.mjs'
import { shade } from './ao.mjs'
import { createHead } from '../src/head.ts'
const input = process.argv.indexOf('--glb')
const h = input < 0 ? createHead() : await (await import('./glb.mjs')).loadHead(process.argv[input + 1])
const sculpture = hair(h)
const positions = [],
  normals = [],
  colors = [],
  indices = [],
  types = []
for (const g of [sculpture]) {
  const offset = positions.length / 3
  for (const x of g.index.array) indices.push(x + offset)
  for (const [name, a] of [
    ['position', positions],
    ['normal', normals],
    ['color', colors],
  ])
    for (const x of g.attributes[name].array) a.push(x)
  for (let i = 0; i < g.attributes.position.count; i++) types.push(g.attributes.weight.getX(i))
}
const ao = shade(positions, normals, indices)
const points = types.map((type, i) => [
  ...positions.slice(3 * i, 3 * i + 3),
  ...normals.slice(3 * i, 3 * i + 3),
  ...colors.slice(3 * i, 3 * i + 3).map((c) => c * (0.15 + 0.85 * ao[i] ** 1.55)),
  0,
  type,
  0,
])
import { MeshoptEncoder as codec } from 'meshoptimizer/encoder'
import { optimizeShell, compactSurface } from './optimize-shell.mjs'
import { cut } from './fracture.mjs'
await codec.ready

function writeShell(
  file,
  { vertices, faces, pieces, outer = faces.length, seams = 0, walls = 0 },
  compact = false,
) {
  // 24 bytes per vertex. Keep coordinates shared even at the fractured edges.
  const packed = new Int16Array(vertices.length),
    f = new Uint32Array(faces)
  const scale = [10000, 10000, 10000, 10000, 10000, 10000, 1024, 1024, 1024, 1, 1024, 1]
  for (let i = 0; i < vertices.length; i++) {
    const scaled = Math.round(vertices[i] * scale[i % 12])
    if (!(Math.abs(scaled) <= 32767)) throw Error('Model veri aralığı dışında')
    packed[i] = scaled
  }
  const mesh = optimizeShell(packed, f, outer, seams, walls, pieces, compact, vertices)
  const data = codec.encodeVertexBufferLevel(
    new Uint8Array(mesh.vertices.buffer),
    mesh.vertices.length / 12,
    24,
    3,
  )
  const idx = codec.encodeIndexBuffer(new Uint8Array(mesh.indices.buffer), mesh.indices.length, 4)
  const header = new Uint32Array([
    mesh.vertices.length / 12,
    mesh.indices.length,
    mesh.outer,
    seams,
    data.length,
    walls,
    mesh.local,
  ])
  writeFileSync(file, Buffer.concat([Buffer.from(header.buffer), data, idx]))
  if (!compact) writeFileSync('public/pieces.json', JSON.stringify(pieces))
  console.log(
    mesh.vertices.length / 12,
    'vertices',
    mesh.indices.length / 3,
    'faces',
    pieces.length,
    'pieces',
    data.length + idx.length + header.byteLength,
    'bytes',
  )
}
if (process.argv.includes('--whole')) {
  writeShell('public/clay.bin', { vertices: points.flat(), faces: indices, pieces: [] })
} else {
  writeShell('public/clay.bin', cut(points.slice(), indices, h.userData))
  // Both cuts choose sites on the same original point cloud. Only the
  // rendering mesh varies. Use the original hulls and mass in both modes.
  writeShell('public/clay-lite.bin', cut(points.slice(), indices, h.userData, compactSurface), true)
}
