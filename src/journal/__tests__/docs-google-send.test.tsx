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
async function openSend(sample = {}) {
    await h.open({ version: 4, sent: 2, ...sample });
    await h.click("Send");
    await h.wait(30);
}
const send = () => h.sent("POST", /google\/send$/);

it("lists what changes, what will be removed, and the words that go out", async () => {
    await h.open({ version: 4, sent: 2 });
    h.journal.state.changes = ["Prices: “$1,800” is now “$1,450”.", "New section: Next steps."];
    h.journal.state.removed = [
        { point_id: "a", author_label: "Maya", section: "Payment", old_text: "14 days", new_text: "<b>30 days</b>" },
        { point_id: "b", author_label: "Edited in Google Docs", section: null, old_text: null, new_text: "Hi" },
    ];
    let release: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => (release = resolve));
    h.before = async (_, path) => {
        if (path.includes("/feedback")) await slow;
    };
    await h.click("Send");
    await h.wait(30);
    expect(h.dialog()).toContain("Checking the Google Doc…");
    release();
    await h.wait(20);
    await h.wait(20);
    await h.wait(20);
    expect(h.dialog()).toContain("Send your text to Maya?");
    expect(h.dialog()).toContain("Same link. Maya sees the new version in the same Google Doc.");
    expect(h.dialog()).toContain(`Changes since ${h.day(2)}Prices: “$1,800” is now “$1,450”.New section: Next steps.`);
    expect(h.dialog()).toContain(
        "Maya’s edit in “Payment” isn’t in your text and will be removed: 14 days <b>30 days</b>",
    );
    expect(h.dialog()).toContain("An edit isn’t in your text and will be removed");
    expect(document.querySelector("[role=dialog] b")).toBeNull();

    await h.type('textarea[aria-label="Note to Maya"]', "Here is the new one");
    const button = () =>
        [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find(
            ({ textContent }) => textContent === "Send",
        )!;
    expect(button().disabled).toBe(true);
    await h.wait(430);
    expect(h.dialog()).toContain("The note appears in Google Docs as Studio (hello@studio.example)");
    await act(async () => button().click());
    await h.wait(5);
    expect(send()[0].body).toMatchObject({
        file_id: "g_1",
        version: 4,
        review_revision: 0,
        replies: [],
        note: "Here is the new one",
    });
    expect(send()[0].body.preview_sha256).toBeTruthy();
    expect(h.line()).toBe("Sending to Maya…");
    await h.finish();
    await h.finish();
    await h.wait(30);
    expect(h.line()).toBe("Maya has the latest version");
});

it("leaves the removed list out when nothing is removed", async () => {
    await openSend();
    expect(h.dialog()).not.toContain("Will be removed");
});

const press = async (label: string) => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")];
    const target = buttons.find(({ textContent }) => textContent === label);
    if (!target) throw new Error(`No ${label} in: ${h.dialog()}`);
    await act(async () => target.click());
    await h.wait(5);
};

it("opens the feedback instead when something hasn't been seen", async () => {
    await h.open({ version: 4, sent: 2 });
    h.journal.state.points = [h.journal.point("late", 1, { text: "Wait" })];
    h.journal.state.shown = null;
    h.journal.state.revision = 2;
    await h.click("Send");
    await h.wait(30);
    expect(h.dialog()).toContain("Maya’s feedback");
    expect(h.dialog()).toContain("Wait");
    expect(h.sent("POST", /seen$/)).toHaveLength(0);
    expect(send()).toHaveLength(0);
});

it("opens the feedback when the journal says it changed at the last moment", async () => {
    await openSend();
    h.before = (_, path) => {
        if (!path.endsWith("/send")) return;
        h.before = undefined;
        h.journal.state.points = [h.journal.point("late", 1, { text: "Wait" })];
        h.journal.state.shown = null;
        h.journal.state.revision = 2;
        return { status: 409, body: { error: "changed_since", review_revision: 2, op: null } };
    };
    await press("Send");
    await h.wait(30);
    expect(h.dialog()).toContain("Wait");
});

it("sends the draft and the reply that was looked at, in one tap", async () => {
    await h.open({ version: 5, sent: 2, feedback: true, prepared: true });
    await h.click("Send");
    await h.wait(30);
    // The agent's work is looked at first.
    expect(h.dialog()).toContain("A new version is ready");
    await press("Send with 1 reply");
    await h.wait(30);
    expect(h.dialog()).toContain("Yes, posters are included from the medium package.");
    expect(h.dialog()).toContain("Replies appear in Google Docs as Studio (hello@studio.example)");
    expect(send()).toHaveLength(0);
    await press("Send with 1 reply");
    expect(send()[0].body).toMatchObject({ version: 5, replies: [{ id: "draft-1", revision: 1 }], note: null });
    await h.finish();
    await h.wait(1100);
    await h.finish();
    expect(h.line()).toBe("Maya has the latest version");
});

