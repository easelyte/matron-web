/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/**
 * Made-up documents in every kind of Markdown we know people write: a name, the text, and a word to change
 * with its new word. "launch" stands once in what a reader sees.
 */
const T = "`";
export const samples: [name: string, markdown: string, change: [from: string, to: string] | null][] = [
    ["plain paragraphs", "Sam wrote the launch plan.\n\nPriya reads it on Monday.\n", ["launch", "release"]],
    ["no final newline", "One launch line", ["launch", "release"]],
    ["three blank lines", "First launch.\n\n\n\nSecond.\n\n\n", ["launch", "release"]],
    ["nested lists 2 spaces", "- One\n  - Two launch\n    - Three\n  - Four\n- Five\n", ["launch", "release"]],
    ["nested lists 4 spaces", "- One\n    - Two launch\n        - Three\n- Five\n", ["launch", "release"]],
    ["star bullets", "* One\n* Two launch\n* Three\n", ["launch", "release"]],
    ["plus bullets", "+ One\n+ Two launch\n", ["launch", "release"]],
    ["mixed bullets", "- One\n- Two\n\n* Three launch\n* Four\n", ["launch", "release"]],
    ["loose list", "- One\n\n- Two launch\n\n- Three\n", ["launch", "release"]],
    ["wide bullet indent", "-   One\n-   Two launch\n\n    More under two\n", ["launch", "release"]],
    ["ordered with dot", "1. One\n2. Two launch\n3. Three\n", ["launch", "release"]],
    ["ordered with paren from 7", "7) One\n8) Two launch\n", ["launch", "release"]],
    ["ordered all ones", "1. One\n1. Two launch\n1. Three\n", ["launch", "release"]],
    ["ordered with nested bullets", "1. One\n   - a launch\n   - b\n2. Two\n", ["launch", "release"]],
    ["list item with code", "- Run this launch:\n\n  ```sh\n  npm test\n  ```\n\n- Next\n", ["launch", "release"]],
    ["checkboxes", "- [ ] Book the launch room\n- [x] Write to Priya\n- [X] Capital X\n", ["launch", "release"]],
    ["nested checkboxes", "- [ ] One\n  - [x] Two launch\n  - [ ] Three\n", ["launch", "release"]],
    [
        "table with alignment",
        "| Task | Who | Days |\n|:-----|:---:|-----:|\n| Launch page | Sam | 3 |\n| Email the launch list | Priya | 1 |\n",
        ["the launch", "the release"],
    ],
    [
        "table padded",
        "| Task      | Who   |\n| --------- | ----- |\n| Page      | Sam   |\n| launch    | Priya |\n",
        ["launch", "release"],
    ],
    ["table no outer pipes", "Task | Who\n--- | ---\nlaunch | Sam\nMail | Priya\n", ["launch", "release"]],
    [
        "table with pipes and code",
        `| a | b |\n|---|---|\n| x \\| y | ${T}p \\| q${T} |\n| **launch** | [l](https://example.com) |\n`,
        ["launch", "release"],
    ],
    ["table with empty cells", "| a | b |\n|---|---|\n|  | launch |\n| |  |\n", ["launch", "release"]],
    [
        "fenced code with language",
        `Before launch\n\n${T}${T}${T}js title="a.js"\nconst a = 1;\n\n  indented\n${T}${T}${T}\n`,
        ["launch", "release"],
    ],
    [
        "change inside code",
        `${T}${T}${T}js\nconst a = 1;\nconst launch = 2;\n\treturn a;\n${T}${T}${T}\n`,
        ["launch", "release"],
    ],
    ["tilde fence", "~~~\nlaunch\n```\n~~~\n", ["launch", "release"]],
    ["indented code", "Text\n\n    launch code\n      more\n\nAfter\n", ["launch", "release"]],
    [
        "links with titles",
        `See [the launch page](https://example.com/a "The title") and [b](<https://example.com/a b> 'x').\n`,
        ["launch", "release"],
    ],
    [
        "reference links",
        "See [the launch page][plan] and [plan] and [other][].\n\n[plan]: https://example.com/plan 'Plan'\n[other]: <https://example.com>\n",
        ["launch", "release"],
    ],
    [
        "autolinks",
        "The launch is at <https://example.com/x> or https://example.com/y_z_w or sam@example.com.\n",
        ["launch", "release"],
    ],
    [
        "images",
        `![A launch chart](https://example.com/a.png "Chart") then launch\n\n![][pic]\n\n[pic]: https://example.com/b.png\n`,
        ["then launch", "then release"],
    ],
    [
        "footnotes",
        "The launch[^1] moves.[^long]\n\n[^1]: Because.\n[^long]: More\n    than one line.\n",
        ["launch", "release"],
    ],
    ["block html", "<details>\n<summary>More</summary>\n\nHidden launch text\n\n</details>\n", ["launch", "release"]],
    ["inline html", "Press <kbd>Ctrl</kbd> for launch<br>now <!-- note -->.\n", ["launch", "release"]],
    ["hard breaks", "Line one  \nLine launch\\\nLine three\n", ["launch", "release"]],
    ["emphasis both ways", "*a* _b_ **c** __d__ ***e*** ~~f~~ ~g~ launch _**h**_ **_i_**\n", ["launch", "release"]],
    [
        "word inside bold underscores",
        "A __bold launch *inner* text__ here and snake_case_name.\n",
        ["launch", "release"],
    ],
    ["nested emphasis", "*a **launch** b* and **c *d***\n", ["launch", "release"]],
    ["setext headings", "The launch\n==========\n\nPart two\n---\n\nText\n", ["launch", "release"]],
    ["closed atx headings", "## The launch ##\n\n#### Four\n\n######   Six   \n", ["launch", "release"]],
    [
        "escaped characters",
        "1\\. Not a list \\*not bold\\* \\# launch \\[x\\] a\\\\b 5 * 3 * 2\n",
        ["launch", "release"],
    ],
    ["entities", "Sam &amp; Priya &copy; 2026 &#8212; launch &lt;b&gt; AT&T &nbsp;x\n", ["launch", "release"]],
    [
        "wrapped lines",
        "This paragraph is wrapped\nby hand with *some\nemphasis* over the launch\nand   more words\non five lines.\n",
        ["launch", "release"],
    ],
    [
        "long line",
        ("Sam and Priya plan the work with \\_care\\_ and __joy__. ".repeat(40) + "launch").trim() + "\n\nEnd\n",
        ["launch", "release"],
    ],
    ["emoji and scripts", "🚀 launch 👩‍👩‍👧 안녕하세요 日本語 é e\u0301 عربي\n", ["launch", "release"]],
    ["trailing spaces", "Text launch   \n\nNext line \nmore\t\n", ["launch", "release"]],
    [
        "front matter",
        "---\ntitle: Launch\ntags: [a, b]\n---\n\n# Plan\n\nThe launch text\n",
        ["The launch", "The release"],
    ],
    ["quotes", "> One\n> two launch\n>\n> > deeper\n> - list\n>   more\n\nAfter\n", ["launch", "release"]],
    ["lazy quote", "> One launch\nlazy line\n", ["launch", "release"]],
    ["rules", "a launch\n\n***\n\n- - -\n\n___\n", ["launch", "release"]],
    ["windows line ends", "# Plan\r\n\r\nThe launch\r\nis near\r\n\r\n- a\r\n- b\r\n", ["launch", "release"]],
    ["tabs in lists", "-\tOne\n-\tTwo launch\n\t- Three\n", ["launch", "release"]],
    ["code spans", "Use ``a ` b`` and ` x ` and `launch` now\n", ["launch", "release"]],
    [
        "html comment and definition",
        "<!-- keep\n\nme -->\n\n[unused]: https://example.com\n\nlaunch\n",
        ["launch", "release"],
    ],
    ["math and wiki text", "$a_b$ and [[Page]] and :::note launch\n", ["launch", "release"]],
    ["list then text, two lists", "Text:\n- a\n- launch\n<!-- -->\n- c\n", ["launch", "release"]],
    [
        "whole plan",
        `# Launch plan\n\nOwner: **Sam**. Reviewer: _Priya_.\n\n## Dates\n\n| When | What |\n| --- | --- |\n| Mon | Page |\n| Tue | launch |\n\n## Steps\n\n1. Write\n   * draft\n   * check\n2. Send\n\n- [ ] Ask [Priya](https://example.com)\n- [x] Done\n\n> Keep it short.\n\n${T}${T}${T}\nx\n${T}${T}${T}\n`,
        ["launch", "release"],
    ],
    [
        "address after other text",
        "Write *sam@example.com* or **www.example.com/a_b** and\nsam.b@example.com for the launch \\* list, or priya@example.com.\n\n## sam@example.com launch\n\n| a |\n|---|\n| sam@example.com |\n",
        ["the launch", "the release"],
    ],
    ["empty file", "", null],
    ["only spaces", "  \n\n", null],
];
