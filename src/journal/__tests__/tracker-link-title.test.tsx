/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { ChatsLookContext, loadChatsSkin } from "../chats-look";
import { MarkdownBody, RichTextContext } from "../markdown";
import { TrackerLinkInfoContext, type TrackerLinkInfo, titleMatches } from "../tracker-link-title";
import type { NumberLookupOutcome } from "../types";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

beforeAll(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
    await act(async () => root?.unmount());
    root = undefined;
    container?.remove();
});

const OWN = `${window.location.origin}/u/alice`;

async function render(
    text: string,
    info?: TrackerLinkInfo,
    newLook = false,
    onTrackerLink = jest.fn(),
    richText = false,
): Promise<HTMLDivElement> {
    container = document.createElement("div");
    document.body.append(container);
    const skin = newLook ? await loadChatsSkin() : undefined;
    const body = <MarkdownBody text={text} label="msg" chatMessage onTrackerLink={onTrackerLink} />;
    await act(async () => {
        root = createRoot(container!);
        root.render(
            <ChatsLookContext.Provider value={skin}>
                <TrackerLinkInfoContext.Provider value={info}>
                    <RichTextContext.Provider value={richText}>{body}</RichTextContext.Provider>
                </TrackerLinkInfoContext.Provider>
            </ChatsLookContext.Provider>,
        );
    });
    // Let the lookups settle.
    await act(async () => {
        await Promise.resolve();
    });
    return container;
}

const found = (kind: "item" | "mission" | "milestone" | "project", title: string, num = 12): NumberLookupOutcome => ({
    status: "found",
    hit: { kind, id: `${kind}_${num}`, num, title },
});

function chip(view: HTMLElement): HTMLElement | null {
    return view.querySelector<HTMLElement>("a.mj_TrackerLink .mj_TrackerLinkTarget");
}

