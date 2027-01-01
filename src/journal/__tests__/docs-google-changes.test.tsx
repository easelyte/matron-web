/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { googleHarness, googleTestSetup, type GoogleHarness } from "./docs-google-harness";

/* What moved behind the owner's back: another device, an earlier Google Doc, typing during a send. */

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
const settle = async () => {
    for (let turn = 0; turn < 4; turn++) await h.wait(15);
};

it("sends the list the window showed, so a change made elsewhere isn't undone", async () => {
    await h.open({ sent: 2 });
    await h.click(more);
    await h.click("Change who can open it");
    await settle();
    // Removed on another device; this window hasn't heard yet.
    h.journal.state.file!.people = [{ email: "leo@bloom.example", role: "reader" }];
    await h.click("maya@bloom.example: Can comment");
    await h.click("Can edit");
    await settle();
    expect(h.sent("PUT", /access$/)[0].body).toMatchObject({
        people: [{ email: "maya@bloom.example", role: "writer" }],
        shown: { people: [{ email: "maya@bloom.example", role: "commenter" }], anyone: null },
    });
    expect(h.dialog()).toContain("Who can open it changed on another device. This is the list now.");
    expect(h.dialog()).toContain("leo@bloom.example");
    expect(h.dialog()).not.toContain("maya@bloom.example");
});

it("lists earlier Google Docs that are still open, and stops the one that was chosen", async () => {
    await h.open({ version: 4, sent: 4 });
    const { state } = h.journal;
    const old = { ...state.file!, copied_version: 1 };
    state.older = [
        { ...old, file_id: "g_a", link: "https://docs.google.com/document/d/a" },
        { ...old, file_id: "g_b", people: [], anyone: "reader", copied_version: 2 },
    ];
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 1 });
    await h.click(more);
    await h.click("Change who can open it");
    await settle();
    expect(h.dialog()).toContain(`Maya can still open an earlier Google Doc from ${h.day(1)}`);
    expect(h.dialog()).toContain(`Anyone with the link can still open an earlier Google Doc from ${h.day(2)}`);
    await h.click(`Stop sharing the Google Doc from ${h.day(2)}`);
    expect(h.dialog()).toContain("People with the link will lose access to the earlier Google Doc.");
    expect(h.sent("DELETE", /google$/)).toHaveLength(0);
    await h.click(`Stop sharing the Google Doc from ${h.day(2)}`);
    await h.finish();
    expect(h.sent("DELETE", /google$/)[0].body).toMatchObject({ file_id: "g_b" });
    expect(h.dialog()).not.toContain(`from ${h.day(2)}`);
    expect(h.dialog()).toContain(`from ${h.day(1)}`);
    expect(h.dialog()).toContain("maya@bloom.example");
});

it("asks the owner to look, even at an empty batch, before a document typed in during a send goes out again", async () => {
    await h.open({ version: 4, sent: 4 });
    Object.assign(h.journal.state, { moved: true, shown: null });
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 1 });
    await settle();
    expect(h.line()).toBe("Maya typed while the last version was being sentLook at that first");
    await h.click(more);
    expect((h.button(/^Mark as agreed/) as HTMLButtonElement).disabled).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    await h.click("Review");
    await settle();
    expect(h.text()).toContain("Look at it and mark it as seen. Then send once more.");
    expect(h.sent("POST", /seen$/)).toHaveLength(0);
    await h.click("Mark all as seen");
    await settle();
    expect(h.sent("POST", /seen$/)[0].body).toMatchObject({ mark_all: true });
    expect(h.line()).toBe("Maya typed while the last version was being sentSend it once more");
    await h.click("Send");
    await settle();
    expect(h.dialog()).toContain("Send your text to Maya?");
});

it("opens the feedback, and marks nothing, when such a batch is sent from elsewhere unseen", async () => {
    await h.open({ version: 4, sent: 2 });
    Object.assign(h.journal.state, { moved: true, shown: null });
    // The line is a moment behind.
    await h.click("Send");
    await settle();
    expect(h.text()).toContain("Look at it and mark it as seen.");
    expect(h.sent("POST", /seen$/)).toHaveLength(0);
    expect(h.sent("POST", /send$/)).toHaveLength(0);
});

it("says so when an agreement needs one more send", async () => {
    await h.open({ version: 4, sent: 4 });
    await h.click(more);
    await h.click("Mark as agreed");
    await settle();
    h.journal.state.moved = true;
    const buttons = [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")];
    buttons.find(({ textContent }) => textContent === "Mark as agreed")!.click();
    await settle();
    expect(h.dialog()).toContain("Send the document once more, then agree.");
});

it("shows changes it can't compare, spaces, and words that held hidden characters", async () => {
    await h.open({ version: 2, sent: 2 });
    const { state, point } = h.journal;
    const edit = { kind: "edit" as const, author_label: "Edited in Google Docs", thread_id: null };
    state.points = [
        point("vague", 5, {
            ...edit,
            text: "The document changed while it was being sent.",
            google_url: "https://docs.google.com/document/d/1Bloom",
        }),
        point("trap", 5, { ...edit, text: "Another change.", google_url: "https://elsewhere.example/x" }),
        point("space", 4, { ...edit, old_text: "", new_text: "  ", can_use: true }),
        point("hidden", 3, { ...edit, old_text: "2 March", new_text: "9 March", hidden_removed: true }),
        point("said", 2, { text: "Fine", hidden_removed: true }),
    ];
    state.shown = null;
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 1 });
    await h.click("Review");
    await settle();
    const card = (id: string) => document.querySelector<HTMLElement>(`[data-seen$=":${id}"]`)!;
    expect(card("vague").textContent).toContain("The document changed while it was being sent.");
    expect(card("vague").querySelector("a")?.getAttribute("href")).toBe("https://docs.google.com/document/d/1Bloom");
    expect(card("vague").textContent).not.toContain("Ask the agent");
    expect(card("trap").querySelector("a")).toBeNull();
    expect(card("space").querySelector("ins")?.textContent).toBe("  ");
    expect(card("space").textContent).toContain("Only spaces changed");
    expect(card("hidden").textContent).toContain("Hidden characters were removed. Ask the agent to work this in.");
    expect(card("hidden").textContent).not.toContain("Use it");
    expect(card("said").textContent).toContain("Hidden characters were removed");
});

it("says that typing during the last send will be removed", async () => {
    await h.open({ version: 4, sent: 2 });
    h.journal.state.removed = [
        { point_id: "a", author_label: "Edited in Google Docs", section: null, old_text: null, new_text: null },
    ];
    await h.click("Send");
    await settle();
    expect(h.dialog()).toContain("What was typed in Google Docs during the last send will be removed");
});
