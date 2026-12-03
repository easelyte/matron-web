export type Counts = Record<string, { colour: number; spacing: number }>;
export const SCAN_DIRS: string[];
export const SKIP_FILES: Set<string>;
export function countStyle(css: string): { colour: number; spacing: number };
export function countScript(source: string): { colour: number; spacing: number };
export function scan(root?: string): Counts;
export function compare(current: Counts, baseline: Counts): string[];
