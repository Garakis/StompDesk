export interface NamInfo {
  name: string; modeledBy: string; gear: string; slimmable: boolean; exponent: number; peak: number
  inputDbu: number | null; trimDb: number | null; loudness: number | null; loudDb: number | null; sampleRate?: number; warnings: string[]
}
declare const api: {
  STOMP_DBU: number
  LOUD_TARGET: number
  /** The text of a .nam file as the bytes of a capture .wav (2048 float samples at 48 kHz), or an Error thrown. */
  convert(text: string, opts?: { level?: boolean; loudness?: boolean }): { wav: Uint8Array; info: NamInfo }
}
export default api
