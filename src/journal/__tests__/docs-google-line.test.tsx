/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { act } from "react";
import { googleHarness, googleTestSetup, type GoogleHarness } from "./docs-google-harness";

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
const menu = () =>
    [...document.querySelectorAll<HTMLButtonElement>("[role=menu] button")].map(
        ({ textContent, disabled }) => textContent + (disabled ? " (off)" : ""),
    );
const unknown = { state: "claimed" as const, error: { code: "outcome_unknown", retry_after_ms: null, email: null } };

it.each([
    ["the same version", { version: 2, sent: 2 }, "Maya has v2", "Copy link"],
    ["a newer draft", { version: 4, sent: 2 }, "Maya has v2, you’re on v4", "Send v4"],
    ["feedback", { version: 2, sent: 2, feedback: true }, "Maya: 2 comments, 1 edit", "Review"],
    [
        "feedback and a newer draft",
        { version: 4, sent: 2, feedback: true },
        "Maya replied, look at that firstYou’re on v4, Maya has v2",
        "Review",
    ],
    ["an agreed version", { version: 4, sent: 4, agreed: true }, "Agreed at v4 · PDF saved", "Start a new draft"],
])("says one thing and offers one step for %s", async (_, sample, line, action) => {
    await h.open(sample);
    expect(h.line()).toBe(line);
    expect(document.querySelector(".mn_Google_row .mn_DocsAction")?.textContent).toBe(action);
});

it("names several people, or the link when nobody was invited", async () => {
    await h.open({
        sent: 2,
        people: [
            { email: "maya@bloom.example", role: "commenter" },
            { email: "leo@bloom.example", role: "reader" },
        ],
    });
    expect(h.line()).toBe("2 people have v2");
    h.journal.state.file!.people = [];
    h.journal.state.file!.anyone = "reader";
    h.journal.state.revision++;
    await h.frame({ kind: "docs_google", op: "refresh" });
    await h.wait(5);
    expect(h.line()).toBe("Google Doc has v2");
});

it("has the four steps in the menu, and only lets a settled version be agreed", async () => {
    await h.open({ version: 2, sent: 2 });
    await h.click(more);
    expect(menu()).toEqual(["Open in Google Docs", "Change who can open it", "Mark as agreed", "Stop sharing"]);
    await act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.activeElement?.getAttribute("aria-label")).toBe(more);
    h.journal.state.version = 3;
    await h.render();
    await h.click(more);
    expect(menu()).toContain("Mark as agreed (off)");
});

it("keeps only open and stop once a version is agreed", async () => {
    await h.open({ version: 4, sent: 4, agreed: true });
    await h.click(more);
    expect(menu()).toEqual(["Open in Google Docs", "Stop sharing"]);
});

it("stops sharing after a confirmation, and puts the ordinary Share back", async () => {
    await h.open({ sent: 2 });
    await h.click(more);
    await h.click("Stop sharing");
    expect(h.dialog()).toContain("Stop sharing with Maya?");
    expect(h.dialog()).toContain("Maya will lose access to the Google Doc.");
    expect(h.sent("DELETE", /google$/)).toHaveLength(0);
    await h.click("Stop sharing");
    expect(h.sent("DELETE", /google$/)[0].body).toMatchObject({ file_id: "g_1" });
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(h.line()).toBe("Stopping…");
    await h.finish();
    expect(h.line()).toBeUndefined();
    expect(h.button("Share")).toBeDefined();
});

it("retries a stop whose answer was lost as the same request", async () => {
    await h.open({ sent: 2 });
    await h.click(more);
    await h.click("Stop sharing");
    h.loseAnswer = /DELETE/;
    await h.click("Stop sharing");
    expect(h.dialog()).toContain("Google sharing is temporarily unavailable. Try again.");
    await h.click("Cancel");
    expect(document.querySelector(".mn_Google_note")?.textContent).toContain("Try again.");
    await h.click("Retry");
    const [first, second] = h.sent("DELETE", /google$/);
    expect(second.body.request_id).toBe(first.body.request_id);
    await h.finish();
    expect(h.line()).toBeUndefined();
});

