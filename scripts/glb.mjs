// Replacement for the *unrotated*, bald head/neck input. The shader supplies
// the porcelain design. Export a static, Y-up, +Z-facing GLB without textures.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { readFileSync } from 'node:fs'
import { BufferGeometry, Float32BufferAttribute } from 'three'
export async function loadHead(file) {
  const raw = readFileSync(file)
  const { scene } = await new GLTFLoader().parseAsync(
    raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
    '',
  )
  scene.updateMatrixWorld(true)
  const p = [],
    n = [],
    c = [],
    idx = []
  scene.traverse((obj) => {
    if (!obj.isMesh) return
    const g = obj.geometry.clone().applyMatrix4(obj.matrixWorld)
    if (!g.attributes.normal) g.computeVertexNormals()
    const base = p.length / 3
    for (let i = 0; i < g.attributes.position.count; i++) {
      for (const [attr, values] of [
        [g.attributes.position, p],
        [g.attributes.normal, n],
      ])
        values.push(attr.getX(i), attr.getY(i), attr.getZ(i))
      c.push(1, 1, 1)
    }
    if (g.index) for (const i of g.index.array) idx.push(base + i)
    else for (let i = 0; i < g.attributes.position.count; i++) idx.push(base + i)
  })
  if (!idx.length || p.some((x) => !Number.isFinite(x) || Math.abs(x) > 3.2))
    throw Error('GLB ölçeğini ve konumunu README içindeki ölçülerle karşılaştırın.')
  const geo = new BufferGeometry()
  for (const [name, values] of [
    ['position', p],
    ['normal', n],
    ['color', c],
  ])
    geo.setAttribute(name, new Float32BufferAttribute(values, 3))
  geo.setIndex(idx)
  return geo
}
