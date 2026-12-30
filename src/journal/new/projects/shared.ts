/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * "Shared with you" on Projects: the missions other people share with the user, grouped the way
 * the landing and the sidebar show them. By person (the owner), then by the owner's project; a
 * mission its owner closed goes to Finished. Pure: ProjectsScreen renders what these return.
 *
 * An older journal sends no `owner_project`, `access` or `for_you`: its missions are grouped by
 * person without project tiles, the access read from the grant, and nothing counted for you.
 */

import type { Grant, SharedAccess, SharedMission, SharedOwnerProject } from "../../types";
import { levelLabel } from "../sharing/share-model";

/** The landing's switch: your own projects, shares by access, or both. */
export type SharedTab = "owner" | "editor" | "viewer" | "all";

export const SHARED_TABS: ReadonlyArray<{ id: SharedTab; label: string }> = [
    { id: "owner", label: "Owner" },
    { id: "editor", label: "Editor" },
    { id: "viewer", label: "Viewer" },
    { id: "all", label: "All" },
];

/** How many people the sidebar lists before "Show all". */
export const SIDEBAR_PEOPLE = 3;

export function accessOf(mission: SharedMission): SharedAccess {
    if (mission.access === "read" || mission.access === "contribute") return mission.access;
    return mission.grant?.level === "contribute" ? "contribute" : "read";
}

/** The tag a shared row wears: Editor or Viewer, the words the sharing screens use. */
export const accessLabel = (mission: SharedMission): string => levelLabel(accessOf(mission));

/** A stable key for the owner: their address across journals, else their user id here. */
export function personKey({ owner }: Pick<SharedMission, "owner"> | Grant): string {
    return owner?.address?.trim() || `user:${owner?.user_id}`;
}

/** The owner as the user reads them: the part of an address before the @. */
export function personName(mission: SharedMission): string {
    const name = mission.owner.name?.trim() || mission.owner.address?.trim() || "Someone";
    return name.includes("@") ? name.slice(0, name.indexOf("@")) : name;
}

const isOpen = (mission: SharedMission): boolean => mission.state === "open";
export const forYouOf = (mission: SharedMission): number => (isOpen(mission) ? Math.max(0, mission.for_you ?? 0) : 0);
export const sharedActivity = (mission: SharedMission): number =>
    mission.last_activity_at ?? Math.max(mission.last_milestone_at ?? 0, mission.updated_at, mission.created_at);

/** The shares a tab shows; `person` narrows to one owner. Owner shows none. */
export function sharesFor(
    rows: SharedMission[],
    tab: SharedTab,
    person: string | null = null,
    grants?: Grant[],
): SharedMission[] {
    if (tab === "owner") return [];
    const projects = new Set(
        grants?.flatMap((grant) => (grant.project ? [projectKey(personKey(grant), grant.project.id)] : [])),
    );
    return rows.filter(
        (mission) =>
            (tab === "all" ||
                accessOf(mission) === (tab === "editor" ? "contribute" : "read") ||
                (mission.owner_project && projects.has(projectKey(personKey(mission), mission.owner_project.id)))) &&
            (person == null || personKey(mission) === person),
    );
}

/** One of the owner's projects, as far as the shown shares reach into it. */
export interface SharedProjectGroup {
    key: string;
    person: string;
    personName: string;
    project: SharedOwnerProject;
    grant?: Grant;
    /**
     * The tile's line: the first sentence of the newest status among these shared missions (open
     * ones first). Never the project's own status, which the journal does not send a grantee.
     */
    sentence: string | null;
    open: SharedMission[];
    done: SharedMission[];
    forYou: number;
    latest: number;
}

export interface SharedPersonGroup {
    key: string;
    name: string;
    /** Their open shares. */
    open: number;
    forYou: number;
    latest: number;
    /** Their projects with an open share, most recent first. */
    projects: SharedProjectGroup[];
    /** Their open shares in no project (or from a journal that does not say). */
    loose: SharedMission[];
}

/** The first sentence of a status: up to the first . ! or ? that ends a sentence. */
export function firstSentence(text: string): string {
    const trimmed = text.trim();
    return /^.*?[.!?](?=\s|$)/s.exec(trimmed)?.[0] ?? trimmed;
}

function newestStatus(missions: SharedMission[]): string | null {
    let best: SharedMission | null = null;
    for (const mission of missions) {
        if (!mission.status?.trim()) continue;
        if (!best || (mission.status_updated_at ?? 0) > (best.status_updated_at ?? 0)) best = mission;
    }
    return best ? firstSentence(best.status!) : null;
}

export const projectKey = (person: string, projectId: string): string => `${person}|${projectId}`;

