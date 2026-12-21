/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot } from "react-dom/client";
import { CheckIcon, SearchIcon } from "../icons";
import { KindGlyph, StatusGlyph } from "../new/primitives/primitives";
import { JumpGlyph, PlayGlyph, RoomsGlyph, SendGlyph, StopGlyph } from "../new/chats/ChatScreen";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test("shared icons keep current drawings and use proposal paths in the new look", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () =>
        root.render(
            <>
                <div data-look="current">
                    <CheckIcon />
                </div>
                <div data-look="new">
                    <CheckIcon />
                    <SearchIcon />
                </div>
            </>,
        ),
    );
    expect(host.querySelector('[data-look="current"] path')?.getAttribute("d")).toBe("m5 12 4 4 10-10");
    expect(host.querySelector('[data-look="new"] path')?.getAttribute("d")).toBe("M5.5 12.5l4.2 4.2 8.8-9.4");
    expect(host.querySelector('[data-look="new"] circle')?.getAttribute("r")).toBe("6");
    await act(async () => root.unmount());
    host.remove();
});

test("proposal ring glyphs, jump, playback and composer controls", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () =>
        root.render(
            <>
                <KindGlyph kind="question" />
                <StatusGlyph status="working" />
                <StatusGlyph status="done" />
                <JumpGlyph />
                <PlayGlyph />
                <SendGlyph />
                <StopGlyph />
            </>,
        ),
    );
    expect(host.querySelector(".mn_KindGlyph")?.getAttribute("viewBox")).toBe("-2 -2 20 20");
    expect(host.querySelector(".mn_KindGlyph circle")?.getAttribute("r")).toBe("6");
    expect(host.querySelector(".mn_StatusGlyph_working path")?.getAttribute("d")).toBe("M8 1.8A6.2 6.2 0 0 1 14.2 8");
    expect(host.querySelector(".mn_StatusGlyph_done circle")?.getAttribute("r")).toBe("6.2");
    expect([...host.querySelectorAll("path")].map((path) => path.getAttribute("d"))).toEqual(
        expect.arrayContaining([
            "M12 5v13M6.5 12.5L12 18l5.5-5.5",
            "M8 5.5l10 6.5-10 6.5z",
            "M12 19V6M6.5 11.5L12 6l5.5 5.5",
        ]),
    );
    expect(host.querySelector(".mn_StopGlyph rect")?.getAttribute("fill")).toBe("currentColor");
    await act(async () => root.unmount());
});

test("the agent-room glyph uses the prototype stroke and a two-way arrow inside the bubble", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    await act(async () => root.render(<RoomsGlyph />));
    const glyph = host.querySelector("svg")!;
    expect(glyph.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(glyph.getAttribute("stroke-width")).toBe("1.5");
    expect(glyph.getAttribute("stroke-linecap")).toBe("round");
    expect(glyph.getAttribute("stroke-linejoin")).toBe("round");
    expect(Array.from(glyph.querySelectorAll("path"), (path) => path.getAttribute("d"))).toEqual([
        "M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4 4v-4h-.5A2.5 2.5 0 0 1 5 12.5z",
        "M8.5 9.5h7m-5-2-2 2 2 2m3-4 2 2-2 2",
    ]);
    await act(async () => root.unmount());
});
