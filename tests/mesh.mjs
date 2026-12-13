import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decodeShell } from '../src/shell.ts'
const pieces = JSON.parse(readFileSync('public/pieces.json', 'utf8'))
assert.equal(pieces.length, 156)
for (const file of ['clay.bin', 'clay-lite.bin']) {
  const { packed, index, outer, seams, walls, local } = await decodeShell(readFileSync('public/' + file))
  const insideEnd = index.length - seams - walls
  assert(outer > 0 && insideEnd > outer && local > 0 && local < seams)
  for (const size of [outer, seams, walls, local, index.length]) assert.equal(size % 3, 0)
  const owner = (id) => packed[id * 12 + 11]
  const side = (id) => packed[id * 12 + 9]
  const positionKey = (id) => [owner(id), side(id), ...packed.subarray(id * 12, id * 12 + 3)].join()
  const edges = new Set(),
    faces = new Set(),
    rims = new Set()
  for (let k = 0; k < index.length; k += 3) {
    const ids = [index[k], index[k + 1], index[k + 2]]
    const id = owner(ids[0])
    assert(id >= 0 && id < pieces.length)
    assert(
      ids.every((j) => owner(j) === id),
      'A triangle spans two rigid bodies',
    )
    if (k < insideEnd) {
      assert(ids.every((j) => side(j) === (k < outer ? 0 : 3)))
      if (k < outer) faces.add(id)
      for (const j of ids) edges.add(positionKey(j))
    } else if (k < index.length - seams) {
      const sides = ids.map(side)
      assert(sides.includes(0) && sides.includes(3))
      for (const j of ids) assert(edges.has(positionKey(j)), 'Detached rim endpoint')
      rims.add(id)
    }
  }
  assert.equal(faces.size, pieces.length)
  assert.equal(rims.size, pieces.length)
  console.log(file, { pieces: faces.size, triangles: index.length / 3, surface: outer / 3 })
}
