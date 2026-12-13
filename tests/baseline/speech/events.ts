export type Kind =
  'music' | 'beat' | 'drop' | 'whisper' | 'speech' | 'tap' | 'snap' | 'clap' | 'silence' | 'unknown'
export interface SoundEvent {
  kind: Kind
  level: number
  time: number
  db: number
}
export type Source = 'demo' | 'mic' | 'file' | 'idle'
