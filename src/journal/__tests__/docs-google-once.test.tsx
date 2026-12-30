/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { act } from "react";
import { googleHarness, googleTestSetup, type GoogleHarness } from "./docs-google-harness";

/* One tap makes one change in Google, about what was on screen when it was made. */

let h: GoogleHarness;
beforeEach(() => {
    googleTestSetup();
    h = googleHarness();
});
afterEach(async () => {
    await h.close();
    jest.restoreAllMocks();
});
const more = "More Google sharing options";
const movedText = "The document changed, so nothing was done. Look at it and try again.";
const settle = async () => {
    for (let turn = 0; turn < 3; turn++) await h.wait(20);
};
const changed = async () => {
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 0 });
    await settle();
};
const inDialog = (label: string) => h.inDialog(label);
const press = (label: string) => h.press(label);
const writes = () => h.journal.state.log.filter(({ method, path }) => method !== "GET" && !/seen$|preview$/.test(path));
async function openMenu(item: string) {
    await h.click(more);
    await h.click(item);
    await settle();
}

describe("a confirmation left open while the document changes elsewhere", () => {
    const confirmations = {
        "Stop sharing": async () => {
            await h.open({ version: 4, sent: 4 });
            await openMenu("Stop sharing");
        },
        "Mark as agreed": async () => {
            await h.open({ version: 4, sent: 4 });
            await openMenu("Mark as agreed");
        },
        "Send v4": async () => {
            await h.open({ version: 4, sent: 2 });
            await h.click("Send v4");
            await settle();
        },
    };
    const changes = {
        "another Google Doc": () => {
            const { state } = h.journal;
            state.file = { ...state.file!, file_id: "g_2", link: "https://docs.google.com/document/d/2Bloom" };
        },
        "other people": () => {
            const { state } = h.journal;
            state.file = { ...state.file!, people: [{ email: "leo@bloom.example", role: "reader" }] };
        },
    };
    it.each(
        Object.keys(confirmations).flatMap((name) => Object.keys(changes).map((change) => [name, change] as const)),
    )("closes %s for %s, says so, and sends nothing", async (name, change) => {
        await confirmations[name as keyof typeof confirmations]();
        expect(inDialog(name)!.disabled).toBe(false);
        changes[change as keyof typeof changes]();
        await changed();
        expect(document.querySelector("[role=dialog]")).toBeNull();
        expect(h.text()).toContain(movedText);
        expect(writes()).toHaveLength(0);
        await h.click("Dismiss");
        expect(h.text()).not.toContain(movedText);
    });

    it("closes it for a newer draft too", async () => {
        await confirmations["Send v4"]();
        h.journal.state.version = 5;
        await changed();
        expect(document.querySelector("[role=dialog]")).toBeNull();
        expect(h.text()).toContain(movedText);
        expect(writes()).toHaveLength(0);
    });

    it("closes the menu a person would be removed from", async () => {
        await h.open({ sent: 2 });
        await openMenu("Change who can open it");
        await h.click("maya@bloom.example: Can comment");
        expect(h.button("Remove")).toBeDefined();
        h.journal.state.file!.people = [
            { email: "leo@bloom.example", role: "reader" },
            { email: "maya@bloom.example", role: "commenter" },
        ];
        await changed();
        expect(h.button("Remove")).toBeUndefined();
        expect(h.dialog()).toContain(movedText);
        expect(h.dialog()).toContain("leo@bloom.example");
        expect(writes()).toHaveLength(0);
    });

    it("asks again before stopping an earlier Google Doc that changed", async () => {
        await h.open({ version: 4, sent: 4 });
        const { state } = h.journal;
        state.older = [{ ...state.file!, file_id: "g_a", copied_version: 2 }];
        await changed();
        await openMenu("Change who can open it");
        await h.click("Stop sharing the Google Doc with v2");
        state.older = [{ ...state.older[0], people: [{ email: "leo@bloom.example", role: "reader" }] }];
        await changed();
        expect(h.dialog()).toContain(movedText);
        await h.click("Stop sharing the Google Doc with v2");
        expect(h.dialog()).toContain("Leo will lose access to the earlier Google Doc.");
        expect(writes()).toHaveLength(0);
    });
});

