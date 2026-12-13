import { Matrix4, Vector3 } from 'three'
import { Motion } from './motion.ts'
import { orientation, Fracture } from './physics.ts'
import type { studio } from './studio'
export function choreograph(s: Awaited<ReturnType<typeof studio>>, m: Motion) {
  const f = (m.physics = new Fracture(
    s.pieces,
    import.meta.env.DEV && location.search.includes('measure'),
  ))
  const matrix = new Matrix4()
  const direction = f.centers.map((p) =>
    p
      .clone()
      .add(new Vector3(0, 0.34, 0))
      .normalize(),
  )
  // A brief response around the seam origin. Free bodies stay under Rapier.
  const temple = new Vector3(-0.71, 0.15, 0.46)
  const focus = f.centers.map((c) => Math.exp(-c.distanceToSquared(temple) / 0.25))
  const lag = f.centers.map((c) => Math.min(0.45, Math.max(0, (0.55 - c.y) * 0.22)))
  let staticPose = false
  return () => {
    const u = s.uniforms
    u.join.value = Math.max(m.healed, m.progress)
    const lift = m.snapLift * 0.064
    u.open.value = f.resting ? Math.max(m.strain, lift) : 1
    u.ink.value = m.ink
    u.crack.value = Math.max(m.crack, m.voiceTip)
    u.glint.value = m.glint
    u.flash.value = m.flash
    u.hairline.value = m.width
    u.visibility.value = m.opacity
    u.wave.value = m.wave
    u.musicGold.value = Number(m.musicGold)
    u.pulse.value = m.pulse
    s.mesh.rotation.copy(orientation)
    s.mesh.rotation.z += m.shake * 0.4
    s.mesh.position.set(m.shake * 0.68, m.shake * 0.49, 0)
    const still = f.resting && !m.strain && !lift
    if (still && staticPose) return
    staticPose = still
    const blend = f.resting ? 1 : m.progress * m.progress * (3 - 2 * m.progress)
    f.pieces.forEach((p, i) => {
      f.transform(i, matrix)
      if (blend && (m.strain || lift)) {
        const local = blend * focus[i] * lift
        const delta =
          local + (blend * m.strain * (1 + lag[i] * m.weightShift)) / (0.85 + Math.sqrt(p.mass))
        const v = direction[i]
        matrix.elements[12] += v.x * delta - local * 0.63
        matrix.elements[13] += v.y * delta
        matrix.elements[14] += v.z * delta - local * 0.42
      }
      matrix.toArray(s.matrices, i * 16)
    })
    u.poses.value.needsUpdate = true
  }
}
