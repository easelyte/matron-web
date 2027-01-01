/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { act } from "react";
import { formatClockTime, formatShortDate } from "../date-format";
import { textTime, textTimes } from "../new/docs/google-words";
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
    ["the same version", { version: 2, sent: 2 }, /^Maya has the latest version$/, "Copy link"],
    ["a newer draft", { version: 4, sent: 2 }, /^Your text \d.*M, Maya’s copy \w+ \d+(, \d{4})?$/, "Send"],
    ["feedback", { version: 2, sent: 2, feedback: true }, /^Maya: 2 comments, 1 edit$/, "Review"],
    [
        "feedback and a newer draft",
        { version: 4, sent: 2, feedback: true },
        /^Maya replied, look at that firstYour text \d.*M, Maya’s copy \w+ \d+(, \d{4})?$/,
        "Review",
    ],
    ["an agreed version", { version: 4, sent: 4, agreed: true }, /^Agreed \d.*M · PDF saved$/, "Start a new draft"],
])("says one thing and offers one step for %s", async (_, sample, line, action) => {
    await h.open(sample);
    expect(h.line()).toMatch(line);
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
    expect(h.line()).toBe("2 people have the latest version");
    h.journal.state.file!.people = [];
    h.journal.state.file!.anyone = "reader";
    h.journal.state.revision++;
    await h.frame({ kind: "docs_google", op: "refresh" });
    await h.wait(5);
    expect(h.line()).toBe("Google Doc has the latest version");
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
    expect(menu()).toContain("Mark as agreedSend your text first. (off)");
});

it.each([
    ["unseen feedback", { feedback: true, version: 2 }, {}, "Look at the new feedback first."],
    ["unseen feedback and a newer draft", { feedback: true, version: 3 }, {}, "Look at the new feedback first."],
    ["words typed during a send", {}, { moved: true, shown: null, revision: 1 }, "Look at the new feedback first."],
    ["a send to repeat", {}, { moved: true, shown: 1, revision: 1 }, "Send the document once more first."],
    ["a failed check", {}, { checkError: "offline" }, "The Google Doc couldn’t be checked."],
    ["too much feedback", {}, { checkError: "feedback_too_large" }, "There’s too much feedback to check here."],
])("says why it can't be agreed: %s", async (_, sample, state, why) => {
    for (const plain of [false, true]) {
        await h.open({ version: 2, sent: 2, ...sample });
        Object.assign(h.journal.state, state, { plain });
        await h.frame({ kind: "docs_google", op: "refresh" });
        await h.wait(20);
        await h.click(more);
        expect(menu()).toContain(`Mark as agreed${why} (off)`);
        await act(async () => {
            document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
    }
});

it("says why it can't be agreed: an expired sign-in, and a change that isn't finished", async () => {
    await h.open({ version: 2, sent: 2 });
    h.journal.state.file!.account = { ...h.journal.state.file!.account, state: "needs_sign_in" };
    await h.frame({ kind: "docs_google", op: "refresh" });
    await h.wait(20);
    await h.click(more);
    expect(menu()).toContain("Mark as agreedReconnect Google first. (off)");
    await h.click("Stop sharing");
    await act(async () => h.inDialog("Stop sharing")!.click());
    await h.wait(20);
    await h.click(more);
    expect(menu()).toContain("Mark as agreedAnother change isn’t finished yet. (off)");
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
    expect(h.line()).toMatch(/^Your text .+, Maya’s copy .+Last checked /);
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
    // On to the draft, as "Edit first" does.
    expect(h.readings).toEqual([false]);
    expect(h.line()).toBeUndefined();
    await h.click("Share");
    await h.wait(20);
    expect(h.dialog()).toContain("Create and share");
});

it("says when somebody can still open it after stopping", async () => {
    await h.open({ sent: 2 });
    h.journal.state.endings.stop = { ...unknown, state: "partial", error: { ...unknown.error, code: "changed_since" } };
    await h.click(more);
    await h.click("Stop sharing");
    await h.click("Stop sharing");
    await h.finish();
    expect(h.text()).toContain("Someone can still open it, maybe through a shared Google folder.");
    expect(h.text()).not.toContain("Review the latest feedback first");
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
    h.before = (_, path) => {
        if (!path.endsWith("/resolve")) return;
        h.before = undefined;
        h.journal.state.log.push({ method: "POST", path, body: { lost: true } as never });
        throw new TypeError("Failed to fetch");
    };
    await h.click("It didn’t");
    await h.wait(5);
    expect(h.text()).toContain("Couldn’t save your answer. Try again.");
    // The answer stays as given: the other one could undo it.
    expect((h.button("It didn’t") as HTMLButtonElement).disabled).toBe(true);
    expect(h.button("It went through")).toBeUndefined();
    await h.click("Retry");
    expect(h.sent("POST", /resolve$/)[1].body).toMatchObject({ outcome: "did_not" });
    await h.wait(20);
    expect(h.text()).not.toContain("Google may have saved");
    expect(h.line()).toBe("Maya has the latest version");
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
    expect(h.line()).toBe("Maya has the latest version");
    Object.assign(h.journal.state, { revision: 2, moved: true, shown: null });
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 2 });
    await h.wait(20);
    const newer = h.line();
    expect(newer).toContain("Maya typed while the last version was being sent");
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
    expect(h.line()).toBe("Maya has the latest version");
    expect(h.button("Review")).toBeUndefined();
    await h.click(more);
    await h.click("See feedback");
    await h.wait(20);
    expect(h.dialog()).toContain("Can the medium package include the window posters?");
    expect(h.button("Reply")).toBeDefined();
});

