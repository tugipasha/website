import { initPhysics } from './physics'
import { playback } from './playback'
import { memo, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Motion } from './motion'
import { studio } from './studio'
import { choreograph } from './poses'
import { AudioEngine } from './audio'
import { controls } from './view'
import type { Kind, Source, SoundEvent } from './events'
import '@fontsource/cormorant-garamond/latin-500-italic.css'
import './style.css'

const keys: Record<string, Kind> = { '2': 'speech', '4': 'snap', '5': 'clap' }
const names: Record<Kind, string> = {
  music: 'Müzik',
  beat: 'Bas vuruşu',
  drop: 'Müzikal kırılma',
  speech: 'Konuşma',
  snap: 'Şıklatma',
  clap: 'Alkış',
  silence: 'Sessizlik',
  unknown: 'Belirsiz',
}
const modes: Record<Source, string> = {
  idle: 'Kapalı',
  mic: 'Canlı mikrofon',
  file: 'Kayıt testi',
  demo: 'Elle demo',
}
const Signature = memo(function Signature() {
  return (
    <h1>
      <svg
        className="seal"
        viewBox="-25 -25 50 50"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.12"
        strokeLinejoin="round"
        strokeLinecap="round"
        aria-hidden
      >
        {Array.from({ length: 8 }, (_, i) => (
          <g key={i} transform={`rotate(${i * 45 - 12})`}>
            <path d="M-3.35 -9.1 Q-7.2 -12 -6.6 -17.4 Q-6.1 -20 -3.8 -20.4 Q-1.25 -20.35 0 -23 Q1.25 -20.35 3.8 -20.4 Q6.1 -20 6.6 -17.4 Q7.2 -12 3.35 -9.1" />
            <path
              d="M0 -12 Q-.55 -14.5 0 -17.5 M-1.9 -12.4 L-3.4 -15.5 M1.9 -12.4 L3.4 -15.5"
              strokeWidth=".85"
            />
            <path
              d="M-2 -4 Q-6.5 -6.8 -3.85 -10 L0 -12.6 L3.85 -10 Q6.5 -6.8 2 -4"
              transform="rotate(22.5)"
            />
            <circle cx="0" cy="-5.1" r=".85" stroke="none" fill="currentColor" />
          </g>
        ))}
        <circle r="2.45" fill="currentColor" stroke="none" />
      </svg>
      Sonic Sculpture
    </h1>
  )
})

function LevelIcon({ level }: { level: number }) {
  return (
    <svg className="level" viewBox="0 0 24 22" aria-hidden>
      {[0.24, 0.57, 1, 0.61, 0.92, 0.5, 0.21].map((v, i) => {
        const h = 1 + v * (2.3 + level * 6.5)
        return <path key={i} d={`M${2 + i * 3.3} ${11 - h}v${h * 2}`} />
      })}
    </svg>
  )
}

