/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { JournalApi } from "../api";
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

async function openShare() {
    await h.click("Share");
    await h.wait(20);
}
async function fill(email = "maya@bloom.example") {
    await h.type('input[inputmode="email"]', email + " ");
}

it("stays out of the way until the journal offers it", async () => {
    await h.patch({ googleDocsEnabled: false });
    await h.open({ sent: 2 });
    expect(h.button("Share")).toBeUndefined();
    expect(h.line()).toBeUndefined();
    expect(h.journal.state.log).toEqual([]);
    expect(JournalApi.prototype.request).not.toHaveBeenCalled();
});

it("signs in, shares once and keeps the same window through to the link", async () => {
    await h.open({ connected: false });
    await openShare();
    expect(h.dialog()).toContain("Connect a Google account to share a copy from its Drive.");
    await h.click("Connect Google");
    expect(h.dialog()).toContain("Connecting Google…");
    await h.finish();
    const window = document.querySelector("[role=dialog]");
    // One format leaves nothing to choose.
    expect(h.dialog()).not.toContain("What to make");
    expect((h.button("Create and share") as HTMLButtonElement).disabled).toBe(true);

    await fill();
    await h.click("Create and share");
    expect(h.dialog()).toContain("Making the Google Doc…");
    await h.finish();
    expect(document.querySelector("[role=dialog]")).toBe(window);
    expect(h.dialog()).toContain("Google Doc from Studio");
    expect(h.dialog()).toContain("docs.google.com/document/d/1Bloom");
    expect(document.activeElement?.textContent).toBe("Done");
    expect(h.sent("POST", /google$/)).toHaveLength(1);
    expect(h.sent("POST", /google$/)[0].body).toMatchObject({
        version: 2,
        account_id: "acct_1",
        format: "doc",
        people: [{ email: "maya@bloom.example", role: "commenter" }],
        anyone: null,
        notify: true,
        message: null,
    });
    await h.click("Done");
    expect(h.line()).toBe("Maya has v2");
    expect(document.activeElement?.textContent).toBe("Share");
});

it("asks which company when the journal knows several", async () => {
    await h.open({ connected: false });
    h.journal.state.apps.push({ id: "atelier", company: "Atelier" });
    await openShare();
    expect((h.button("Connect Google") as HTMLButtonElement).disabled).toBe(true);
    const radio = document.querySelectorAll<HTMLInputElement>('input[name="google-company"]')[1];
    await h.wait();
    radio.click();
    await h.wait();
    await h.click("Connect Google");
    expect(h.sent("POST", /connect$/)[0].body).toMatchObject({ app_id: "atelier" });
});

it("only follows a sign-in link to Google", async () => {
    const { leaveForGoogle } = await import("../new/docs/google-return");
    leaveForGoogle("https://accounts.google.com.evil.example/o", "doc", "op_1");
    leaveForGoogle("javascript:alert(1)", "doc", "op_1");
    expect(sessionStorage.getItem("google-doc")).toBeNull();
});

