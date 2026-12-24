/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new For you look against the live tracker: consent answers, what the row menu may do,
 * the inbox's loading and error states, focus and search across layouts, and style rules that
 * must reach the elements they name.
 */

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import postcss, { type Rule } from "postcss";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { MatronJournalClient } from "../client";
import { reloadLooks, setLook } from "../look";
import { fixtureScreen, fixtureTrackerItem, type FixtureItems, type FixtureState } from "../new/for-you/fixtures";
import { ForYouScreen, rowMenuItems, type ForYouScreenProps } from "../new/for-you/ForYouScreen";
import { fromTrackerItem, rowButton, toRow, type ForYouItem } from "../new/for-you/model";
import { TrackerPane } from "../tracker/TrackerPane";
import type { ClientState, TrackerItem } from "../types";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DIR = "test/fixtures/design/for-you";
const ITEMS: FixtureItems = JSON.parse(readFileSync(`${DIR}/items.json`, "utf8"));
const state = (name: string): FixtureState => JSON.parse(readFileSync(`${DIR}/state-${name}.json`, "utf8"));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
    window.localStorage.clear();
    reloadLooks({ fresh: true });
});

/** A live consent request (fixture item 101), with fields overridden. */
function consent(overrides: Partial<TrackerItem> = {}): TrackerItem {
    return { ...fixtureTrackerItem(ITEMS, 101)!.item, ...overrides };
}

function menuLabels(item: ForYouItem): string[] {
    return rowMenuItems(item, toRow(item, 0), () => {}).map((entry) => entry.label);
}

describe("consent rows use the item's own answers", () => {
    it("shows the item's affirmative answer, not a fixed Approve", () => {
        const item = fromTrackerItem(consent({ actions: ["Accept", "Decline"] }));
        expect(rowButton(item)).toEqual({ label: "Accept", variant: "filled" });
        expect(menuLabels(item)[0]).toBe("Decline");
    });

    it("shows no row button when the answers are not all one-tap ones", () => {
        const item = fromTrackerItem(consent({ actions: ["Accept", "Pick a box", "Decline"] }));
        expect(rowButton(item)).toBeNull();
        expect(menuLabels(item)).not.toContain("Decline");
    });

    it("shows no answer on a consent request that does not wait on the user", () => {
        const item = fromTrackerItem(consent({ awaiting: "agent" }));
        expect(item.open).toBe(true);
        expect(rowButton(item)).toBeNull();
        expect(menuLabels(item)).not.toContain("Decline");
    });

    it("keeps Approve on the design fixtures' approvals", () => {
        const screen = fixtureScreen(ITEMS, state("list"));
        const approval = screen.items.find((item) => item.num === 101)!;
        expect(rowButton(approval)).toEqual({ label: "Approve", variant: "filled" });
    });
});

describe("the row menu", () => {
    it("offers no close on a pending consent request, which stays open on the journal", () => {
        const labels = menuLabels(fromTrackerItem(consent()));
        expect(labels).not.toContain("Mark done");
        expect(labels).not.toContain("Dismiss");
        expect(labels).toEqual(["Decline", "Open in detail", "Copy link"]);
    });

    it("answers nothing from the menu when the answer needs the detail (step-up or multi-select)", () => {
        const step = fromTrackerItem({ ...fixtureTrackerItem(ITEMS, 106)!.item, step_up: true });
        expect(step.needsDetail).toBe(true);
        expect(menuLabels(step)).not.toContain("Split it out");
        expect(menuLabels(step)).toContain("Open in detail");
    });
});

describe("the inbox's own state in the new look", () => {
    function renderPane(patch: Partial<ClientState>): void {
        setLook("for-you", "new");
        const client = new MatronJournalClient();
        const snapshot = client.getSnapshot();
        Object.assign(snapshot, { trackerView: { view: "inbox", selectedItemId: null }, ...patch });
        jest.spyOn(client, "loadInbox").mockResolvedValue(undefined as never);
        jest.spyOn(client, "loadMissions").mockResolvedValue(undefined as never);
        act(() => root.render(<TrackerPane client={client} state={client.getSnapshot()} />));
    }

    it("says it is loading, not that nothing needs you, before the inbox arrives", () => {
        renderPane({ inboxItems: undefined });
        expect(container.querySelector(".mn_FyEmpty_title")?.textContent).toBe("Loading…");
        expect(container.textContent).not.toContain("Nothing needs you");
    });

    it("offers a retry when the first load failed", () => {
        renderPane({ inboxItems: undefined, inboxError: "offline" } as Partial<ClientState>);
        expect(container.querySelector(".mn_FyEmpty_title")?.textContent).toBe("Couldn't load the inbox");
        expect(container.querySelector(".mn_FyEmpty button")?.textContent).toBe("Try again");
    });

    it("says a failed refresh may be out of date, and that a partial inbox is partial", () => {
        renderPane({ inboxItems: [], inboxError: "offline", inboxTruncated: true } as Partial<ClientState>);
        const notices = [...container.querySelectorAll(".mn_FyNotice")].map((n) => n.textContent);
        expect(notices.some((text) => text?.startsWith("Couldn't refresh the inbox"))).toBe(true);
        expect(notices.some((text) => text?.startsWith("Showing a partial inbox"))).toBe(true);
    });
});