function Icon({ type }: { type: string }) {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {type === 'mic' ? (
        <>
          <rect x="8.5" y="2" width="7" height="13" rx="3.5" />
          <path d="M5 10v1.5a7 7 0 0 0 14 0V10M12 19v3M9 22h6" />
        </>
      ) : type === 'play' ? (
        <path d="M6 4.7Q6 3 7.5 4l12 7q1.5 1 0 2l-12 7Q6 21 6 19.3Z" fill="currentColor" stroke="none" />
      ) : type === 'pause' ? (
        <path d="M8 5v14m8-14v14" strokeWidth="3.8" />
      ) : type === 'close' ? (
        <path d="m6 6 12 12M18 6 6 18" />
      ) : type === 'stop' ? (
        <rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" />
      ) : type === 'expand' ? (
        <path d="M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5" />
      ) : null}
    </svg>
  )
}
const m = new Motion()
const live = {
  source: 'idle' as Source,
  event: 'silence' as Kind,
  db: -100,
  time: 0,
  hold: 0,
  fps: 0,
  next: 0,
  demoUntil: 0,
  demoKind: 'silence' as Kind,
  fileName: '',
  pending: false,
  lastImpact: '',
  count: 0,
  beats: 0,
  drops: 0,
  accents: [] as number[],
  summary: '',
}
let loop: ReturnType<typeof playback> | undefined
function signal(e: SoundEvent) {
  live.db = e.db
  live.time = e.time
  m.hit(e.kind, e.level)
  if (!m.paused && e.kind !== 'silence' && e.kind !== 'unknown') loop?.wake()
  if (e.kind === 'drop' || e.kind === 'beat') {
    live.beats++
    if (e.kind === 'drop') {
      live.drops++
      if (live.accents.length < 6) live.accents.push(e.time)
    }
    live.hold = performance.now() + (e.kind === 'drop' ? 400 : 200)
    live.event = e.kind
    return
  }
  const now = performance.now()
  if (['clap', 'snap'].includes(e.kind)) {
    live.hold = now + 420
    live.count++
    live.lastImpact = names[e.kind] + ' · ' + e.time.toFixed(2) + ' sn'
    live.event = e.kind
  } else if (now >= live.hold) live.event = e.kind
}
let view: ReturnType<typeof controls> | undefined
function App() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const pick = useRef<HTMLInputElement>(null)
  const request = useRef(0)
  const [menu, setMenu] = useState(false),
    [hidden, setHidden] = useState(false),
    [debug, setDebug] = useState(false)
  const [ready, setReady] = useState(false),
    [message, setMessage] = useState('')
  const [, refresh] = useState(0)
  const tick = () => refresh((v) => v + 1)
  const [engine] = useState(
    () =>
      new AudioEngine(signal, () => {
        if (live.source === 'mic')
          setMessage('Mikrofon bağlantısı kesildi. Mikrofonu yeniden açabilirsin.')
        const summary =
          live.source === 'file' && live.beats
            ? 'Son kayıt · ' +
              live.beats +
              ' bas vuruşu · ' +
              live.drops +
              ' kırılma vurgusu' +
              (live.accents.length
                ? ' (' +
                  live.accents.map((t) => t.toFixed(2).replace('.', ',')).join(' / ') +
                  (live.drops > 6 ? '…' : '') +
                  ' sn)'
                : '')
            : ''
        mode('idle')
        live.summary = summary
        tick()
      }),
  )
  function mode(source: Source) {
    Object.assign(live, {
      source,
      event: 'silence',
      db: -100,
      time: 0,
      hold: 0,
      demoUntil: 0,
      next: 0,
      lastImpact: '',
      count: 0,
      beats: 0,
      drops: 0,
      accents: [],
      summary: '',
      pending: false,
    })
    tick()
  }
  function stop() {
    request.current++
    engine.stop()
    mode('idle')
    setMessage('')
  }
  function reset() {
    if (live.source === 'mic' && !live.pending && engine.resetLive()) mode('mic')
    else stop()
    m.reset()
    view?.reset()
    setMenu(false)
  }
  function pause() {
    m.paused = !m.paused
    loop?.wake()
    tick()
  }
  function frame(flip: boolean) {
    if (flip) view?.flip()
    else view?.reset()
    setMenu(false)
  }
  async function fullscreen() {
    setMenu(false)
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      setMessage('Bu pencerede tam ekran açılamadı.')
    }
  }
  function demo(kind: Kind | 'frame') {
    loop?.wake()
    if (
      kind === 'frame' &&
      (live.source === 'mic' || live.source === 'file' || (m.physics && !m.physics.resting))
    ) {
      m.paused = true
      setMenu(false)
      tick()
      return
    }
    if (live.source !== 'demo') {
      stop()
      mode('demo')
    }
    m.paused = false
    live.demoUntil = 0
    if (kind === 'frame') {
      m.inspect()
      live.next = 0
      live.event = 'clap'
    } else {
      live.next = m.time
      live.demoKind = live.event = kind
      live.demoUntil = m.time + (kind === 'speech' ? 1.8 : 0.4)
      m.hit(kind, 0.78)
    }
    setMenu(false)
    tick()
  }
  async function play(file?: File) {
    stop()
    const id = request.current
    setMenu(false)
    if (file) m.reset()
    loop?.wake()
    m.paused = false
    mode(file ? 'file' : 'mic')
    live.pending = true
    live.fileName = file?.name || ''
    try {
      if (file) await engine.file(file)
      else await engine.mic()
    } catch (e) {
      if (id !== request.current) return
      mode('idle')
      const err = e as Error
      setMessage(
        file
          ? 'Kayıt açılamadı. WAV veya MP3 dosyası seçin.'
          : err.name === 'NotAllowedError'
            ? 'Mikrofon izni verilmedi. Tarayıcının site ayarlarından izin verebilir veya Demo’yu kullanabilirsiniz.'
            : err.message.startsWith('Ses için')
              ? err.message
              : 'Mikrofon açılamadı. Giriş aygıtınızı kontrol edin veya Demo’yu kullanın.',
      )
    } finally {
      if (id === request.current) {
        live.pending = false
        tick()
      }
    }
  }
  const actions = useRef({ hidden, menu, reset, pause, demo, frame })
  actions.current = { hidden, menu, reset, pause, demo, frame }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
      const k = e.key.toLowerCase()
      if (k === 'h') setHidden((v) => !v)
      if (k === 'r') actions.current.reset()
      if (k === '0' || k === 't') actions.current.frame(k === 't')
      if (k === 'd') {
        setDebug((v) => !v)
        setHidden(false)
      }
      if (k === 'f') actions.current.demo('frame')
      if (k === 'escape') {
        setMenu(false)
        setMessage('')
        setHidden(false)
      }
      if (k === ' ') {
        e.preventDefault()
        actions.current.pause()
      }
      if (Object.hasOwn(keys, k)) actions.current.demo(keys[k])
    }
    window.addEventListener('keydown', key)
    let disposed = false
    let teardown: (() => void) | undefined
    Promise.all([studio(canvas.current!), initPhysics])
      .then(([s]) => {
        if (disposed) {
          s.dispose()
          return
        }
        const pose = choreograph(s, m)
        let manual = false
        if (import.meta.env.DEV && location.search.includes('measure')) {
          Object.assign(window, {
            lab: {
              s,
              m,
              engine,
              live,
              pose,
              manual: (value: boolean) => {
                manual = value
                if (!value) loop?.wake()
              },
              draw: (yaw = 0, pitch = 0, zoom = 1) => {
                pose()
                s.draw(yaw, pitch, zoom)
              },
            },
          })
        }
        view = controls(
          canvas.current!,
          s,
          () => {
            if (actions.current.hidden) setHidden(false)
            else if (actions.current.menu) setMenu(false)
            else actions.current.pause()
          },
          () => loop?.wake(),
        )
        loop = playback(
          (dt) => {
            if (manual) return false
            if (live.source === 'demo') {
              if (m.time < live.demoUntil && m.time >= live.next) {
                const k = live.demoKind
                if (k === 'speech') m.hit(k, 0.5 + 0.48 * Math.cos((live.demoUntil - m.time) * 22))
                live.next = m.time + 0.038
              } else if (m.time >= live.demoUntil && !m.paused) live.event = 'silence'
              live.time = m.time
            }
            m.step(dt)
            pose()
            const turning = view!.render(dt)
            return (
              turning || m.moving || (!m.paused && live.source === 'demo' && m.time < live.demoUntil)
            )
          },
          (fps) => {
            live.fps = fps
          },
          s.adapt,
        )
        teardown = () => {
          loop?.dispose()
          loop = undefined
          view?.dispose()
          view = undefined
          m.physics?.dispose()
          m.physics = undefined
          s.dispose()
        }
        loop.wake()
        setReady(true)
      })
      .catch((e) => {
        console.error(e)
        setMessage('Heykel yüklenemedi. WebGL 2 destekli bir tarayıcıda sayfayı yeniden açın.')
      })
    window.addEventListener('pagehide', stop)
    return () => {
      disposed = true
      teardown?.()
      window.removeEventListener('pagehide', stop)
      window.removeEventListener('keydown', key)
      engine.stop()
    }
  }, [])
  const profile = engine.impacts
  useEffect(() => {
    if (!debug || hidden) {
      profile?.cancel()
      if (engine.voice?.training) engine.cancelCalibration()
    }
  }, [debug, hidden, profile, engine])
  const cal = engine.calibration,
    opts = engine.settings
  const setting = (v?: boolean) => (v === undefined ? 'Bilinmiyor' : v ? 'Açık' : 'Kapalı')
  const calibrating = cal.phase === 'silence' || cal.phase === 'speech'
  const listening = live.source === 'mic',
    testing = live.source === 'file',
    meter = testing || listening
  // Poll the DOM only for visible telemetry or the microphone level icon.
  const metering = !hidden && (debug || listening)
  useEffect(() => {
    if (!metering) return
    const timer = window.setInterval(() => refresh((v) => v + 1), 120)
    return () => window.clearInterval(timer)
  }, [metering])
  return (
    <>
      <canvas
        ref={canvas}
        className={hidden ? 'clean' : undefined}
        aria-label="Sonic Sculpture. Sese tepki veren porselen büst. Sürükleyerek döndürün, dokunarak durdurun. T ile ters çevirin, 0 ile ortalayın."
      />
      {!hidden && (
        <main>
          <Signature />
          {!ready && !message && <div className="loading" role="status" aria-label="Yükleniyor" />}
          <div className="dock">
            {!!message && (
              <div role="alert" className="sheet error">
                {message}
                <button aria-label="Kapat" onClick={() => setMessage('')}>
                  <Icon type="close" />
                </button>
              </div>
            )}
            {menu && (
              <div className="sheet options">
                <div className="menu-title">
                  <div className="label">Elle dene</div>
                  {typeof document !== 'undefined' && document.fullscreenEnabled && (
                    <button className="fullscreen" onClick={fullscreen}>
                      {document.fullscreenElement ? 'Tam ekrandan çık' : 'Tam ekran'}
                      <Icon type="expand" />
                    </button>
                  )}
                </div>
                <div className="grid">
                  {Object.entries(keys).map(([shortcut, kind]) => (
                    <button key={kind} onClick={() => demo(kind)}>
                      {names[kind]}
                      <kbd>{shortcut}</kbd>
                    </button>
                  ))}
                  <button onClick={() => demo('frame')}>
                    {meter ? 'Anı dondur' : 'İlk kırılma'}
                    <kbd>F</kbd>
                  </button>
                </div>
                <button className="row" onClick={() => pick.current?.click()}>
                  Kayıt testi <span>Dosya seç ↗</span>
                </button>
                <div className="grid tools">
                  <button onClick={() => frame(false)}>
                    Ortala<kbd>0</kbd>
                  </button>
                  <button onClick={() => frame(true)}>
                    Ters çevir<kbd>T</kbd>
                  </button>
                  <button
                    onClick={() => {
                      pause()
                      setMenu(false)
                    }}
                  >
                    {m.paused ? 'Sürdür' : 'Durdur'}
                    <kbd>␣</kbd>
                  </button>
                  <button onClick={reset}>
                    Sıfırla<kbd>R</kbd>
                  </button>
                  <button
                    onClick={() => {
                      setDebug((v) => !v)
                      setMenu(false)
                    }}
                  >
                    Tanılama<kbd>D</kbd>
                  </button>
                  <button
                    onClick={() => {
                      setHidden(true)
                      setMenu(false)
                    }}
                  >
                    Gizle<kbd>H</kbd>
                  </button>
                </div>
                <div className="guide">
                  <span>Sürükle ve döndür · Shift ile kadrajı çevir</span>
                  <span>İki parmakla yaklaştır veya çevir</span>
                </div>
              </div>
            )}
            <input
              ref={pick}
              type="file"
              accept="audio/*"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void play(file)
                e.target.value = ''
              }}
            />
            <nav aria-label="Ses kontrolleri">
              <button
                className="mic"
                disabled={!ready}
                aria-pressed={meter}
                onClick={() => (meter ? stop() : void play())}
              >
                {listening ? (
                  <LevelIcon level={Math.min(1, Math.max(0, (engine.smoothDb - engine.noiseDb) / 32))} />
                ) : (
                  <Icon type={testing ? 'stop' : 'mic'} />
                )}
                {testing
                  ? 'Kaydı durdur'
                  : live.pending
                    ? 'İptal'
                    : listening
                      ? engine.receiving
                        ? 'Mikrofonu kapat'
                        : 'Bağlanıyor…'
                      : 'Mikrofonu aç'}
              </button>
              <button
                className="demo"
                disabled={!ready}
                aria-expanded={menu}
                onClick={() => {
                  setMenu(!menu)
                  setMessage('')
                }}
              >
                <Icon type={menu ? 'close' : m.paused ? 'pause' : 'play'} />
                Demo
              </button>
            </nav>
          </div>
          {debug && (
            <aside className="sheet stats">
              <div className="row">
                <b>{modes[live.source]}</b>
                <button aria-label="Tanılamayı kapat" onClick={() => setDebug(false)}>
                  <Icon type="close" />
                </button>
              </div>
              {listening && <div className="device">{engine.deviceName || 'Giriş bekleniyor'}</div>}
              {testing && <small>{live.fileName}</small>}
              {live.summary && <p>{live.summary}</p>}
              {listening && profile?.active && (
                <div className="cal training" role="status">
                  <b>
                    {profile.prompt === 'snap' ? 'Parmağını şıklat' : 'Alkışla'} · {profile.count % 3} /
                    3
                  </b>
                  <progress max={6} value={profile.count} />
                  <p>
                    {engine.waitingForHit
                      ? 'Bir an bekle…'
                      : profile.message ||
                        'Şimdi bir kez yap. Her sesten sonra sayacın ilerlemesini bekle.'}
                  </p>
                  <button onClick={() => profile.cancel()}>İptal</button>
                </div>
              )}
              {meter && !profile?.active && !calibrating && (
                <div className="voice-level">
                  <label htmlFor="sensitivity">
                    Konuşma tepkisi <span>{Math.round(m.voice * 100)}%</span>
                  </label>
                  <div className="meter">
                    <div style={{ transform: 'scaleX(' + m.voice + ')' }} />
                  </div>
                  <label htmlFor="sensitivity">
                    Konuşma hassasiyeti{' '}
                    <span>
                      {(engine.voice?.trim ?? 0) > 0 ? '+' : ''}
                      {engine.voice?.trim ?? 0} dB
                    </span>
                  </label>
                  <input
                    id="sensitivity"
                    aria-label="Konuşma hassasiyeti"
                    type="range"
                    min={-12}
                    max={12}
                    step={1}
                    value={engine.voice?.trim ?? 0}
                    onChange={(e) => {
                      if (engine.voice) engine.voice.trim = Number(e.target.value)
                      tick()
                    }}
                  />
                  {profile && (
                    <>
                      <label htmlFor="impact-sensitivity">
                        Alkış ve şıklatma <span>+{profile.sensitivity} dB</span>
                      </label>
                      <input
                        id="impact-sensitivity"
                        aria-label="Alkış ve şıklatma hassasiyeti"
                        type="range"
                        min={0}
                        max={30}
                        step={3}
                        value={profile.sensitivity}
                        onChange={(e) => {
                          profile.sensitivity = Number(e.target.value)
                          tick()
                        }}
                      />
                    </>
                  )}
                </div>
              )}
              <dl>
                <dt>Olay</dt>
                <dd>{live.source === 'idle' ? '—' : names[live.event]}</dd>
                <dt>Zaman</dt>
                <dd>{live.time.toFixed(2)} sn</dd>
                <dt>Ham seviye</dt>
                <dd>{meter ? engine.rawDb.toFixed(1) + ' dBFS' : '—'}</dd>
                {meter && (
                  <>
                    <dt>Tepe · son 1 sn</dt>
                    <dd>{engine.receiving ? engine.peakDb.toFixed(1) + ' dBFS' : '—'}</dd>
                  </>
                )}
                <dt>Yumuşatılmış</dt>
                <dd>{meter ? engine.smoothDb.toFixed(1) + ' dBFS' : '—'}</dd>
                <dt>Gürültü tabanı</dt>
                <dd>{meter ? engine.noiseDb.toFixed(1) + ' dBFS' : '—'}</dd>
                {meter && (
                  <>
                    <dt>Konuşma referansı</dt>
                    <dd>
                      {engine.voice?.reference != null
                        ? engine.voice.reference.toFixed(1) + ' dBFS'
                        : '—'}
                    </dd>
                    <dt>Darbe sayısı</dt>
                    <dd>{live.count}</dd>
                    <dt>Son darbe</dt>
                    <dd>{live.lastImpact || '—'}</dd>
                  </>
                )}
                {meter && live.beats > 0 && (
                  <>
                    <dt>Ritim</dt>
                    <dd>{engine.bpm ? engine.bpm + ' BPM' : '—'}</dd>
                    <dt>Bas / kırılma</dt>
                    <dd>
                      {live.beats} / {live.drops}
                    </dd>
                  </>
                )}
                <dt>Çatlak ilerlemesi</dt>
                <dd>{((100 * Math.max(m.crack, m.voiceTip)) / 1.6).toFixed(1)}%</dd>
                <dt>Kılcal iz</dt>
                <dd>{m.width.toFixed(2)} CSS px</dd>
                {listening && (
                  <>
                    <dt>Otomatik kazanç</dt>
                    <dd>{setting(opts.autoGainControl)}</dd>
                    <dt>Gürültü bastırma</dt>
                    <dd>{setting(opts.noiseSuppression)}</dd>
                    <dt>Yankı giderme</dt>
                    <dd>{setting(opts.echoCancellation)}</dd>
                  </>
                )}
                <dt>Heykel</dt>
                <dd>{m.paused ? 'Duraklatıldı' : m.stage}</dd>
                <dt>FPS</dt>
                <dd>{live.fps ? live.fps.toFixed(1) : '—'}</dd>
              </dl>
              {listening && !live.pending && !profile?.active && (
                <div className="cal">
                  {calibrating ? (
                    <>
                      <b>{cal.phase === 'speech' ? 'Şimdi doğal sesinle konuş' : 'Sessiz kal'}</b>
                      <progress value={cal.progress} max={1} />
                      <button onClick={() => engine.cancelCalibration()}>İptal</button>
                    </>
                  ) : (
                    <>
                      {cal.phase === 'done' && (
                        <p>Konuşma ayarı etkin · Sinyal farkı {cal.snrDb?.toFixed(1)} dB</p>
                      )}
                      {cal.phase === 'failed' && (
                        <p>Konuşma yeterince net duyulmadı. Mikrofona yaklaşarak tekrar dene.</p>
                      )}
                      <button
                        onClick={() => {
                          engine.calibrate()
                          tick()
                        }}
                      >
                        Konuşmamı ayarla
                      </button>
                      <small>2 sn sessizlik, ardından 4 sn doğal konuşma</small>
                      <button
                        onClick={() => {
                          engine.trainImpacts()
                          tick()
                        }}
                      >
                        Darbeleri tanıt
                      </button>
                      <small>İsteğe bağlı · 3 şıklatma, ardından 3 alkış</small>
                      {profile?.message && <p role="status">{profile.message}</p>}
                      {profile?.ready && (
                        <>
                          <p role="status">Kişisel darbe ayarı etkin. Mikrofon kapanınca silinir.</p>
                          <button onClick={() => profile.clear()}>Darbe ayarını sil</button>
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
              <button className="row" onClick={() => pick.current?.click()}>
                Kayıt testi <span>Dosya seç ↗</span>
              </button>
            </aside>
          )}
        </main>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
