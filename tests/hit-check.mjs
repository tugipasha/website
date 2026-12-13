import './output.mjs'
import assert from 'node:assert/strict'
import { Detector as Old } from './baseline/speech/detector.ts'
import { Detector } from '../src/detector.ts'
import { readFileSync, writeFileSync } from 'node:fs'
const clips = {
  snap: [
    'validation/496088',
    'validation/503122',
    'validation/796088',
    'validation/860147',
    'unseen/106095',
    'unseen/319812',
    'unseen/789009',
    'rev02/416928',
    'rev02/416960',
    'rev02/850533',
  ],
  clap: [
    'clap',
    'validation/208875',
    'validation/463685',
    'validation/868384',
    'unseen/151219',
    'unseen/213919',
    'unseen/790714',
    'rev02/734612',
    'rev02/412060',
    'rev02/753483',
  ],
  tap: [
    'unseen/177611',
    'unseen/266323',
    'unseen/541886',
    'rev02/250139',
    'rev02/799581',
    'rev02/443289',
  ],
  none: [
    'keyboard',
    'validation/541622',
    'validation/709869',
    'validation/810474',
    'rev02/802089',
    'rev02/503270',
  ],
}
let logs = []
for (const [kind, ids] of Object.entries(clips))
  for (const id of ids) {
    const buf = readFileSync('tests/fixtures/' + id + '.wav')
    const x = Float32Array.from(
      new Int16Array(buf.buffer, buf.byteOffset + 44, buf.length / 2 - 22),
      (s) => s / 32768,
    )
    let row = { kind, id }
    for (const db of [0, -16, -24]) {
      const clip = x.map((v) => v * 10 ** (db / 20))
      for (const type of [Old, Detector]) {
        const hits = []
        const d = new type(48000, (e) => {
          if (type === Detector) {
            assert(!['tap', 'whisper'].includes(e.kind), id)
            if (kind === 'tap')
              assert(['silence', 'unknown'].includes(e.kind), id + ' ' + db + ' dB: ' + e.kind)
          }
          if (['clap', 'snap', 'tap', 'drop', 'beat'].includes(e.kind)) hits.push(e.kind)
        })
        d.process(new Float32Array(48000))
        d.process(clip)
        d.process(new Float32Array(24000))
        row[(type === Old ? 'old' : 'new') + db] = hits.join('+') || 'none'
      }
    }
    logs.push(row)
  }
console.table(logs)
writeFileSync('test-results/deney.json', JSON.stringify(logs, null, 2))

for (const row of logs) {
  assert.equal(row.new0, row.kind === 'tap' ? 'none' : row.kind, row.id)
  if (row.kind === 'snap' || row.kind === 'none') assert.equal(row['new-16'], row.kind, row.id)
  if (row.kind !== 'clap')
    assert(![row['new-16'], row['new-24']].some((x) => x.includes('clap')), row.id)
}