describe("tracker link titles", () => {
    it("shows the kind and title of a bare #N link's target", async () => {
        const info = jest.fn().mockResolvedValue(found("item", "Ship the release notes"));
        const view = await render(`See [#12](${OWN}/12).`, info);

        expect(info).toHaveBeenCalledWith("alice", 12);
        expect(chip(view)?.textContent).toBe("item · Ship the release notes");
    });

    it("shows no chip when the link already carries the right title", async () => {
        const info = jest.fn().mockResolvedValue(found("mission", "Ship the release notes"));
        const view = await render(`[#12 Ship the release…](${OWN}/12)`, info);

        expect(info).toHaveBeenCalledWith("alice", 12);
        expect(view.querySelector("a.mj_TrackerLink")?.textContent).toBe("#12 Ship the release…");
        expect(chip(view)).toBeNull();
    });

    it("keeps the chip on a label that names nothing, even when it starts the title", async () => {
        const info = jest.fn().mockResolvedValue(found("item", "Here is the release plan"));
        const view = await render(`[here](${OWN}/12) and [Here](${OWN}/12)`, info);

        const chips = view.querySelectorAll<HTMLElement>("a.mj_TrackerLink .mj_TrackerLinkTarget");
        expect(chips).toHaveLength(2);
        for (const c of chips) {
            expect(c.textContent).toBe("item · Here is the release plan");
        }
    });

    it("explains in the tooltip a link titled after another record with an address on the same site", async () => {
        const info = jest
            .fn()
            .mockResolvedValue(found("item", "Merge https://example.com/org/repo/pull/10 (live tracking fix)"));
        const view = await render(`[#12 Merge https://example.com/org/repo/pull/11 (search fix)](${OWN}/12)`, info);

        expect(chip(view)?.textContent).toContain("item · Merge https://example.com/org/repo/pull/10");
        expect(view.querySelector("a.mj_TrackerLink")?.getAttribute("title")).toContain("#12 is not");
    });

    it("keeps a link whose written title is not its target's plain, with the difference in the tooltip", async () => {
        const info = jest.fn().mockResolvedValue(found("item", "Office move to the new building"));
        const view = await render(`[#12 Merge: release notes export](${OWN}/12)`, info);

        expect(chip(view)?.textContent).toBe("item · Office move to the new building");
        expect(view.querySelector("a.mj_TrackerLink")?.getAttribute("title")).toContain("#12 is not");
    });

    it("treats a link whose text is its own URL as a bare link, not a wrong title", async () => {
        const info = jest.fn().mockResolvedValue(found("item", "Ship the release notes", 68));
        const view = await render(`The steps are on matron://item/68 and ${OWN}/68.`, info);

        const chips = view.querySelectorAll<HTMLElement>("a.mj_TrackerLink .mj_TrackerLinkTarget");
        expect(chips).toHaveLength(2);
        for (const c of chips) {
            expect(c.textContent).toBe("item · Ship the release notes");
        }
    });

    it('does not read a generic label like "click here" as a wrong title', async () => {
        const info = jest.fn().mockResolvedValue(found("item", "Ship the release notes"));
        const view = await render(`[click here](${OWN}/12) or [read more](${OWN}/12)`, info);

        for (const c of view.querySelectorAll<HTMLElement>("a.mj_TrackerLink .mj_TrackerLinkTarget")) {
            expect(c.textContent).toBe("item · Ship the release notes");
        }
    });

    it("keeps a link whose text names another number plain, even when the journal sends no title", async () => {
        const info = jest.fn().mockResolvedValue({ status: "found", hit: { kind: "item", id: "it_12", num: 12 } });
        const view = await render(`[#13](${OWN}/12)`, info);

        expect(chip(view)?.textContent).toBe("item");
        expect(view.querySelector("a.mj_TrackerLink")?.getAttribute("title")).toContain("#13 but goes to #12");
    });

    it("shows a number that does not exist as a quiet chip", async () => {
        const info = jest.fn().mockResolvedValue({ status: "none" });
        const view = await render(`[#99](${OWN}/99)`, info);

        expect(chip(view)?.textContent).toBe("not found");
    });

    it("shows nothing extra when the journal cannot be asked", async () => {
        const info = jest.fn().mockResolvedValue({ status: "failed" });
        const view = await render(`[#12](${OWN}/12)`, info);

        expect(view.querySelector("a.mj_TrackerLink")?.textContent).toBe("#12");
        expect(chip(view)).toBeNull();
    });

    it("reads the old matron:// links against the signed-in user", async () => {
        const info = jest.fn().mockResolvedValue(found("project", "Launch", 5));
        const view = await render("[#5](matron://project/5) and [#6](matron://item/6)", info);

        expect(info).toHaveBeenCalledWith(null, 5);
        expect(info).toHaveBeenCalledWith(null, 6);
        expect(chip(view)?.textContent).toBe("project · Launch");
    });

    it("reads another user's link against that user", async () => {
        const info = jest.fn().mockResolvedValue(found("milestone", "First draft", 3));
        await render(`[#3](${window.location.origin}/u/bob/3)`, info);
        expect(info).toHaveBeenCalledWith("bob", 3);
    });

    it("renders the plain link where no lookup is provided", async () => {
        const view = await render(`[#12](${OWN}/12)`);
        expect(view.querySelector("a.mj_TrackerLink")?.textContent).toBe("#12");
        expect(chip(view)).toBeNull();
    });
});

// Item comments are prose, not chat messages: no chatMessage prop, new look on.
async function renderComment(text: string, info: TrackerLinkInfo, newLook = true): Promise<HTMLDivElement> {
    container = document.createElement("div");
    document.body.append(container);
    const skin = newLook ? await loadChatsSkin() : undefined;
    await act(async () => {
        root = createRoot(container!);
        root.render(
            <ChatsLookContext.Provider value={skin}>
                <TrackerLinkInfoContext.Provider value={info}>
                    <RichTextContext.Provider value>
                        <MarkdownBody text={text} label="comment" onTrackerLink={jest.fn()} />
                    </RichTextContext.Provider>
                </TrackerLinkInfoContext.Provider>
            </ChatsLookContext.Provider>,
        );
    });
    await act(async () => {
        await Promise.resolve();
    });
    return container;
}

