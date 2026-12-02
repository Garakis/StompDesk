// The few Node APIs the tests use (the project has no @types/node).
declare module 'node:crypto' { export function createHash(alg: string): { update(b: Uint8Array): { digest(enc: 'hex'): string } } }
declare module 'node:fs' {
  export function existsSync(p: string): boolean
  export function readdirSync(p: string): string[]
  export function readFileSync(p: string, enc: 'utf8'): string
}
declare module 'node:path' { export function join(...p: string[]): string }
