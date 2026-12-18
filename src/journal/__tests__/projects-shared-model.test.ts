/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    accessLabel,
    finishedShares,
    personKey,
    personLine,
    sharedPeople,
    sharedProjects,
    sharedSummary,
    sharesFor,
} from "../new/projects/shared";
import { legacySharedFixture, sharedFixture } from "../new/projects/shared-fixtures";
import type { SharedMission } from "../types";

const NOW = Date.UTC(2026, 5, 10, 10, 42);
const rows = sharedFixture(NOW);
const titles = (list: SharedMission[]): string[] => list.map((m) => m.title);

describe("Shared with you: the model", () => {
    it("labels access with the sharing screens' words", () => {
        expect(accessLabel(rows[0])).toBe("Editor");
        expect(accessLabel(rows[1])).toBe("Viewer");
        // An older journal: the grant's level.
        const legacy = legacySharedFixture(NOW);
        expect(accessLabel(legacy[0])).toBe("Editor");
        expect(accessLabel({ ...legacy[0], grant: null })).toBe("Viewer");
    });

    it("keys an owner by address across journals and by user id here", () => {
        expect(personKey(rows[0])).toBe("user:21");
        expect(personKey(rows.find((m) => m.title === "Brand colours")!)).toBe("dana@example.com");
    });

    it("filters by tab and person; Owner shows none", () => {
        expect(sharesFor(rows, "owner")).toEqual([]);
        expect(sharesFor(rows, "editor").every((m) => accessLabel(m) === "Editor")).toBe(true);
        expect(sharesFor(rows, "viewer").every((m) => accessLabel(m) === "Viewer")).toBe(true);
        expect(sharesFor(rows, "all")).toHaveLength(rows.length);
        expect(titles(sharesFor(rows, "all", "user:22"))).toEqual([
            "Launch messaging",
            "Press kit",
            "Plan names",
            "Old plan tiers",
        ]);
    });

    it("groups open shares by person, who needs you first, then by recent activity", () => {
        const people = sharedPeople(rows);
        expect(people.map((p) => p.name)).toEqual(["Priya", "Sam", "Carol", "dana"]);
        const sam = people[1];
        expect(sam.open).toBe(3);
        expect(sam.forYou).toBe(3);
        expect(sam.projects.map((p) => p.project.title)).toEqual(["Messaging", "Pricing"]);
        expect(personLine(sam)).toBe("3 open · 3 for you");
        expect(personLine(people[2])).toBe("2 open");
        // A mission in no project stays a row of its own.
        expect(titles(people[3].loose)).toEqual(["Brand colours"]);
    });

    it("counts a project's closed shares as done and leaves them out of its open ones", () => {
        const infra = [...sharedProjects(rows).values()].find((p) => p.project.title === "Infra")!;
        expect(titles(infra.open)).toEqual(["Staging database move", "Backup restore drill"]);
        expect(titles(infra.done)).toEqual(["Log retention policy"]);
        expect(titles(finishedShares(rows))).toEqual(["Log retention policy", "Old plan tiers"]);
    });

    it("takes a tile's sentence from the newest status among its shared missions, never the project", () => {
        const infra = [...sharedProjects(rows).values()].find((p) => p.project.title === "Infra")!;
        expect(infra.sentence).toBe("The copy finished overnight.");
        // Per level: the Viewer tab's Infra tile speaks only for the Viewer share.
        const viewer = [...sharedProjects(sharesFor(rows, "viewer")).values()].find(
            (p) => p.project.title === "Infra",
        )!;
        expect(viewer.sentence).toBe("A full restore took 14 minutes.");
        // No status on any shared mission: no sentence.
        const quiet = sharedProjects(rows.map((m) => ({ ...m, status: null })));
        expect([...quiet.values()].every((p) => p.sentence === null)).toBe(true);
        expect("sentence" in rows[0].owner_project!).toBe(false);
    });

    it("counts per level: the Editor tab's Messaging card has only its Editor share", () => {
        const editor = sharedPeople(sharesFor(rows, "editor"));
        const messaging = editor.find((p) => p.name === "Sam")!.projects.find((p) => p.project.title === "Messaging")!;
        expect(titles(messaging.open)).toEqual(["Launch messaging"]);
        expect(sharedSummary(sharesFor(rows, "editor"), "editor")).toBe("4 open from 3 people · you can contribute");
    });

    it("without the new fields, groups by person with no project tiles and nothing for you", () => {
        const people = sharedPeople(legacySharedFixture(NOW));
        expect(people.every((p) => p.projects.length === 0)).toBe(true);
        expect(people.every((p) => p.forYou === 0)).toBe(true);
        expect(people.reduce((n, p) => n + p.loose.length, 0)).toBe(8);
    });
});
