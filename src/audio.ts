/// <reference types="vite/client" />
import { Detector, idleCalibration } from './detector.ts'
export type { Calibration } from './detector.ts'
import type { SoundEvent } from './events.ts'

/** One live or file session at a time. A stale permission prompt cannot restart audio. */
export class AudioEngine {
  private onEvent: (event: SoundEvent) => void
  private onEnd: () => void
  private context?: AudioContext
  private stream?: MediaStream
  private reader?: AudioWorkletNode
  private input?: AudioBufferSourceNode | MediaStreamAudioSourceNode
  private detector?: Detector

  constructor(onEvent: (event: SoundEvent) => void, onEnd: () => void) {
    this.onEvent = onEvent
    this.onEnd = onEnd
  }

  get waitingForHit() {
    return this.detector?.waitingForHit
  }
  get impacts() {
    return this.detector?.impacts
  }
  trainImpacts() {
    if (this.stream?.active) this.detector?.trainImpacts()
  }
  get bpm() {
    return this.detector?.bpm ?? 0
  }
  get noiseDb() {
    return this.detector?.noiseDb ?? -60
  }
  get deviceName() {
    return this.stream?.getAudioTracks()[0]?.label ?? ''
  }
  get settings(): MediaTrackSettings {
    return this.stream?.getAudioTracks()[0]?.getSettings?.() ?? {}
  }
  get rawDb() {
    return this.detector?.rawDb ?? -100
  }
  get receiving() {
    return this.detector?.receiving ?? false
  }
  get peakDb() {
    return this.detector?.peakDb ?? -100
  }
  // Reset the analysis without releasing a live microphone, asking for
  // permission again, or ever turning on a closed input.
  resetLive() {
    const ctx = this.context
    if (!ctx || ctx.state === 'closed' || !this.stream?.active || !this.detector) return false
    const next = (this.detector = this.detector.restart(ctx.sampleRate))
    this.reader?.port.postMessage('reset')
    if (ctx.state !== 'running') {
      void ctx.resume().catch(() => {
        if (this.detector !== next) return
        this.stop()
        this.onEnd()
      })
    }
    return true
  }
  get smoothDb() {
    return this.detector?.smoothDb ?? -100
  }
  get voice() {
    return this.detector?.voice
  }
  get calibration() {
    return this.detector?.calibration ?? idleCalibration
  }
  calibrate() {
    if (this.stream?.active) this.detector?.calibrate()
  }
  cancelCalibration() {
    this.detector?.cancelCalibration()
  }
  mic() {
    return this.start()
  }
  file(file: File) {
    return this.start(file)
  }

  stop() {
    const ctx = this.context
    this.context = undefined
    this.reader?.port.close()
    this.reader?.disconnect()
    this.input?.disconnect()
    this.stream?.getTracks().forEach((track) => track.stop())
    this.reader = undefined
    this.stream = undefined
    this.input = undefined
    this.detector = undefined
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {})
  }

  private async start(file?: File) {
    this.stop()
    if (!window.isSecureContext) throw Error('Ses için sayfayı HTTPS veya localhost ile açın.')
    if (!file && !navigator.mediaDevices?.getUserMedia)
      throw Error('Tarayıcı mikrofon girişini desteklemiyor.')
    const ctx = (this.context = new AudioContext({ latencyHint: 'interactive' }))
    const end = () => {
      if (this.context === ctx) {
        this.stop()
        this.onEnd()
      }
    }
    try {
      await Promise.all([ctx.resume(), ctx.audioWorklet.addModule(import.meta.env.BASE_URL + 'pcm.js')])
      if (this.context !== ctx) return
      this.detector = new Detector(ctx.sampleRate, this.onEvent)
      const reader = (this.reader = new AudioWorkletNode(ctx, 'sonic-sculpture-pcm', {
        channelCountMode: 'explicit',
        channelCount: 1,
        outputChannelCount: [1],
      }))
      reader.port.onmessage = (msg: MessageEvent<Float32Array>) => {
        // Reset can replace the detector while this reader stays connected.
        if (this.context === ctx) this.detector?.process(msg.data)
      }
      reader.onprocessorerror = end
      reader.connect(ctx.destination)
      if (file) {
        const audio = await ctx.decodeAudioData(await file.arrayBuffer())
        if (this.context !== ctx) return
        const source = (this.input = ctx.createBufferSource())
        // Let the worklet flush its last packet and finish any 90 ms decision.
        const buffer = ctx.createBuffer(
          audio.numberOfChannels,
          audio.length + Math.ceil(0.15 * ctx.sampleRate),
          ctx.sampleRate,
        )
        for (let i = 0; i < audio.numberOfChannels; i++) buffer.copyToChannel(audio.getChannelData(i), i)
        source.buffer = buffer
        source.connect(reader)
        source.connect(ctx.destination)
        source.onended = end
        source.start()
      } else {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: false,
            autoGainControl: false,
            noiseSuppression: false,
          },
        })
        if (this.context !== ctx) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        this.stream = stream
        for (const track of stream.getTracks()) track.onended = end
        this.input = ctx.createMediaStreamSource(stream)
        this.input.connect(reader)
      }
    } catch (err) {
      if (this.context !== ctx) return
      this.stop()
      throw err
    }
  }
}