describe("search across layouts", () => {
    function renderScreen(props: Partial<ForYouScreenProps> = {}): void {
        const screen = fixtureScreen(ITEMS, state("list"));
        act(() =>
            root.render(
                <ForYouScreen
                    items={screen.items}
                    now={screen.now}
                    onOpen={jest.fn()}
                    onAnswer={jest.fn()}
                    onMenu={jest.fn()}
                    {...props}
                />,
            ),
        );
    }

    it("focuses the field when the phone's search button opens it", () => {
        renderScreen();
        act(() => container.querySelector<HTMLButtonElement>(".mn_FySearchToggle")!.click());
        expect(document.activeElement).toBe(container.querySelector(".mn_FySearch input"));
    });

    it("keeps the field shown (with its Cancel) while a typed query filters the list", () => {
        renderScreen();
        const input = container.querySelector<HTMLInputElement>(".mn_FySearch input")!;
        act(() => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
            setter.call(input, "overnight");
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(container.querySelector(".mn_FySearch")!.getAttribute("data-open")).toBe("true");
    });
});

/* ---------- Style rules that must reach what they name ---------- */

const NEW_DIR = "src/journal/new";

function sources(dir: string, ext: RegExp): string[] {
    return readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && ext.test(entry.name))
        .map((entry) => path.join(entry.parentPath, entry.name));
}