describe("references in an item comment", () => {
    const noWarning = (view: HTMLElement): void => {
        expect(view.querySelector(".mj_TrackerLinkTarget")).toBeNull();
        expect(view.textContent).not.toContain("⚠");
        expect(view.querySelector('[class*="mismatch"]')).toBeNull();
    };

    it("renders a link to a mission as one mission pill, with no repeated text and no warning", async () => {
        const info = jest.fn().mockResolvedValue(found("mission", "Viral patterns", 12));
        const view = await renderComment(`It belongs to [#12 Content radar](${OWN}/12).`, info);

        const links = view.querySelectorAll("a.mj_TrackerLink");
        expect(links).toHaveLength(1);
        expect(links[0].querySelectorAll('.mn_ItemRef[data-kind="mission"]')).toHaveLength(1);
        expect(links[0].textContent).toBe("#12 Viral patterns");
        expect(view.textContent).not.toContain("Content radar");
        noWarning(view);
    });

    it("renders a link to a milestone or project as its own pill", async () => {
        const info = jest
            .fn()
            .mockImplementation((_user: string | null, num: number) =>
                Promise.resolve(num === 3 ? found("milestone", "First draft", 3) : found("project", "Launch", 5)),
            );
        const view = await renderComment(`[#3](${OWN}/3) and [#5 Launch plan](${OWN}/5)`, info);

        expect(view.querySelectorAll('.mn_ItemRef[data-kind="milestone"]')).toHaveLength(1);
        expect(view.querySelectorAll('.mn_ItemRef[data-kind="project"]')).toHaveLength(1);
        noWarning(view);
    });

    it("renders an item link as the item pill, whatever its link text says", async () => {
        const info = jest.fn().mockResolvedValue(found("item", "Paint the gate"));
        const view = await renderComment(`[#12 Paint it](${OWN}/12)`, info);

        expect(view.querySelectorAll('.mn_ItemRef[data-kind="item"]')).toHaveLength(1);
        expect(view.querySelector("a")?.textContent).toBe("#12 Paint the gate");
        noWarning(view);
    });

    it("gives no red to a link title that differs from the record's, in the old look too", async () => {
        const info = jest.fn().mockResolvedValue(found("mission", "Viral patterns", 12));
        const view = await renderComment(`[#12 Content radar](${OWN}/12)`, info, false);

        expect(chip(view)?.textContent).toBe("mission · Viral patterns");
        expect(chip(view)?.classList.contains("mj_TrackerLinkTarget--mismatch")).toBe(false);
        expect(view.querySelector("a.mj_TrackerLink")?.getAttribute("title")).toContain('#12 is not "Content radar"');
        expect(view.textContent).not.toContain("⚠");
    });

    it("shows an unresolvable reference as a quiet chip: no red, no warning sign", async () => {
        const info = jest.fn().mockResolvedValue({ status: "none" });
        const view = await renderComment(`See [#99 Gone](${OWN}/99).`, info);

        expect(view.querySelector(".mn_ItemRef")).toBeNull();
        expect(view.querySelector("a")?.textContent).toBe("#99 Gonenot found");
        expect(chip(view)?.className).toBe("mj_TrackerLinkTarget");
        expect(view.textContent).not.toContain("⚠");
    });

    it.each(["item", "mission"])("keeps the link text and a quiet chip for an unknown matron://%s/99", async (kind) => {
        const info = jest.fn().mockResolvedValue({ status: "none" });
        const view = await renderComment(`See [Old radar notes](matron://${kind}/99).`, info);
        expect(view.querySelector(".mn_ItemRef")).toBeNull();
        expect(view.querySelector("a")?.textContent).toBe("Old radar notesnot found");
        expect(chip(view)?.className).toBe("mj_TrackerLinkTarget");
        expect(view.textContent).not.toContain("⚠");
    });

    it("keeps a descriptive label when the lookup fails or sends no title", async () => {
        for (const outcome of [
            { status: "failed" },
            { status: "found", hit: { kind: "mission", id: "m_12", num: 12 } },
        ]) {
            const view = await renderComment(
                "See [Content radar](matron://mission/12).",
                jest.fn().mockResolvedValue(outcome),
            );
            expect(view.querySelector(".mn_ItemRef")).toBeNull();
            expect(view.querySelector("a")?.textContent).toContain("Content radar");
            await act(async () => root?.unmount());
            container?.remove();
        }
    });

    it("renders an explicit matron://project link as a project pill", async () => {
        const info = jest.fn().mockResolvedValue(found("project", "Launch", 5));
        const view = await renderComment("See [Launch plan](matron://project/5).", info);
        expect(view.querySelectorAll('.mn_ItemRef[data-kind="project"]')).toHaveLength(1);
        expect(view.querySelector("a")?.textContent).toBe("#5 Launch");
    });

    it("names the record's kind in the pill link's accessible name", async () => {
        const info = jest.fn().mockResolvedValue(found("mission", "Release readiness"));
        const view = await renderComment(`[#12](${OWN}/12)`, info);
        expect(view.querySelector("a")?.getAttribute("aria-label")).toBe("mission #12 Release readiness");
    });
});