it("keeps the note when only the version went out", async () => {
    await openSend();
    await h.type('textarea[aria-label="Note to Maya"]', "Hello");
    await h.wait(430);
    h.journal.state.endings.reply = {
        state: "failed",
        error: { code: "offline", retry_after_ms: null, email: null },
    };
    await press("Send");
    await h.finish();
    await h.wait(1100);
    await h.finish();
    const note = document.querySelector(".mn_Google_note")!;
    expect(note.textContent).toContain("The new version was sent. The note wasn’t sent.");
    const copy = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
    try {
        await h.click("Copy the note");
        expect(copy).toHaveBeenCalledWith("Hello");
    } finally {
        Reflect.deleteProperty(navigator, "clipboard");
    }
});

it("says it is checking while Google is slow, and doesn't offer the same send twice", async () => {
    await openSend();
    let release: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => (release = resolve));
    await press("Send");
    h.before = async (method, path) => {
        if (method === "GET" && path.endsWith("/google")) await slow;
    };
    await h.finish();
    await h.wait(1050);
    expect(h.line()).toBe("Checking the Google Doc…");
    expect(h.button("Send")).toBeUndefined();
    release();
    await h.wait(20);
    expect(h.line()).toBe("Maya has the latest version");
});

it("agrees a version, viewing only unless unticked", async () => {
    await h.open({ version: 4, sent: 4 });
    await h.click(more);
    await h.click("Mark as agreed");
    await h.wait(30);
    expect(h.dialog()).toContain("Mark as agreed?");
    expect(h.dialog()).toContain(
        `Matron keeps a PDF of your text from ${h.day(4)} and stops updating the Google Doc. Later changes get a new link.`,
    );
    const box = document.querySelector<HTMLInputElement>("input[type=checkbox]")!;
    expect(box.checked).toBe(true);
    expect(box.closest("label")!.textContent).toBe("Maya can only view it from now on");
    await press("Mark as agreed");
    expect(h.sent("POST", /agree$/)[0].body).toMatchObject({
        file_id: "g_1",
        version: 4,
        review_revision: 0,
        view_only: true,
    });
    expect(h.line()).toBe("Saving the agreed version…");
    await h.finish();
    await h.wait(20);
    expect(h.line()).toEqual(expect.stringMatching(/^Agreed .+ · PDF saved$/));
});

it("lists every version, and fetches the agreed PDF with the sign-in", async () => {
    await h.open({ version: 4, sent: 4, agreed: true });
    await h.click(/^Claude · /);
    await h.wait(20);
    const rows = [...document.querySelectorAll("[role=dialog] li")].map(({ textContent }) => textContent);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toContain("Agreed with Maya");
    expect(rows[2]).toMatch(/^Claude.*Sent to Maya · /);
    const saved: string[] = [];
    URL.createObjectURL = jest.fn(() => "blob:pdf");
    URL.revokeObjectURL = jest.fn();
    jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        saved.push(this.download);
    });
    h.before = (_, path) => (path.endsWith("/pdf") ? { status: 200, body: "pdf" } : undefined);
    await h.click(/^Download the agreed PDF of /);
    await h.wait(5);
    expect(saved).toEqual([expect.stringMatching(/^Spring launch proposal agreed \d{4}-\d\d-\d\d\.pdf$/)]);
});

it("sends without a list of changes when the journal gives none", async () => {
    await openSend();
    expect(h.dialog()).toContain("Send your text to Maya?");
    expect(h.dialog()).not.toContain("Changes since");
    expect(document.querySelectorAll("[role=dialog] ul")).toHaveLength(0);
    await press("Send");
    expect(send()).toHaveLength(1);
});

it("says in plain words why the journal won't agree", async () => {
    await h.open({ version: 4, sent: 4 });
    await h.click(more);
    await h.click("Mark as agreed");
    await h.wait(30);
    h.before = (_, path) =>
        path.endsWith("/agree") ? { status: 409, body: { error: "suggestions_pending" } } : undefined;
    await press("Mark as agreed");
    expect(h.dialog()).toContain("Accept or reject them there first");
    expect(h.dialog()).not.toContain("suggestions_pending");
});