/** The owners' projects the shown shares fall in, open or not. */
export function sharedProjects(rows: SharedMission[], grants?: Grant[]): Map<string, SharedProjectGroup> {
    const out = new Map<string, SharedProjectGroup>();
    for (const mission of rows) {
        const project = mission.owner_project;
        if (!project) continue;
        const person = personKey(mission);
        const key = projectKey(person, project.id);
        let group = out.get(key);
        if (!group) {
            group = {
                key,
                person,
                personName: personName(mission),
                project,
                sentence: null,
                open: [],
                done: [],
                forYou: 0,
                latest: 0,
            };
            out.set(key, group);
        }
        (isOpen(mission) ? group.open : group.done).push(mission);
        group.forYou += forYouOf(mission);
        if (isOpen(mission)) group.latest = Math.max(group.latest, sharedActivity(mission));
    }
    for (const grant of grants ?? []) {
        if (!grant.project) continue;
        const person = personKey(grant);
        const key = projectKey(person, grant.project.id);
        const group = out.get(key);
        if (group) group.grant = grant;
        else
            out.set(key, {
                key,
                person,
                personName: grant.owner?.name || "Someone",
                project: { ...grant.project, media: null },
                grant,
                sentence: null,
                open: [],
                done: [],
                forYou: 0,
                latest: 0,
            });
    }
    for (const group of out.values()) group.sentence = newestStatus(group.open) ?? newestStatus(group.done);
    return out;
}

const byNeedThenRecent = <T extends { forYou: number; latest: number }>(a: T, b: T): number =>
    Number(b.forYou > 0) - Number(a.forYou > 0) || b.latest - a.latest;

/** People with an open share: those who need you first, then the most recently active. */
export function sharedPeople(
    rows: SharedMission[],
    grants?: Grant[],
    looseProjects?: ReadonlySet<string>,
): SharedPersonGroup[] {
    const isLoose = (row: SharedMission) =>
        !row.owner_project || looseProjects?.has(projectKey(personKey(row), row.owner_project.id));
    const projects = [
        ...sharedProjects(looseProjects?.size ? rows.filter((row) => !isLoose(row)) : rows, grants).values(),
    ];
    const people = new Map<string, SharedPersonGroup>();
    for (const mission of rows.filter(isOpen)) {
        const key = personKey(mission);
        let person = people.get(key);
        if (!person) {
            person = { key, name: personName(mission), open: 0, forYou: 0, latest: 0, projects: [], loose: [] };
            people.set(key, person);
        }
        person.open++;
        person.forYou += forYouOf(mission);
        person.latest = Math.max(person.latest, sharedActivity(mission));
        if (isLoose(mission)) person.loose.push(mission);
    }
    for (const project of projects) {
        if (!project.open.length && !project.grant) continue;
        let person = people.get(project.person);
        if (!person) {
            person = {
                key: project.person,
                name: project.personName,
                open: 0,
                forYou: 0,
                latest: 0,
                projects: [],
                loose: [],
            };
            people.set(person.key, person);
        }
        person.projects.push(project);
    }
    for (const person of people.values()) {
        person.projects.sort((a, b) => b.latest - a.latest);
        person.loose.sort((a, b) => sharedActivity(b) - sharedActivity(a));
    }
    return [...people.values()].sort(byNeedThenRecent);
}

/** Shares their owners closed, most recently closed first. */
export function finishedShares(rows: SharedMission[]): SharedMission[] {
    return rows
        .filter((mission) => !isOpen(mission))
        .sort((a, b) => (b.closed_at ?? b.updated_at) - (a.closed_at ?? a.updated_at));
}

export const openShares = (rows: SharedMission[]): number => rows.filter(isOpen).length;

/** The page's summary line: "6 open from 5 people · you can contribute". */
export function sharedSummary(rows: SharedMission[], tab: SharedTab, grants?: Grant[]): string {
    const open = openShares(rows);
    const people = new Set([...rows.filter(isOpen).map(personKey), ...(grants ?? []).map(personKey)]).size;
    const base = `${open} open from ${people} ${people === 1 ? "person" : "people"}`;
    if (tab === "editor") return `${base} · you can contribute`;
    if (tab === "viewer") return `${base} · you can read`;
    return base;
}

/** A person's header line: "3 open · 2 for you". */
export function personLine(person: Pick<SharedPersonGroup, "open" | "forYou">): string {
    return person.forYou > 0 ? `${person.open} open · ${person.forYou} for you` : `${person.open} open`;
}

/** The user may comment, close and reopen: an Editor's share of a mission that is still open. */
export const mayWrite = (mission: SharedMission): boolean =>
    accessOf(mission) === "contribute" && mission.state === "open";
