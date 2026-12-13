import { MathUtils, Vector3, type Euler, type PerspectiveCamera } from 'three'

// Orbit around the head, independently of the fracture simulation. Zero input
// is the presentation pose, including after a resize or a camera-only reset.
const homeYaw = -0.24
const homePitch = 0.076
export const minZoom = 0.88
export const maxZoom = 1.13
export const maxTilt = 0.97 - homePitch
const halfFov = Math.tan(MathUtils.degToRad(13))

function distance(aspect: number, zoom: number) {
  return Math.max(1.508, 1.58 / aspect) / (zoom * halfFov)
}

export function minTilt(aspect: number, zoom: number) {
  // The lowest moulding is 2.50 units below the origin. Its normal is
  // inclined by 0.099 radians in world space. Keep the lens above that
  // plane even from the least favourable azimuth on a narrow phone.
  const floor = 0.1 - Math.asin(1.9 / distance(aspect, zoom))
  return Math.max(-0.18, floor) - homePitch
}

// Sample the intact crown, face and chin once. Loose fragments must never
// drive a camera adjustment during a live break.
export function portraitBounds(vertices: Int16Array, surface: Uint32Array, rotation: Euler) {
  const points: Vector3[] = []
  for (let i = 0; i < surface.length; i += 181) {
    const j = surface[i] * 12
    const y = vertices[j + 1] / 10000,
      z = vertices[j + 2] / 10000
    if (y > 0.25 || (z > 0.25 && y > -1.16))
      points.push(new Vector3(vertices[j] / 10000, y, z).applyEuler(rotation))
  }
  return points
}

export function positionCamera(
  camera: PerspectiveCamera,
  turn = 0,
  tilt = 0,
  scale = 1,
  roll = 0,
  points?: Vector3[],
) {
  const { aspect } = camera
  const zoom = MathUtils.clamp(scale, minZoom, maxZoom)
  const yaw = homeYaw + turn
  const pitch = homePitch + MathUtils.clamp(tilt, minTilt(aspect, zoom), maxTilt)
  const d = distance(aspect, zoom)
  const wide = MathUtils.smoothstep(aspect, 0.62, 1.25)
  const bow = MathUtils.smoothstep(pitch, 0.12, 0.88)
  const close = MathUtils.smoothstep(zoom, 1, maxZoom)
  const centerY = MathUtils.lerp(-0.45, 0.344 - 0.205 * bow - 0.135 * close, wide)
  // A roll in the image plane can turn the portrait upside down without
  // taking the viewer under the base or rotating the physics world.
  camera.rotation.set(-pitch, yaw, roll, 'YXZ')
  camera.position.set(0, 0, d).applyQuaternion(camera.quaternion)
  // Narrower screens pull back the lens. Compensate for the asymmetric
  // silhouette losing perspective at that distance.
  camera.position.x -= 0.012 + 0.075 * MathUtils.clamp(1.04 - aspect, 0, 0.74)
  camera.position.y += centerY
  if (!points) return
  // At steep angles, particularly a quarter turn on a phone, the crown
  // may no longer fit. Widen the field of view just enough to clear it.
  camera.updateMatrixWorld()
  const eye = new Vector3()
  let extent = 0
  for (const point of points) {
    eye.copy(point).applyMatrix4(camera.matrixWorldInverse)
    extent = Math.max(extent, Math.max(Math.abs(eye.x) / aspect, Math.abs(eye.y)) / -eye.z)
  }
  const fit = Math.min(1, (0.946 * halfFov) / extent)
  if (fit !== camera.zoom) {
    camera.zoom = fit
    camera.updateProjectionMatrix()
  }
}
