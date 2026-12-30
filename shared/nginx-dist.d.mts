export const distLimits: Readonly<
  Record<'entries' | 'input' | 'expanded' | 'single' | 'chunk' | 'depth' | 'ratio', number>
>;
export const distLockDirectory: string;
export function distBase(name: string): string;
export function isDistConfig(name: string): boolean;
export function distPath(value: string): string;
export function validateDistFiles(files: { name: string; size: number }[]): number;