it.each([
    ["suggestion", false, "Someone’s suggestions are still open in Google. Accept or reject them there first."],
    ["suggestion", true, "Someone’s suggestions are still open in Google. Accept or reject them there first."],
    ["edit", false, "The Google Doc isn’t the same as your text. Send it first."],
    ["edit", true, "Use or leave the edits first."],
] as const)("says why a version with an open %s can't be agreed yet (older journal: %s)", async (kind, plain, why) => {
    await h.open({ version: 2, sent: 2 });
    h.journal.state.plain = plain;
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

describe("feedback the owner was shown before", () => {
    const looked = async (sample = {}) => {
        await h.open({ version: 4, sent: 2, feedback: true, ...sample });
        const { state } = h.journal;
        state.points = state.points
            .filter(({ kind }) => kind === "comment")
            .map((point) => ({ ...point, state: "seen" as const }));
        // A send starts the count of what was shown again, whatever was read before.
        Object.assign(state, { shown: null });
        await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 1 });
        await h.wait(20);
    };

    it("isn't asked about again after a send", async () => {
        await looked();
        expect(h.line()).toMatch(/^Your text .+, Maya’s copy .+$/);
        await h.click(more);
        expect(menu()).toContain("See feedback");
        await act(async () => {
            document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        await h.click("Send");
        await h.wait(40);
        expect(h.sent("POST", /seen$/).map(({ body }) => body)).toMatchObject([{ point_ids: [], mark_all: false }]);
        expect(h.dialog()).toContain("Send your text to Maya?");
    });

    it("counts only what is new beside it", async () => {
        await looked();
        h.journal.state.points.push(h.journal.point("late", 1, { text: "Wait" }));
        await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 1 });
        await h.wait(20);
        expect(h.line()).toContain("look at that first");
        h.journal.state.version = 2;
        await h.render();
        expect(h.button("Review")).toBeDefined();
    });

    it.each(["changed_since", "incomplete"])("opens when the journal refuses to send past it (%s)", async (how) => {
        await looked();
        h.before = (_, path) =>
            !path.endsWith("/seen")
                ? undefined
                : how === "incomplete"
                  ? { status: 200, body: { shown_revision: null, seen_revision: 1 } }
                  : { status: 409, body: { error: "changed_since" } };
        await h.click("Send");
        await h.wait(40);
        expect(h.dialog()).toContain("Maya’s feedback");
    });
});

it.each([
    ["feedback_too_large", "There’s too much feedback to check here."],
    ["send_again_first", "Send the document once more first."],
    ["changed_since", "The Google Doc isn’t the same as your text. Send it first."],
    ["suggestions_pending", "Someone’s suggestions are still open in Google. Accept or reject them there first."],
])("says why the journal won't take an agreement: %s", async (code, why) => {
    await h.open({ version: 2, sent: 2 });
    h.before = (method, path) => {
        if (method !== "GET" || !path.endsWith("/google")) return;
        const answer = h.journal.answer(method, path, {})!;
        return { ...answer, body: { ...(answer.body as object), agree_blocked: code } };
    };
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 0 });
    await h.wait(20);
    await h.click(more);
    expect(menu()).toContain(`Mark as agreed${why} (off)`);
    // The one of these a tap here can settle, though nothing newer was drafted.
    if (code !== "changed_since") return expect(menu()).not.toContain("Send again");
    await h.click("Send again");
    await h.wait(30);
    expect(h.dialog()).toContain("Send your text to Maya?");
});

it("keeps Google history separate and omits the author for an older publication", async () => {
    await h.patch({ docsEditEnabled: true });
    const versions = [
        {
            version: 3,
            updated_at: Date.now(),
            updated_by: "recipient_agent",
            by_name: "Priya's agent",
            sent: [],
            agreed: [],
        },
        {
            version: 2,
            updated_at: Date.now(),
            updated_by: null,
            by_name: null,
            sent: [{ file_id: "g1", at: Date.now(), to: "Sam" }],
            agreed: [],
        },
    ];
    h.before = (method, path) =>
        method === "GET" && path.endsWith("/google/history") ? { status: 200, body: { versions } } : undefined;
    await h.open({ version: 3, sent: 3 });
    await h.click(more);
    await h.click("Google version history");
    expect(h.dialog()).toContain("Google version history");
    const rows = [...document.querySelectorAll(".mn_Google_history li")];
    expect(rows[0]?.textContent).toContain("Priya's agent");
    expect(rows[1]?.querySelector("small")?.textContent).not.toContain(" · ");
    expect(rows[1]?.textContent).toContain("Sent to Sam");
    expect(h.inDialog("Go back to this version")).toBeUndefined();
});

it("tells two texts apart as shortly as it can", () => {
    jest.useFakeTimers({ now: new Date(2026, 5, 10, 15, 10) });
    try {
        const at = (day: number, hour: number, minute = 0) => new Date(2026, 5, day, hour, minute).getTime();
        const today = at(10, 15, 10);
        expect(textTimes(today, at(8, 9))).toEqual([formatClockTime(today), formatShortDate(at(8, 9))]);
        expect(
            textTimes(at(8, 11), at(8, 9))?.every((time, index) =>
                time.includes(formatClockTime(at(8, 11 - 2 * index))),
            ),
        ).toBe(true);
        expect(textTimes(today, at(10, 15, 10))).toBeUndefined();
        expect(textTimes(today, undefined)).toBeUndefined();
        expect(textTime(new Date(2025, 11, 28).getTime())).toContain("2025");
    } finally {
        jest.useRealTimers();
    }
});

it("says which text is newer where the times can't be read", async () => {
    h.before = (_, path) => (path.endsWith("/history") ? { status: 503, body: {} } : undefined);
    await h.open({ version: 4, sent: 2 });
    expect(h.line()).toBe("Your text is newer than Maya’s copy");
});
