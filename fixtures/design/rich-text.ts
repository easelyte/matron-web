/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import icon from "../../res/icons/180.png";

export const INLINE_PILLS = `See [Release desk](matron://convo/c-e1) for notes.

See [#21](matron://item/21) before Friday.

See the release notes before Friday.

For the handoff, check [Release documentation and verification checklist](matron://convo/c-e1) for context. The next steps are in [#22](matron://item/22), with supplies to order before the weekend. Confirm the plan once both are ready.

It replaces [#99 Old notes](matron://item/99).`;

/** An item comment that links records by number: a mission (shortened title), a milestone, an unknown number. */
const OWN_LINKS = `${window.location.origin}/u/alice`;
export const COMMENT_REFS = `What: a trends tab. It belongs to [#12 Release plan](${OWN_LINKS}/12), after [#13](${OWN_LINKS}/13) and next to [#21](matron://item/21). Not [#99 Old notes](${OWN_LINKS}/99).`;

/** Long unbreakable-ish links, a long title chip and inline code: none may leave their bubble. */
export const LINK_WRAP = `Docs: [#123 Side panel docs: select a passage and ask the agent about it](matron://item/123) is ready.

Chip: [#123](matron://item/123) and [Release documentation and verification checklist for the garden gate](matron://convo/c-e1).

Link: https://example.com/${"long-path-segment/".repeat(10)}end?query=${"value".repeat(12)}

Code: \`${"inline_code_identifier_".repeat(6)}\` done.`;

export const RICH_TEXT = `# Release readiness
The **build is ready** for verification. The *remaining work* is in [#21](matron://item/21). The ~~old checklist~~ is superseded.

## Verification plan
### Before handoff
#### Local checks
- Review the release notes
  - Confirm the version
  - Check the summary
- Validate the package

3. Open the build
   1. Check the launch screen
   2. Confirm the version
4. Record the result

- [x] Package built
- [ ] Device verification

> Keep the release on hold until all device checks are complete.

See the [release guide](https://example.com/release). Run \`release status\`.

\`\`\`bash
release status --build 42
release notes --draft
\`\`\`

---

The application icon:

![Application icon](${new URL(icon, window.location.href).pathname})

## Findings

| Box | Name | Notes |
| --- | --- | --- |
| devbox1 | lab-vm2 | Background refresh pauses when the window is hidden. |
| lab-vm2 | buildbox-a | Queued messages survive a restart without duplication. |
| buildbox-a | devbox1 | Release notes describe the new behaviour clearly. |

## Quick summary

| Artifact | SHA-256 | Status |
| --- | --- | --- |
| Package | \`0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\` | Passed |
| Notes | — | Pending |

## Device matrix

| Device | Build | Launch | Sync | Queue | Theme | Notes | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mac | 42 | Pass | Pass | Pass | Light | Stable | Ready |
| Phone | 42 | Pass | Pass | Pass | Dark | Stable | Ready |
| Web | 42 | Pass | Pending | Pass | Light | Retest | Pending |

The matrix scrolls without moving the conversation.`;

// A compact specimen with a task that wraps even in the desktop message lane.
export const TASK_LIST = `Verification checklist

- [x] Package built
- [ ] Confirm the release notes, review the checklist, verify the build on each supported device, record the results, and share the summary with the team before the final review.
- [ ] Record the outcome`;

export const ORDERED_LISTS = [
    "1. Prepare the sample package",
    "Verification checklist",
    Array.from({ length: 22 }, (_, i) => `${i + 1}. Verify sample ${String.fromCharCode(65 + i)}`).join("\n"),
    "Continue the checklist",
    "98. Review the notes\n99. Confirm the result\n100. Record the outcome\n101. Share the summary",
].join("\n\n");

const WIDE_CODE =
    "Here is the command for exporting the sample catalogue.\n\n" +
    "```bash\n" +
    "catalogue export --format json --include title,description,creator,collection,language,keywords,license,publication_date --output ./exports/sample-catalogue.json\n" +
    "```";

// Sample two- and three-column tables with ordinary multi-word cells.
export const PHONE_TABLES = [
    "Here is the sample plan, two columns first.",
    "| Service | Monthly retainer |\n| --- | --- |\n| Paid creative refresh | Included in the base plan |\n| E-commerce | Billed per storefront |\n| Monthly retainer | Renews on the first of the month |",
    "And the same with three columns.",
    "| Service | Cadence | Description |\n| --- | --- | --- |\n| Paid creative refresh | Monthly retainer | Fresh ad variations every month, tested against the current best performer and retired when they stop earning. |\n| E-commerce | Weekly report | Catalogue upkeep, promotions and checkout fixes across every sample storefront. |",
].join("\n\n");

export function overflowMarkdown(specimen: string): string {
    if (specimen === "code") return WIDE_CODE;
    if (specimen === "tables") return PHONE_TABLES;
    return [
        WIDE_CODE,
        "| Collection | Title | Description | Creator | Language | Keywords | License | Publication | Revision |\n" +
            "| --- | --- | --- | --- | --- | --- | --- | --- | --- |\n" +
            "| SampleCatalogue | ReferenceCollection | DemonstrationRecord | ExamplePublisher | English | Documentation | Redistribution | PublicationDate | RevisionIdentifier |",
        "https://example.com/exports/" + "samplecatalogue".repeat(12),
    ].join("\n\n");
}