describe("inline item references", () => {
    it("combines own and web item references into one focusable link each", async () => {
        const open = jest.fn();
        const info = jest.fn().mockResolvedValue(found("item", "Paint the gate"));
        const view = await render(`[#12](matron://item/12) and [#12](${OWN}/12)`, info, true, open);
        const links = view.querySelectorAll<HTMLAnchorElement>("a");
        expect(links).toHaveLength(2);
        for (const link of links) {
            expect(link.textContent).toBe("#12 Paint the gate");
            expect(link.querySelectorAll(".mn_ItemRef")).toHaveLength(1);
            expect(link.querySelector(".mj_TrackerLinkTarget")).toBeNull();
            link.focus();
            expect(document.activeElement).toBe(link);
        }
        await act(async () => links[0].click());
        expect(open).toHaveBeenCalledWith("item", 12);
    });

    it.each([",", ".", ";", ":", "!", "?", ")", "]", "”", "’", '"', "'", "?!”,"])(
        "keeps adjacent closing punctuation %s outside the link and inside its run",
        async (punctuation) => {
            const info = jest.fn().mockResolvedValue(found("item", "Paint the gate"));
            const view = await render(
                `Before **[#12](matron://item/12)${punctuation} after** and [#12](${OWN}/12), end.`,
                info,
                true,
            );
            const runs = view.querySelectorAll(".mn_ItemRef_run");
            expect(runs).toHaveLength(2);
            expect(runs[0].parentElement?.tagName).toBe("STRONG");
            expect(runs[0].textContent).toBe(`#12 Paint the gate${punctuation}`);
            expect(runs[0].firstElementChild?.textContent).toBe("#12 Paint the gate");
            expect(runs[0].lastChild?.textContent).toBe(punctuation);
            expect(runs[0].nextSibling?.textContent).toBe(" after");
            expect(runs[1].lastChild?.textContent).toBe(",");
            expect(runs[1].nextSibling?.textContent).toBe(" end.");
        },
    );

    it.each([true, false])("keeps both brackets on a bullet item reference (chat skin: %s)", async (chatSkin) => {
        const info = jest.fn().mockResolvedValue(found("item", "Paint the gate"));
        const view = await render(
            "- Fix the compat layer ([#12](matron://item/12)) before Friday.",
            info,
            chatSkin,
            jest.fn(),
            true,
        );
        const run = view.querySelector("li .mn_ItemRef_run")!;
        expect(run).not.toBeNull();
        expect(run.firstChild?.textContent).toBe("(");
        expect(run.lastChild?.textContent).toBe(")");
        expect(run.querySelector("a")?.textContent).not.toContain("(");
        expect(run.previousSibling?.textContent).toBe("Fix the compat layer ");
        expect(run.nextSibling?.textContent).toBe(" before Friday.");
    });

    it("does not group separated punctuation or deep links that are not chips", async () => {
        const info = jest.fn().mockResolvedValue(found("item", "Paint the gate"));
        const view = await render("[#12](matron://item/12) , [#5](matron://project/5).", info, true);
        expect(view.querySelector(".mn_ItemRef_run")).toBeNull();
    });

    it("labels an untyped item URI as a mission when lookup resolves it", async () => {
        const info = jest.fn().mockResolvedValue(found("mission", "Release readiness"));
        const view = await render("[#12](matron://item/12)", info, true);
        expect(view.querySelector('[data-kind="mission"] svg')).not.toBeNull();
        expect(view.querySelector("a")?.textContent).toBe("#12 Release readiness");
    });

    it("keeps punctuation with the new mission and conversation chips", async () => {
        const info = jest.fn().mockResolvedValue(found("mission", "Release readiness"));
        const view = await render("([Release](matron://mission/12)) and [Daily desk](matron://convo/c2).", info, true);
        const runs = view.querySelectorAll(".mn_ItemRef_run");
        expect(runs).toHaveLength(2);
        expect(runs[0].textContent).toBe("(#12 Release readiness)");
        expect(runs[1].textContent).toBe("Daily desk.");
    });

    it.each([
        ["Ready " + "🧪".repeat(26), "Ready " + "🧪".repeat(26)],
        ["Ready " + "🧪".repeat(27), "Ready…"],
        ["unbroken".repeat(5), "…"],
    ])("caps the visible title %s by whole words", async (title, label) => {
        const info = jest.fn().mockResolvedValue(found("item", title));
        const view = await render("[#12](matron://item/12)", info, true);
        const pill = view.querySelector(".mn_ItemRef");
        expect(pill?.getAttribute("title")).toBe(title);
        expect(pill?.querySelector(".mn_ItemRef_title")?.textContent).toBe(label);
    });

    it("leaves legacy item reference punctuation unchanged", async () => {
        const view = await render("[#12](matron://item/12), next");
        expect(view.querySelector(".mn_ItemRef_run")).toBeNull();
        expect(view.querySelector("a")?.nextSibling?.textContent).toBe(", next");
    });

    it("keeps a number when an item title is unavailable", async () => {
        const view = await render("matron://item/12", jest.fn().mockResolvedValue({ status: "failed" }), true);
        expect(view.querySelector("a")?.textContent).toBe("matron://item/12");
        expect(view.querySelector(".mn_ItemRef")).toBeNull();
    });
});

