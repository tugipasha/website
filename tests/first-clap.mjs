// Each trial starts a fresh detector. These are repeated measurements of
// 26 single gestures at different levels and hop phases, not 1,040 recordings.
import assert from 'node:assert/strict'
import { Detector } from '../src/detector.ts'
import { add, bed, hz, load, peak } from './first-input.mjs'

const clips = {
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
    'blind/478657',
    'blind/561089',
    'blind/99026',
  ],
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
    'blind/332604',
    'blind/646704',
    'blind/743671',
  ],
}
const sample = (id) => peak(load(new URL('./fixtures/' + id + '.wav', import.meta.url)))
function detect(pcm) {
  const hits = []
  const d = new Detector(hz, (e) => {
    if (['clap', 'snap', 'beat', 'drop'].includes(e.kind)) hits.push(e)
  })
  for (let i = 0; i < pcm.length; i += 512) d.process(pcm.subarray(i, i + 512))
  return hits
}

const levels = [-24, -37, -43, -48]
// Enforce a floor for correct first hits, including the short decision path.
const minimum = { clap: [118, 103, 89, 58], snap: [128, 113, 80, 43], early: [56, 58, 56, 35] }
for (const [kind, ids] of Object.entries(clips)) {
  const sounds = ids.map(sample)
  for (const [level, db] of levels.entries()) {
    let correct = 0,
      early = 0
    for (const [index, sound] of sounds.entries())
      for (const time of [0.018, 0.1])
        for (let phase = 0; phase < 5; phase++) {
          const pcm = bed(time + 0.19, -67, 108 + phase)
          const offset = phase * 47
          add(pcm, sound, time, db, offset)
          const hits = detect(pcm)
          const label = [ids[index], db, time, offset].join(' ')
          assert(hits.length <= 1, label)
          if (!hits.length) continue
          assert.equal(hits[0].kind, kind, label)
          const delay = hits[0].time - time - offset / hz
          assert(delay >= 0 && delay <= 0.1, label)
          correct++
          if (delay <= 0.04) early++
        }
    console.log(kind, db, 'dBFS', correct, '/', sounds.length * 10, '≤40 ms', early)
    assert(correct >= minimum[kind][level])
    if (kind === 'clap') assert(early >= minimum.early[level])
  }
}

// Keep speech, whispers and desk impacts intact, including quieter syllables.
for (const id of ['validation/541622', 'rev02/802089', 'rev02/503270', 'unseen/541886']) {
  const sound = sample(id)
  for (const noise of [-67, -58]) {
    const pcm = bed(sound.clip.length / hz + 0.32, noise, 110)
    add(pcm, sound, sound.index / hz + 0.1, -24, 158)
    assert.deepEqual(detect(pcm), [], id)
  }
}

// A gated end of a word at max sensitivity used to trigger a clap by itself.
const endOfSpeech = new Float32Array(hz)
endOfSpeech.set(load(new URL('./fixtures/rev02/802089.wav', import.meta.url)).subarray(0, 28000))
assert.deepEqual(detect(endOfSpeech), [])
