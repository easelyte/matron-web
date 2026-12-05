/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

interface ChunkLike {
    files: Iterable<string>;
    auxiliaryFiles: Iterable<string>;
}

interface ChunkGroupLike {
    chunks: Iterable<ChunkLike>;
}

export function shellFiles(
    compilation: {
        entrypoints: { get(name: string): ChunkGroupLike | undefined };
        namedChunkGroups: { get(name: string): ChunkGroupLike | undefined };
        assets: Record<string, unknown>;
    },
    onFirstUse: readonly string[],
): string[];