describe("titleMatches", () => {
    it("accepts the title, a prefix of it, an abbreviation or a close paraphrase", () => {
        expect(titleMatches("Merge: release notes…", "Merge: release notes export for the launch")).toBe(true);
        expect(titleMatches("office-move item", "Office move to the new building: options")).toBe(true);
        expect(titleMatches("CAFÉ menu", "Cafe menu update")).toBe(true);
    });

    it("refuses a title about something else, and an empty one", () => {
        expect(titleMatches("the new merge question", "Office move to the new building")).toBe(false);
        expect(titleMatches("here", "Merge: release notes export")).toBe(false);
        expect(titleMatches("", "Merge")).toBe(false);
    });

    it("compares an address in a title as one whole word", () => {
        const actual = "Merge https://example.com/org/repo/pull/10 (live tracking fix)";
        expect(titleMatches("Merge https://example.com/org/repo/pull/11 (search fix)", actual)).toBe(false);
        expect(titleMatches("Merge https://example.com/org/repo/pull/1", actual)).toBe(false);
        expect(titleMatches("https://example.com/org/repo/pull/10", "Merge https://example.com/org/repo/pull/11")).toBe(
            false,
        );
        expect(titleMatches(actual, actual)).toBe(true);
        expect(titleMatches("Merge https://example.com/org/repo/pull/10", actual)).toBe(true);
        expect(titleMatches("Merge https://example.com/org/repo/pu…", actual)).toBe(true);
        expect(titleMatches("Merge (live tracking fix)", actual)).toBe(true);
        // Every other word the same: the address alone tells them apart.
        expect(titleMatches("Merge https://example.com/org/repo/pull/11 (live tracking fix)", actual)).toBe(false);
        expect(titleMatches("Fix https://example.com/Files/A", "Fix https://example.com/Files/a")).toBe(false);
        expect(titleMatches("Fix https://example.com/item(1) docs", "Fix https://example.com/item(2) docs")).toBe(
            false,
        );
        expect(titleMatches("Fix [https://example.com/a]", "Fix https://example.com/a")).toBe(true);
        // An address cut short inside wrapping punctuation is still cut short.
        expect(
            titleMatches(
                "Merge (https://example.com/org/repo/pull/1...)",
                "Merge https://example.com/org/repo/pull/10",
            ),
        ).toBe(true);
        expect(
            titleMatches(
                "Merge https://example.com/org/repo/pull/1..., then ship",
                "Merge https://example.com/org/repo/pull/10 then ship",
            ),
        ).toBe(true);
        expect(titleMatches("Fix (see https://example.com/a)", "Fix: see https://example.com/a")).toBe(true);
    });
});