/** Ids, classes and attributes count as (0,1,0); elements as (0,0,1). Enough to compare plain selectors. */
function specificity(selector: string): number {
    const ids = (selector.match(/#[\w-]+/g) ?? []).length;
    const classes = (selector.match(/\.[\w-]+|\[[^\]]+\]|:(?!:|not|is|where)[\w-]+/g) ?? []).length;
    const elements = (selector.replace(/\[[^\]]+\]|[.#:][\w-]+/g, " ").match(/(^|[\s>+~])[a-z][\w-]*/gi) ?? []).length;
    return ids * 10000 + classes * 100 + elements;
}

function rules(file: string): Rule[] {
    const found: Rule[] = [];
    postcss.parse(readFileSync(file, "utf8")).walkRules((rule) => void found.push(rule));
    return found;
}

describe("new-look style rules", () => {
    it("centres the For you count badge in the narrow header", () => {
        const badgeRule = rules(`${NEW_DIR}/for-you/for-you.pcss`).find(
            (rule) => rule.selector === '[data-look="new"] .mn_FyHeader > .mn_CountBadge',
        );
        expect(badgeRule?.parent).toMatchObject({ name: "container", params: "fy (max-width: 700px)" });
        expect(badgeRule?.nodes).toContainEqual(expect.objectContaining({ prop: "align-self", value: "center" }));
    });

    it("tints each status pill in its own colour, winning over the needs-you pill rule (FD-2)", () => {
        const all = rules(`${NEW_DIR}/for-you/item-detail.pcss`);
        const base = all.flatMap((r) => r.selectors).find((s) => /\.mj_TrackerStatusPill$/.test(s))!;
        for (const [status, token] of [
            ["working", "--matron-status-working"],
            ["open", "--matron-status-working"],
            ["done", "--matron-status-done"],
        ]) {
            const own = all.filter((r) => r.selectors.some((s) => s.endsWith(`[data-status="${status}"]`)));
            expect(own.length).toBeGreaterThan(0);
            const tint = own.flatMap((r) => r.nodes).find((n) => n.type === "decl" && n.prop === "--mn-fy-pill");
            expect(tint && tint.type === "decl" ? tint.value : "").toBe(`var(${token})`);
            const best = Math.max(...own.flatMap((r) => r.selectors).map(specificity));
            expect(best).toBeGreaterThan(specificity(base));
        }
    });

    it("names only classes that the app renders", () => {
        const tsx = [...sources("src/journal", /\.tsx?$/)].map((f) => readFileSync(f, "utf8")).join("\n");
        const missing = new Set<string>();
        for (const file of sources(NEW_DIR, /\.pcss$/)) {
            for (const rule of rules(file)) {
                for (const name of rule.selector.match(/\.(m[jn]_[\w]+)/g) ?? []) {
                    const cls = name.slice(1);
                    // Classes built from a prefix in the source (mn_KindGlyph_${kind}) count when the prefix is there.
                    const prefixed = cls.replace(/_[a-z]+$/, "_");
                    if (!tsx.includes(cls) && !tsx.includes(`${prefixed}\${`)) missing.add(cls);
                }
            }
        }
        expect([...missing]).toEqual([]);
    });

    it("gives the reply field no resize grip, over the shared textarea rule that adds one", () => {
        const decls = rules(`${NEW_DIR}/composer.pcss`)
            .filter((r) => r.selectors.some((s) => s.endsWith("textarea.mj_ComposerInput_input")))
            .flatMap((r) => r.nodes)
            .filter((n) => n.type === "decl" && n.prop === "resize");
        expect(decls.map((d) => (d.type === "decl" ? d.value : ""))).toEqual(["none"]);
    });

    it("loads no global font face from the new look's modules", () => {
        const imports = sources(NEW_DIR, /\.tsx?$/).flatMap(
            (file) => readFileSync(file, "utf8").match(/^import\s+"@fontsource\/[^"]+";/gm) ?? [],
        );
        expect(imports).toEqual([]);
    });
});

describe("the new look's item detail header on a phone", () => {
    it("hides the kind word on a phone and exposes its label on the glyph", () => {
        setLook("for-you", "new");
        const client = new MatronJournalClient();
        const opened = fixtureTrackerItem(ITEMS, 106)!;
        Object.assign(client.getSnapshot(), {
            inboxItems: [opened.item],
            trackerView: { view: "inbox", selectedItemId: 106 },
            trackerItem: { item: opened.item, comments: opened.comments },
        });
        jest.spyOn(client, "loadInbox").mockResolvedValue(undefined as never);
        jest.spyOn(client, "loadItem").mockResolvedValue(undefined as never);
        act(() => root.render(<TrackerPane client={client} state={client.getSnapshot()} />));
        const head = container.querySelector(".mn_FyDetail .mj_TrackerItemHead_kind")!;
        expect(head.textContent).toBe("#106 · Question");
        const kindWord = head.querySelector(".mj_TrackerItemHead_kindWord");
        expect(kindWord?.textContent).toBe(" · Question");
        expect(kindWord?.getAttribute("aria-hidden")).toBe("true");
        expect(head.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Question");

        let hidden = false;
        postcss.parse(readFileSync(`${NEW_DIR}/for-you/item-detail.pcss`, "utf8")).walkAtRules("container", (at) => {
            if (!/fy \(max-width: 700px\)/.test(at.params)) return;
            at.walkRules((rule) => {
                if (!rule.selectors.some((sel) => sel.endsWith(".mn_FyDetail .mj_TrackerItemHead_kindWord"))) return;
                hidden = rule.nodes.some(
                    (node) => node.type === "decl" && node.prop === "display" && node.value === "none",
                );
            });
        });
        expect(hidden).toBe(true);
    });
});

describe("the new look's item detail order", () => {
    it("places every block of the detail with an order of its own, so none jumps above the title", () => {
        setLook("for-you", "new");
        const client = new MatronJournalClient();
        const opened = fixtureTrackerItem(ITEMS, 101)!;
        Object.assign(client.getSnapshot(), {
            inboxItems: [opened.item],
            trackerView: { view: "inbox", selectedItemId: 101 },
            trackerItem: {
                item: {
                    ...opened.item,
                    handover: { state: "offered", to_convo_title: "box-b session", expires_at: Date.now() + 3_600_000 },
                },
                comments: opened.comments,
            },
        });
        jest.spyOn(client, "loadInbox").mockResolvedValue(undefined as never);
        jest.spyOn(client, "loadItem").mockResolvedValue(undefined as never);
        act(() => root.render(<TrackerPane client={client} state={client.getSnapshot()} />));
        const ordered = new Map<string, number>();
        for (const rule of rules(`${NEW_DIR}/for-you/item-detail.pcss`)) {
            const order = rule.nodes.find((n) => n.type === "decl" && n.prop === "order");
            if (!order || order.type !== "decl") continue;
            for (const sel of rule.selectors) {
                const last = /\.([\w]+)$/.exec(sel)?.[1];
                if (last) ordered.set(last, Number(order.value));
            }
        }
        const scroll = container.querySelector(".mn_FyDetail .mj_TrackerDetail_scroll")!;
        expect(scroll).not.toBeNull();
        expect(scroll.querySelector(":scope > .mj_TrackerHandover")).not.toBeNull();
        const children = [...scroll.children].map((child) => [...child.classList]);
        const unplaced = children.filter((classes) => !classes.some((c) => ordered.has(c)));
        expect(unplaced.map((c) => c.join("."))).toEqual([]);
    });
});
