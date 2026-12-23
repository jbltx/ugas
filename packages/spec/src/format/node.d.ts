// The few Node.js APIs the ugas-migrate CLI uses. The package has no @types/node: its
// library code runs anywhere, and only cli.ts needs these.
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function writeFileSync(path: string, data: string): void;
  export function copyFileSync(from: string, to: string): void;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function readdirSync(path: string): string[];
  export function existsSync(path: string): boolean;
  export function statSync(path: string): { isDirectory(): boolean };
}
declare module 'node:path' {
  const path: {
    join(...parts: string[]): string;
    resolve(...parts: string[]): string;
    relative(from: string, to: string): string;
    basename(p: string): string;
    dirname(p: string): string;
  };
  export default path;
}
declare const process: { argv: string[]; exitCode?: number; exit(code: number): never; cwd(): string };
