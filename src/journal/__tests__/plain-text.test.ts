/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { rowPreviewText, snippetText } from "../plain-text";

describe("snippetText (sidebar previews)", () => {
    it("reads as prose: bold, code, links and headings lose their markers", () => {
        expect(snippetText("**P1 — BRIDGE_DOWN** Operator bridge service not responding")).toBe(
            "P1 — BRIDGE_DOWN Operator bridge service not responding",
        );
        expect(snippetText("**TECH & AI BRIEF — 2026-09-23 (cont.)** [Opus 5.5](https://x.test/o) ships")).toBe(
            "TECH & AI BRIEF — 2026-09-23 (cont.) Opus 5.5 ships",
        );
        expect(snippetText("🔧 `sed -n 1,60p app/core/paths.py | grep -n`")).toBe(
            "🔧 sed -n 1,60p app/core/paths.py | grep -n",
        );
        expect(snippetText("# Heading first")).toBe("Heading first");
    });

    it("drops a mid-line heading and the unclosed marker a 120-char cut leaves behind", () => {
        expect(snippetText("Pushed. Session closed. ## Session summary **Do")).toBe(
            "Pushed. Session closed. Session summary Do",
        );
        expect(snippetText("ran `pnpm te")).toBe("ran pnpm te");
    });

    it("keeps what is not markup: issue hashes, snake_case, plain text", () => {
        expect(snippetText(`Needs you — task #${147} and #${785}`)).toBe(`Needs you — task #${147} and #${785}`);
        expect(snippetText("keep BRIDGE_DOWN and snake_case_names")).toBe("keep BRIDGE_DOWN and snake_case_names");
        expect(snippetText("Restarted nginx; error rate steady at 0.02%")).toBe(
            "Restarted nginx; error rate steady at 0.02%",
        );
        expect(snippetText("")).toBe("");
    });
});

describe("Markdown list previews", () => {
    it.each([
        ["**bold** and *italic*", "bold and italic"],
        ["_italic_ and __strong__ snake_case_name", "italic and strong snake_case_name"],
        ["`box_a` and ~~old~~", "box_a and old"],
        ["[notes](https://example.com) ![diagram](https://example.com/a.png)", "notes diagram"],
        ["# Heading\n> - first\n  2. second\n+ third", "Heading first second third"],
        ["**_nested_ [link](https://example.com/a(b))**", "nested link"],
        ["<b>hello</b> (https://example.com) 👋", "hello 👋"],
        ["**long**\n".repeat(10000), "long ".repeat(10000).trim()],
    ])("flattens case %#", (source, expected) => {
        expect(snippetText(source)).toBe(expected);
    });
});

describe("rowPreviewText (list rows)", () => {
    it.each([
        [
            "↪️ Your assistant will see this after its current step.",
            "Your assistant will see this after its current step.",
        ],
        ["⏳ Waiting. Your assistant is busy.", "Waiting. Your assistant is busy."],
        ["📌 New task #12: Review the notes", "New task #12: Review the notes"],
        ["🗜️ **Compacting** this chat", "Compacting this chat"],
        ["✅🎉 Done", "Done"],
        ["👩🏽‍💻 At the desk", "At the desk"],
        ["🇫🇷 Paris notes", "Paris notes"],
        ["The notes are ready 🎉 for review", "The notes are ready 🎉 for review"],
        ["2 of 3 done", "2 of 3 done"],
        ["#12 is next", "#12 is next"],
        ["© Example notes", "© Example notes"],
        ["👍", "👍"],
        ["1️⃣ Review the notes", "Review the notes"],
        ["↔\uFE0E Sync the notes", "↔\uFE0E Sync the notes"],
        [
            "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}",
            "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}",
        ],
        ["", ""],
    ])("reads %j as %j", (source, expected) => {
        expect(rowPreviewText(source)).toBe(expected);
    });
});
