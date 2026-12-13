// Project the baked shell, not a screenshot. No WebGL or device access needed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decodeShell } from '../src/shell.ts'
import { Matrix4, PerspectiveCamera, Vector3 } from 'three'
import { orientation } from '../src/physics.ts'
import { positionCamera, portraitBounds } from '../src/framing.ts'
import { controls } from '../src/view.ts'
const { packed: pts, index: idx, outer } = await decodeShell(readFileSync('public/clay.bin'))
const shell = Array.from(new Set(idx.subarray(0, outer)))
const bounds = portraitBounds(pts, idx.subarray(0, outer), orientation)
assert(bounds.length > 0)
const baseNormal = new Vector3(0, 0.848048, 0.529919).applyEuler(orientation).normalize()
const v = new Vector3()
const shellRotation = new Matrix4().makeRotationFromEuler(orientation)
let clearance = Infinity,
  count = 0
for (const [w, h] of [
  [1787, 946],
  [1920, 1080],
  [1440, 1080],
  [1280, 720],
  [1024, 768],
  [768, 1024],
  [390, 844],
  [320, 960],
  [2560, 1080],
]) {
  const cam = new PerspectiveCamera(26, w / h, 0.05, 40)
  positionCamera(cam, 0, 0, 1, 0, bounds)
  cam.updateMatrixWorld()
  const matrix = cam.projectionMatrix.clone().multiply(cam.matrixWorldInverse).multiply(shellRotation)
  let top = 1,
    left = 1,
    right = -1
  for (const i of shell) {
    const j = i * 12
    v.set(pts[j], pts[j + 1], pts[j + 2]).multiplyScalar(0.0001)
    // Exclude the plinth when measuring the head centre.
    if (v.y * 0.848048 + v.z * 0.529919 < -1.15) continue
    v.applyMatrix4(matrix)
    left = Math.min(left, v.x)
    right = Math.max(right, v.x)
    top = Math.min(top, (1 - v.y) / 2)
  }
  const dx = ((right + left) * w) / 4
  console.log(w, h, 'centre offset', dx.toFixed(1), 'px, headroom', (100 * top).toFixed(1) + '%')
  assert(Math.abs(dx) < w * 0.016)
  assert(left > -1 && right < 1 && top > 0.06)
  if (w / h > 1.3) assert(top > 0.15 && top < 0.17)
  for (let k = 0; k < 36; k++)
    for (const pitch of [-8, -0.1, 0.4, 8])
      for (const zoom of [0.2, 1, 5])
        for (const roll of [0, Math.PI / 2, Math.PI]) {
          positionCamera(cam, (k * Math.PI) / 18, pitch, zoom, roll, bounds)
          clearance = Math.min(clearance, cam.position.dot(baseNormal) + 2.5)
          count++
        }
  // A quarter-turn in portrait used to cut off the crown at maximum zoom.
  if (w === 390) {
    positionCamera(cam, 0.1, 0.27, 1.13, Math.PI / 2, bounds)
    assert(cam.zoom < 1)
    cam.updateMatrixWorld()
    const rotated = cam.projectionMatrix.clone().multiply(cam.matrixWorldInverse).multiply(shellRotation)
    for (const i of shell) {
      const j = i * 12
      v.set(pts[j], pts[j + 1], pts[j + 2]).multiplyScalar(0.0001)
      if (v.y > 0.75 || (v.z > 0.295 && v.y > -1.15)) {
        v.applyMatrix4(rotated)
        assert(Math.abs(v.x) < 1 && Math.abs(v.y) < 1)
      }
    }
    positionCamera(cam, 0, 0, 1, 0, bounds)
    assert.equal(cam.zoom, 1)
  }
}
assert(clearance > 0)
console.log('Camera positions above base plane', count, 'minimum clearance', clearance.toFixed(3))

// Input state is exercised directly, including no-press cursor motion.
const events = {}
const canvas = {
  addEventListener(k, fn) {
    events[k] = fn
  },
  setPointerCapture() {},
}
Object.assign(globalThis, { window: { addEventListener() {} }, innerWidth: 1600, innerHeight: 900 })
let pose,
  taps = 0
const view = controls(
  canvas,
  {
    draw(...a) {
      pose = a
    },
    resize() {},
  },
  () => taps++,
)
function step() {
  for (let i = 0; i < 90; i++) view.render(1 / 60)
  return pose
}
const pointer = (type, id, x, y, shift = false) =>
  events[type]({
    type,
    button: 0,
    pointerId: id,
    clientX: x,
    clientY: y,
    shiftKey: shift,
    pointerType: 'mouse',
  })
const home = step()
pointer('pointermove', 1, 1560, 10)
assert.deepEqual(step(), home)
pointer('pointerdown', 1, 40, 10)
pointer('pointermove', 1, 720, 470)
pointer('pointerup', 1, 720, 470)
const turned = step()
assert(Math.abs(turned[0]) > 1 && turned[1] > 0.5)
pointer('pointermove', 1, 1560, 7)
assert.deepEqual(step(), turned)
view.flip()
assert.equal(step()[3], Math.PI)
view.reset()
assert.deepEqual(step(), home)
pointer('pointerdown', 1, 100, 0)
pointer('pointerdown', 2, 200, 0)
pointer('pointermove', 2, 100, 180)
assert.equal(step()[3], Math.PI / 2)
view.reset()
pointer('pointerup', 1, 100, 0)
pointer('pointerup', 2, 100, 180)
assert.equal(taps, 0)
assert.deepEqual(step(), home)
console.log('Mouse, touch, inversion and camera reset OK')
