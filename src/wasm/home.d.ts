/* tslint:disable */
/* eslint-disable */

export enum DeckWheelAction {
    Scroll = 0,
    Prevent = 1,
    Switch = 2,
}

export class LibraryResults {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    readonly counts: Uint32Array;
    readonly grouped: boolean;
    readonly visible: Uint32Array;
}

export class OverviewGestures {
    free(): void;
    [Symbol.dispose](): void;
    cancelSwipe(): void;
    endSwipe(now: number, x: number, y: number, library: boolean): boolean;
    constructor();
    startSwipe(x: number, y: number, library: boolean): void;
    switched(now: number): void;
    wheel(now: number, delta_y: number, mode: number, library: boolean, can_scroll: boolean): DeckWheelAction;
}

export class ToolSearchIndex {
    free(): void;
    [Symbol.dispose](): void;
    add(id: string, name: string, english: string, category: string, description: string, aliases: string): void;
    library(query: Uint16Array | number[], favorites: string[], history: string[], scope: string[] | null | undefined, category: string, categories: string[]): LibraryResults;
    constructor();
    rank(query: Uint16Array | number[], favorites: string[], recent: string[]): Uint32Array;
}

/**
 * The host passes registry IDs only. All markup, text, and SVG originate in the Rust registry.
 */
export function renderSharedCard(visible: string[], pinned: boolean, apple: boolean, search: boolean): string;

export function skeletonLayouts(): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_libraryresults_free: (a: number, b: number) => void;
    readonly __wbg_overviewgestures_free: (a: number, b: number) => void;
    readonly __wbg_toolsearchindex_free: (a: number, b: number) => void;
    readonly libraryresults_counts: (a: number) => [number, number];
    readonly libraryresults_grouped: (a: number) => number;
    readonly libraryresults_visible: (a: number) => [number, number];
    readonly overviewgestures_cancelSwipe: (a: number) => void;
    readonly overviewgestures_endSwipe: (a: number, b: number, c: number, d: number, e: number) => number;
    readonly overviewgestures_new: () => number;
    readonly overviewgestures_startSwipe: (a: number, b: number, c: number, d: number) => void;
    readonly overviewgestures_switched: (a: number, b: number) => void;
    readonly overviewgestures_wheel: (a: number, b: number, c: number, d: number, e: number, f: number) => number;
    readonly renderSharedCard: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly skeletonLayouts: () => [number, number];
    readonly toolsearchindex_add: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number) => void;
    readonly toolsearchindex_library: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number) => number;
    readonly toolsearchindex_new: () => number;
    readonly toolsearchindex_rank: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number];
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __externref_table_alloc: () => number;
    readonly __externref_drop_slice: (a: number, b: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
