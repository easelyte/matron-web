/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * FY-9's mission chip in the new look's style sheet: on the meta line at every list width, a step
 * after the meta, with no width cap, and an ellipsis only where its room ends. Geometry is measured
 * in a browser by the design harness; this guards the rules that produce it.
 */

import { readFileSync } from "node:fs";
import postcss, { type AtRule, type Declaration, type Rule } from "postcss";
import { fromTrackerItem, toRow } from "../new/for-you/model";

const SHEET = "src/journal/new/for-you/for-you-row.pcss";
const root = postcss.parse(readFileSync(SHEET, "utf8"));

function declsFor(selector: string, { inContainer = false } = {}): Record<string, string> {
    const out: Record<string, string> = {};
    root.walkRules((rule: Rule) => {
        const contained = rule.parent?.type === "atrule" && (rule.parent as AtRule).name === "container";
        if (contained !== inContainer || !rule.selectors.includes(selector)) return;
        rule.walkDecls((decl: Declaration) => void (out[decl.prop] = decl.value));
    });
    return out;
}

const CHIP = '[data-look="new"] .mn_FyRow_mission';

describe("the For you mission chip (FY-9)", () => {
    it("shows at every list width: never hidden, and no container query decides it", () => {
        expect(declsFor(CHIP).display).not.toBe("none");
        expect(declsFor(CHIP, { inContainer: true })).toEqual({});
    });

    it("has no fixed width cap and is not pushed to the far end", () => {
        const chip = declsFor(CHIP);
        expect(chip["max-width"]).toBeUndefined();
        expect(chip["margin-left"]).not.toBe("auto");
    });

    it("sits 10 after the meta (space-5), shrinking with an ellipsis while the meta keeps its width", () => {
        const chip = declsFor(CHIP);
        // The meta's parts are 10 apart, the mission chip included, so it needs no margin of its own.
        expect(chip["margin-left"]).toBeUndefined();
        expect(declsFor('[data-look="new"] .mn_FyRow_meta').gap).toBe("var(--matron-space-5)");
        expect(chip["min-width"]).toBe("0");
        expect(chip.overflow).toBe("hidden");
        expect(declsFor('[data-look="new"] .mn_FyRow_missionName')["text-overflow"]).toBe("ellipsis");
        expect(chip.flex).toBe("0 1 auto");
        expect(declsFor('[data-look="new"] .mn_FyRow_meta > :not(.mn_FyRow_mission)').flex).toBe("none");
    });

    it("runs a row without a button to the row's edge", () => {
        const noButton = declsFor('[data-look="new"] .mn_FyRow_open');
        expect(noButton["grid-template-areas"]).toContain('"glyph meta"');
    });
});

it.each(["share", "handover"])("offers Decline beside Accept on a %s ask's row", (consent) => {
    const item = fromTrackerItem(
        {
            id: "it_1",
            num: 1,
            kind: "question",
            state: "open",
            awaiting: "user",
            title: "alice wants to share a mission",
            body: "",
            consent,
            actions: ["Accept", "Decline"],
            labels: ["consent"],
            links: [],
            created_at: 1,
            updated_at: 1,
        } as never,
        { box: () => undefined, mission: () => undefined },
    );
    const row = toRow(item, 2);
    expect([row.button?.label, row.secondary]).toEqual(["Accept", "Decline"]);
});
