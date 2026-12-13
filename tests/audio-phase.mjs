// Evaluate sensitivity to where an onset falls inside the 5 ms analysis hop.
// These are repeated measurements of known clips, not independent recordings.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Detector } from '../src/detector.ts'

const groups = [
  ['clap', 'c'],
  ['snap', 'sss'],
  ['wood', ''],
  ['keyboard', ''],
  ['validation/208875', 'c'],
  ['validation/244325', ''],
  ['validation/463685', 'c'],
  ['validation/496088', 's'],
  ['validation/503122', 's'],
  ['validation/796088', 's'],
  ['validation/860147', 's'],
  ['validation/868384', 'c'],
  ['blind/332604', 's'],
  ['blind/478657', 'c'],
  ['blind/561089', 'c'],
  ['blind/63535', ''],
  ['blind/646704', 's'],
  ['blind/743671', 's'],
  ['blind/99026', 'c'],
]
let total = 0
let falseClaps = 0
for (const [name, expected] of groups) {
  const wav = readFileSync(new URL('./fixtures/' + name + '.wav', import.meta.url))
  const samples = Float32Array.from(
    new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2),
    (v) => v / 32768,
  )
  let matches = 0
  for (let offset = 0; offset < 240; offset += 12) {
    let actual = ''
    const d = new Detector(48000, (event) => {
      assert(!['tap', 'whisper'].includes(event.kind))
      if (['wood', 'validation/244325', 'blind/63535'].includes(name)) {
        assert(['silence', 'unknown'].includes(event.kind), name + ' @' + offset + ': ' + event.kind)
      }
      if (['clap', 'snap', 'drop', 'beat'].includes(event.kind)) actual += event.kind[0]
    })
    d.process(new Float32Array(24000 + offset))
    d.process(samples)
    d.process(new Float32Array(24000))
    matches += Number(actual === expected)
    falseClaps += Number(actual.includes('c') && !expected.includes('c'))
  }
  console.log(name, matches, '/ 20')
  total += matches
}
console.log('Beklenen darbe dizisi', total, '/', groups.length * 20, '  Yanlış alkış', falseClaps)

assert.equal(falseClaps, 0)
