/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { shellFiles } from "../../../scripts/pwa/shell-list.mjs";

const chunk = (...files: string[]): { files: Set<string>; auxiliaryFiles: Set<string> } => ({
    files: new Set(files.filter((file) => !file.endsWith(".woff2"))),
    auxiliaryFiles: new Set(files.filter((file) => file.endsWith(".woff2"))),
});

function compilation(): Parameters<typeof shellFiles>[0] {
    const groups = new Map([
        [
            "main",
            { chunks: [chunk("assets/main.0123abcd.js", "assets/main.0123abcd.js.map", "assets/main.4567cdef.css")] },
        ],
        // The viewer's chunk, and a vendor chunk split out of it.
        ["media-viewer", { chunks: [chunk("assets/media-viewer.89abcdef.js"), chunk("assets/231.01234567.js")] }],
        ["settings", { chunks: [chunk("assets/settings.fedcba98.js")] }],
    ]);
    return {
        entrypoints: new Map([["main", groups.get("main")!]]),
        namedChunkGroups: groups,
        assets: {
            "assets/inter-latin-400-normal.eca1e215.woff2": {},
            "assets/inter-latin-400-normal.2ea1079c.woff": {},
            "sw.js": {},
        },
    };
}

describe("shellFiles", () => {
    it("lists the page, the main entry, the fonts and the chunks fetched on first use", () => {
        expect(shellFiles(compilation(), ["media-viewer"])).toEqual([
            "./",
            "assets/231.01234567.js",
            "assets/inter-latin-400-normal.eca1e215.woff2",
            "assets/main.0123abcd.js",
            "assets/main.4567cdef.css",
            "assets/media-viewer.89abcdef.js",
        ]);
    });

    it("leaves out chunks preloaded at idle, which the worker caches as the page fetches them", () => {
        expect(shellFiles(compilation(), [])).not.toContain("assets/settings.fedcba98.js");
        expect(shellFiles(compilation(), [])).not.toContain("assets/media-viewer.89abcdef.js");
    });

    it("fails the build when a listed chunk does not exist", () => {
        expect(() => shellFiles(compilation(), ["media-viewr"])).toThrow('no chunk named "media-viewr"');
    });
});