it.each([
    ["file_deleted", "This Google Doc was deleted. Stop sharing to start a new round.", "Stop sharing"],
    ["access_removed", "Access changed in Google. Check who can open it.", "Check access"],
    ["unsafe_update", "Matron can’t update this link safely.", "Start a new copy"],
    ["feedback_too_large", "There’s too much feedback to show here. Open the Google Doc to read it.", undefined],
    ["offline", "Google sharing is temporarily unavailable. Try again.", undefined],
])("keeps the last known version and offers a way on after %s", async (code, words, fix) => {
    await h.open({ version: 4, sent: 2 });
    h.journal.state.checkError = code;
    await h.frame({ kind: "docs_google", op: "refresh" });
    await h.wait(5);
    expect(h.line()).toMatch(/^Maya has v2, you’re on v4Last checked /);
    const note = document.querySelector(".mn_Google_note")!;
    expect(note.textContent).toContain(words);
    if (fix) expect([...note.querySelectorAll("button")].map(({ textContent }) => textContent)).toContain(fix);
});

it("explains a new copy before it stops the current link", async () => {
    await h.open({ version: 4, sent: 2 });
    h.journal.state.checkError = "unsafe_update";
    await h.frame({ kind: "docs_google", op: "refresh" });
    await h.wait(5);
    await h.click("Start a new copy");
    expect(h.dialog()).toContain("A new copy has a new link. Feedback stays on this Google Doc.");
    expect(h.sent("DELETE", /google$/)).toHaveLength(0);
    await h.click("Stop sharing");
    h.journal.state.checkError = null;
    await h.finish();
    expect(h.dialog()).toContain("Who can open it");
    await h.type('input[inputmode="email"]', "maya@bloom.example ");
    await h.click("Create and share");
    expect(h.sent("POST", /copy$/)[0].body).toMatchObject({ mode: "new", previous_file_id: "g_1", version: 4 });
});

it("starts a new round from an agreed version with a new link", async () => {
    await h.open({ version: 4, sent: 4, agreed: true });
    h.loseAnswer = /new-draft/;
    await h.click("Start a new draft");
    await h.wait(5);
    await h.click("Retry");
    const [first, second] = h.sent("POST", /new-draft$/);
    expect(second.body).toEqual(first.body);
    expect(first.body).toMatchObject({ file_id: "g_1", base_version: 4 });
    await h.wait(20);
    // On to the draft, as "Edit v5 first" does.
    expect(h.readings).toEqual([false]);
    expect(h.line()).toBeUndefined();
    await h.click("Share");
    await h.wait(20);
    expect(h.dialog()).toContain("Create and share");
});

it("lets the owner say how an unconfirmed change ended", async () => {
    await h.open({ sent: 2 });
    h.journal.state.endings.stop = unknown;
    await h.click(more);
    await h.click("Stop sharing");
    await h.click("Stop sharing");
    await h.finish();
    const note = document.querySelector(".mn_Google_note")!;
    expect(note.textContent).toContain("Google may have saved the change. Check the same link before trying again.");
    expect(h.button("Open the link")?.getAttribute("href")).toBe("https://docs.google.com/document/d/1Bloom");
    h.loseAnswer = /resolve/;
    await h.click("It didn’t");
    await h.wait(5);
    expect(h.text()).toContain("Couldn’t save your answer. Try again.");
    await h.click("It didn’t");
    const [first, second] = h.sent("POST", /resolve$/);
    expect(first.body).toMatchObject({ outcome: "did_not" });
    expect(second.body.request_id).toBe(first.body.request_id);
    await h.wait(20);
    expect(h.text()).not.toContain("Google may have saved");
    expect(h.line()).toBe("Maya has v2");
});