it("adds a person, changes a role and removes someone, one confirmed change at a time", async () => {
    await h.open({ sent: 2 });
    await openShare();
    await h.type('input[aria-label="Add another person"]', "leo@bloom.example");
    await h.click("Share");
    // The button in the panel is also called Share: the window's own is the last one.
    if (!h.sent("PUT", /access$/).length) {
        const all = [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")];
        all.find((entry) => entry.textContent === "Share")!.click();
        await h.wait(5);
    }
    expect(h.dialog()).toContain("Adding leo@bloom.example…");
    // The rows stay as they are until Google confirms.
    expect(document.querySelectorAll(".mn_Google_person")).toHaveLength(1);
    await h.finish();
    expect(document.querySelectorAll(".mn_Google_person")).toHaveLength(2);
    expect(h.sent("PUT", /access$/)[0].body).toMatchObject({
        file_id: "g_1",
        notify: true,
        people: [
            { email: "maya@bloom.example", role: "commenter" },
            { email: "leo@bloom.example", role: "commenter" },
        ],
    });

    await h.click("leo@bloom.example: Can comment");
    await h.click("Can view");
    await h.finish();
    expect(h.sent("PUT", /access$/)[1].body).toMatchObject({
        notify: false,
        people: [{ role: "commenter" }, { email: "leo@bloom.example", role: "reader" }],
    });
    await h.click("leo@bloom.example: Can view");
    await h.click("Remove");
    await h.finish();
    expect(document.querySelectorAll(".mn_Google_person")).toHaveLength(1);
});

it("shows the list again when someone changed it on another device", async () => {
    await h.open({ sent: 2 });
    await openShare();
    h.before = (_, path) => {
        if (!path.endsWith("/access")) return;
        h.before = undefined;
        h.journal.state.file!.people.push({ email: "leo@bloom.example", role: "reader" });
        return { status: 409, body: { error: "changed_since" } };
    };
    await h.click("maya@bloom.example: Can comment");
    await h.click("Can edit");
    await h.wait(20);
    expect(h.dialog()).toContain("Who can open it changed on another device. This is the list now.");
    expect(document.querySelectorAll(".mn_Google_person")).toHaveLength(2);
    expect(h.button("maya@bloom.example: Can comment")).toBeDefined();
});

it("keeps a first share made while the connection dropped, and retries the same request", async () => {
    await h.open();
    await openShare();
    await fill();
    h.loseAnswer = /POST .*\/google$/;
    await h.click("Create and share");
    await h.wait(5);
    expect(h.dialog()).toContain("Google sharing is temporarily unavailable. Try again.");
    // Closing and opening again loses neither the tap nor its key.
    await h.click("Cancel");
    await openShare();
    await h.click("Retry");
    const [first, second] = h.sent("POST", /google$/);
    expect(second.body.request_id).toBe(first.body.request_id);
    await h.finish();
    expect(h.dialog()).toContain("Google Doc from Studio");
    expect(h.journal.state.ops.size).toBe(1);
});

it("shows a share still running when the window is closed and opened again", async () => {
    await h.open();
    await openShare();
    await fill();
    await h.click("Create and share");
    await h.click("Close");
    expect(h.line()).toBe("Making the Google Doc…");
    await openShare();
    expect(h.dialog()).toContain("Making the Google Doc…");
    expect((h.button("Create and share") as HTMLButtonElement).disabled).toBe(true);
    await h.finish();
    expect(h.dialog()).toContain("Google Doc from Studio");
});

it("says which address Google refused and offers another try", async () => {
    await h.open();
    h.journal.state.endings.create_and_share = {
        state: "partial",
        result: {
            published: true,
            not_added: [{ email: "leo@bloom.example", code: "recipient_refused" }],
            view_only_complete: null,
            external_people: null,
            posted_ids: [],
        },
    };
    await openShare();
    await fill("maya@bloom.example, leo@bloom.example");
    await h.click("Create and share");
    h.journal.settle();
    h.journal.state.file!.people = [{ email: "maya@bloom.example", role: "commenter" }];
    await h.wait(1050);
    expect(h.dialog()).toContain("Google couldn’t add leo@bloom.example.");
    await h.click("Try leo@bloom.example again");
    expect(h.sent("PUT", /access$/)[0].body).toMatchObject({
        people: [{ email: "maya@bloom.example" }, { email: "leo@bloom.example" }],
    });
});

it("never lets an older answer replace a newer one", async () => {
    await h.open({ sent: 2, version: 2 });
    let release: () => void = () => undefined;
    const old = h.journal.answer("GET", "/docs/doc/google");
    h.before = async (method, path) => {
        if (method !== "GET" || !path.endsWith("/google")) return;
        h.before = undefined;
        await new Promise<void>((resolve) => (release = resolve));
        return old;
    };
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 1 });
    h.journal.state.file!.people = [{ email: "leo@bloom.example", role: "reader" }];
    h.journal.state.revision = 5;
    await h.frame({ kind: "docs_google", op: "changed", doc_id: "doc", review_revision: 5 });
    release();
    await h.wait(20);
    expect(h.line()).toBe("Leo has v2");
});

it("asks to sign in again and names the company", async () => {
    await h.open({ sent: 2 });
    h.journal.state.file!.account.state = "needs_sign_in";
    h.journal.state.accounts[0].state = "needs_sign_in";
    await openShare();
    await h.wait(20);
    expect(h.dialog()).toContain("Google sign-in expired. Reconnect Studio.");
    const buttons = [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")];
    buttons.find((entry) => entry.textContent === "Reconnect Google")!.click();
    await h.wait(5);
    expect(h.sent("POST", /connect$/)[0].body).toMatchObject({ account_id: "acct_1", app_id: "studio" });
});

it("shows unused private copies as one quiet line", async () => {
    await h.open();
    h.journal.state.unused = [{ link: "https://docs.google.com/document/d/9Spare/edit" }];
    await openShare();
    expect(h.dialog()).toContain("Unused private copy in Google Drive: docs.google.com/document/d/9Spare");
});

it("asks what to make only when the journal offers more than one format", async () => {
    await h.open();
    h.journal.state.formats = ["slides", "doc", "drawing"];
    await h.frame({ kind: "docs_google", op: "refresh" });
    await openShare();
    const choice = [...document.querySelectorAll<HTMLButtonElement>('[aria-label="What to make"] button')];
    expect(choice.map(({ textContent }) => textContent)).toEqual(["Doc", "Slides"]);
    expect(h.button("Doc")?.getAttribute("aria-pressed")).toBe("true");
    await h.click("Slides");
    expect(h.button("Slides")?.getAttribute("aria-pressed")).toBe("true");
    await fill();
    await h.click("Create and share");
    expect(h.sent("POST", /google$/)[0].body).toMatchObject({ format: "slides" });
});