describe("a tap whose answer was lost", () => {
    const taps: Record<string, { path: RegExp; method?: string; button: string; make: () => Promise<void> }> = {
        reply: {
            path: /google\/reply$/,
            button: "Send reply",
            make: async () => {
                await h.open({ version: 4, sent: 2, feedback: true });
                await h.click("Review");
                await settle();
                const point = [...document.querySelectorAll(".mn_Google_point")].find(({ textContent }) =>
                    textContent!.includes("window posters"),
                )!;
                const reply = [...point.querySelectorAll("button")].find(({ textContent }) => textContent === "Reply")!;
                await act(async () => reply.click());
                await h.type(".mn_Google_draft textarea", "Yes");
                await h.wait(420);
            },
        },
        create: {
            path: /google$/,
            button: "Create and share",
            make: async () => {
                await h.open();
                await h.click("Share");
                await settle();
                await h.type('input[inputmode="email"]', "maya@bloom.example ");
            },
        },
        connect: {
            path: /connect$/,
            button: "Connect Google",
            make: async () => {
                await h.open({ connected: false });
                await h.click("Share");
                await settle();
            },
        },
        access: {
            path: /access$/,
            method: "PUT",
            button: "Share",
            make: async () => {
                await h.open({ sent: 2 });
                await openMenu("Change who can open it");
                await h.type('input[aria-label="Add another person"]', "leo@bloom.example");
            },
        },
    };
    // Lost on the way there, or on the way back after the journal took it.
    const losses = Object.keys(taps).flatMap((name) => [
        [name, "there"],
        [name, "back"],
    ]);
    it.each(losses)("offers only the same request again: %s, lost on the way %s", async (name, way) => {
        const { path, method = "POST", button, make } = taps[name];
        await make();
        const bodies: unknown[] = [];
        h.before = (verb, address, { body }) => {
            if (verb !== method || !path.test(address)) return;
            bodies.push(body);
            if (way === "there" && bodies.length === 1) throw new TypeError("Failed to fetch");
        };
        if (way === "back") h.loseAnswer = new RegExp(`${method} .*${path.source}`);
        await press(button);
        expect(bodies).toHaveLength(1);
        expect(inDialog("Retry")).toBeDefined();
        expect(inDialog("Dismiss")).toBeUndefined();
        expect(inDialog(button)!.disabled).toBe(true);
        await press(button);
        expect(bodies).toHaveLength(1);
        await press("Retry");
        expect(bodies).toHaveLength(2);
        expect(bodies[1]).toEqual(bodies[0]);
        await h.finish();
        expect(h.journal.state.ops.size).toBe(1);
        expect(inDialog("Retry")).toBeUndefined();
    });

    it("keeps a lost send in its window, and on the line once that is closed", async () => {
        await h.open({ version: 4, sent: 2 });
        await h.click("Send v4");
        await settle();
        await h.type('textarea[aria-label="Note to Maya"]', "Hello");
        await h.wait(430);
        const lose = () => (h.loseAnswer = /google\/send$/);
        lose();
        await press("Send v4");
        expect(inDialog("Send v4")).toBeUndefined();
        expect(document.querySelector<HTMLTextAreaElement>("[role=dialog] textarea")!.disabled).toBe(true);
        lose();
        await press("Retry");
        expect(inDialog("Retry")!.disabled).toBe(false);
        await press("Cancel");
        expect(h.button("Dismiss")).toBeUndefined();
        expect((h.button("Send v4") as HTMLButtonElement).disabled).toBe(true);
        await h.click(more);
        expect((h.button("Stop sharing") as HTMLButtonElement).disabled).toBe(true);
        expect((h.button(/^Mark as agreed/) as HTMLButtonElement).disabled).toBe(true);
        await h.click("Retry");
        const [first, second, third] = h.sent("POST", /google\/send$/);
        expect(first.body).toMatchObject({ note: "Hello", version: 4 });
        expect(second.body).toEqual(first.body);
        expect(third.body).toEqual(first.body);
        await h.finish();
        await h.wait(1100);
        expect(h.journal.state.file!.copied_version).toBe(4);
    });

    it("stops with the same request, though the document has changed since", async () => {
        await h.open({ version: 4, sent: 4 });
        await openMenu("Stop sharing");
        h.loseAnswer = /DELETE/;
        await press("Stop sharing");
        h.journal.state.file!.people = [];
        await changed();
        expect(h.text()).not.toContain(movedText);
        await press("Retry");
        const [first, second] = h.sent("DELETE", /google$/);
        expect(second.body).toEqual(first.body);
        expect(document.querySelector("[role=dialog]")).toBeNull();
    });
});

describe("Mark as agreed", () => {
    const box = () => document.querySelector<HTMLInputElement>("[role=dialog] input[type=checkbox]")!;
    beforeEach(async () => {
        await h.open({ version: 4, sent: 4 });
    });

    it("keeps the choice that was sent on screen while its answer is lost", async () => {
        await openMenu("Mark as agreed");
        await act(async () => box().click());
        expect(box().checked).toBe(false);
        h.loseAnswer = /agree$/;
        await press("Mark as agreed");
        expect(box().disabled).toBe(true);
        await act(async () => box().click());
        expect(box().checked).toBe(false);
        expect(inDialog("Mark as agreed")).toBeUndefined();
        await press("Retry");
        const [first, second] = h.sent("POST", /agree$/);
        expect(first.body).toMatchObject({ view_only: false });
        expect(second.body).toEqual(first.body);
    });

    it("reads the feedback again after a failed read, and agrees nothing by itself", async () => {
        h.before = (method, path) => {
            if (method !== "GET" || !path.includes("/feedback?")) return;
            throw new TypeError("Failed to fetch");
        };
        await openMenu("Mark as agreed");
        expect(inDialog("Mark as agreed")!.disabled).toBe(true);
        h.before = undefined;
        await press("Retry");
        await settle();
        expect(h.sent("GET", /\/feedback$/).length).toBeGreaterThan(0);
        expect(h.sent("POST", /agree$/)).toHaveLength(0);
        await press("Mark as agreed");
        expect(h.sent("POST", /agree$/)).toHaveLength(1);
    });
});

it("sends the receipt again with its own key when that is what was lost", async () => {
    await h.open({ version: 4, sent: 2 });
    h.loseAnswer = /seen$/;
    await h.click("Send v4");
    await settle();
    expect(inDialog("Send v4")!.disabled).toBe(true);
    await press("Retry");
    await settle();
    const [first, second] = h.sent("POST", /seen$/);
    expect(second.body).toEqual(first.body);
    expect(h.sent("POST", /seen$/)).toHaveLength(2);
    expect(inDialog("Send v4")!.disabled).toBe(false);
});
