/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/**
 * The offline shell list (ShellListPlugin in webpack.config.mjs): the page ("./"), the main
 * entry's files, the woff2 fonts and the files of each chunk named in `onFirstUse`, sorted. Those
 * are chunks fetched the first time they are needed rather than at idle (`deferred` with
 * idlePreload false, in src/journal/lazy.tsx). The worker caches any bundle the page fetches,
 * but such a chunk is fetched only once someone opens it, so without this an installed app that
 * went offline could not open it unless it had been opened since the last deploy.
 */
export function shellFiles(compilation, onFirstUse) {
    const files = new Set(["./"]);
    const addGroup = (group) => {
        for (const chunk of group.chunks)
            for (const file of [...chunk.files, ...chunk.auxiliaryFiles]) if (!file.endsWith(".map")) files.add(file);
    };
    addGroup(compilation.entrypoints.get("main"));
    for (const name of onFirstUse) {
        const group = compilation.namedChunkGroups.get(name);
        // A renamed or removed chunk must not drop out of the shell unnoticed.
        if (!group) throw new Error(`ShellListPlugin: no chunk named "${name}"`);
        addGroup(group);
    }
    // The stylesheet's fonts are emitted as separate assets, not entry files.
    for (const name of Object.keys(compilation.assets)) if (name.endsWith(".woff2")) files.add(name);
    return [...files].sort();
}
