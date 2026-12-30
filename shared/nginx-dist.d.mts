export const distLimits: Readonly<
  Record<'entries' | 'input' | 'expanded' | 'single' | 'chunk' | 'depth' | 'ratio', number>
>;
export function distBase(name: string): string;
export function isDistConfig(name: string): boolean;
export function distPath(value: string, resource?: boolean): string;
export function validateDistFiles(files: { name: string; size: number }[]): number;