it("offers only a fresh start for an unconfirmed first share", async () => {
    await h.open();
    h.journal.state.endings.create_and_share = unknown;
    await h.click("Share");
    await h.wait(20);
    await h.type('input[inputmode="email"]', "maya@bloom.example ");
    await h.click("Create and share");
    await h.finish();
    expect(h.dialog()).toContain("Google may have saved the change.");
    expect(h.button("It went through")).toBeUndefined();
    expect((h.button("Create and share") as HTMLButtonElement).disabled).toBe(true);
    await h.click("Start again");
    expect(h.sent("POST", /resolve$/)[0].body).toMatchObject({ outcome: "start_again" });
    await h.wait(20);
    delete h.journal.state.endings.create_and_share;
    await h.click("Create and share");
    const [first, second] = h.sent("POST", /google$/);
    expect(second.body.request_id).not.toBe(first.body.request_id);
});

it("finds a change made before this page loaded", async () => {
    await h.open({ sent: 2 });
    h.journal.state.endings.stop = "stay";
    h.journal.answer("DELETE", "/docs/doc/google", { request_id: "elsewhere", file_id: "g_1" });
    await h.frame({ kind: "docs_google", op: "refresh" });
    await h.wait(5);
    expect(h.line()).toBe("Stopping…");
});

it("forgets everything when the journal stops offering it", async () => {
    await h.open({ sent: 2 });
    await h.click("Share");
    await h.wait(20);
    await h.patch({ googleDocsEnabled: false });
    await h.render();
    expect(h.line()).toBeUndefined();
    expect(document.querySelector("[role=dialog]")).toBeNull();
    const asked = h.journal.state.log.length;
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await h.wait(20);
    expect(h.journal.state.log).toHaveLength(asked);
});

it("keeps the newer state when an older answer arrives late", async () => {
    await h.open({ version: 2, sent: 2 });
    const path = "/docs/doc/google";
    const old = JSON.parse(JSON.stringify(h.journal.answer("GET", path, {})));
    expect(h.line()).toBe("Maya has v2");
    Object.assign(h.journal.state, { revision: 2, moved: true, shown: null });
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 2 });
    await h.wait(20);
    const newer = h.line();
    expect(newer).toContain("Maya typed while v2 was being sent");
    let late = 0;
    h.before = (method, address) => (method === "GET" && address === path ? (late++, old) : undefined);
    await h.frame({ kind: "docs_google", op: "refresh" });
    await h.wait(20);
    expect(late).toBe(1);
    expect(h.line()).toBe(newer);
});

it("sends one request for two quick taps", async () => {
    await h.open({ version: 2, sent: 2 });
    await h.click("More Google sharing options");
    await h.click("Stop sharing");
    const stop = [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find(
        ({ textContent }) => textContent === "Stop sharing",
    )!;
    await act(async () => {
        stop.click();
        stop.click();
    });
    await h.wait(20);
    expect(h.sent("DELETE", /google$/)).toHaveLength(1);
});

it("keeps a way back to feedback that was looked at", async () => {
    await h.open({ version: 2, sent: 2, feedback: true });
    Object.assign(h.journal.state, { shown: 1 });
    h.journal.state.points = h.journal.state.points.map((point) => ({ ...point, state: "seen" }));
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 1 });
    await h.wait(20);
    expect(h.line()).toBe("Maya has v2");
    expect(h.button("Review")).toBeUndefined();
    await h.click(more);
    await h.click("See feedback");
    await h.wait(20);
    expect(h.dialog()).toContain("Can the medium package include the window posters?");
    expect(h.button("Reply")).toBeDefined();
});

it.each([
    ["suggestion", "Accept or reject the suggestions in Google Docs first."],
    ["edit", "Use or leave the edits first."],
] as const)("says why a version with an open %s can't be agreed yet", async (kind, why) => {
    await h.open({ version: 2, sent: 2 });
    const { state, point } = h.journal;
    Object.assign(state, { revision: 1, shown: 1, points: [point("p", 1, { kind, text: "x", state: "seen" })] });
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 1 });
    await h.wait(20);
    await h.click(more);
    const item = [...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find(({ textContent }) =>
        textContent!.startsWith("Mark as agreed"),
    )!;
    expect(item.textContent).toBe("Mark as agreed" + why);
    expect(item.disabled).toBe(true);
    state.points = [];
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 1 });
    await h.wait(20);
    expect((h.button("Mark as agreed") as HTMLButtonElement).disabled).toBe(false);
});
