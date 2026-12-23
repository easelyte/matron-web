/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { messageClipboardFormats } from "../../../src/journal/message-clipboard-formats";
import { MARKDOWN_MAX_LINES } from "../../../src/journal/markdown-parser";

const formats = (markdown: string) => messageClipboardFormats(markdown, "https://example.test/chat/demo");

test("copies semantic markup and resolves inline, reference and autolinks", () => {
    const { html, text } = formats(
        "# Handoff\n\nSee [**the guide**](../guide?mode=a&tab=b), [*notes*][ref], and <https://example.test/help>.\n\n" +
            '[ref]: /notes "Hidden title"',
    );
    expect(html).toBe(
        '<h1>Handoff</h1>\n<p>See <a href="https://example.test/guide?mode=a&amp;tab=b"><strong>the guide</strong></a>, ' +
            '<a href="https://example.test/notes"><em>notes</em></a>, and <a href="https://example.test/help">https://example.test/help</a>.</p>',
    );
    expect(text).toBe(
        "Handoff\n\nSee the guide (https://example.test/guide?mode=a&tab=b), notes (https://example.test/notes), and https://example.test/help.",
    );
});

test("copies internal chips and images as their source label or alt text", () => {
    expect(
        formats("See [the task](matron://item/42), matron://item/43 and ![a sketch](https://example.test/sketch.png)."),
    ).toEqual({
        html: "<p>See the task, matron://item/43 and a sketch.</p>",
        text: "See the task, matron://item/43 and a sketch.",
    });
});

test("preserves query and fragment links against the source page", () => {
    expect(formats("[section](#section) and [details](?mode=full)").html).toBe(
        '<p><a href="https://example.test/chat/demo#section">section</a> and ' +
            '<a href="https://example.test/chat/demo?mode=full">details</a></p>',
    );
});

test("preserves strikethrough and thematic breaks in rich text", () => {
    expect(formats("~~Before~~\n\n---\n\nAfter")).toEqual({
        html: "<p><del>Before</del></p>\n<hr>\n<p>After</p>",
        text: "Before\n\nAfter",
    });
});

test("preserves nested list structure, numbering and task state", () => {
    const { html, text } = formats("3. Plan\n   - [x] Sketch\n   - [ ] Review\n     1. Check\n4. Send");
    expect(html).toBe(
        '<ol start="3">\n<li>Plan\n<ul>\n<li>[x] Sketch</li>\n<li>[ ] Review\n<ol>\n<li>Check</li>\n</ol>\n</li>\n</ul>\n</li>\n<li>Send</li>\n</ol>',
    );
    expect(text).toBe("3. Plan\n   - [x] Sketch\n   - [ ] Review\n     1. Check\n4. Send");
});

test("preserves code indentation, trailing spaces, blank lines and markdown punctuation", () => {
    const code = '  if (a < b) {  \n\n\n    print("*&");\n  }  ';
    const { html, text } = formats(`Use \`a_b\`.\n\n\`\`\`js\n${code}\n\n\`\`\`\n\nDone.`);
    expect(html).toBe(
        "<p>Use <code>a_b</code>.</p>\n<pre><code>  if (a &lt; b) {  \n\n\n    print(&quot;*&amp;&quot;);\n  }  </code></pre>\n<p>Done.</p>",
    );
    expect(text).toBe(`Use a_b.\n\n${code}\n\nDone.`);
    expect(formats("\n    indented  \n").text).toBe("indented  ");
});

test("copies a fenced URL without a line break in either clipboard format", () => {
    expect(formats("```\nhttps://example.com/repo\n```\n")).toEqual({
        html: "<pre><code>https://example.com/repo</code></pre>",
        text: "https://example.com/repo",
    });
});

test("copies table rows with tab-separated text and semantic HTML cells", () => {
    const { html, text } = formats("| Task | Result |\n| :--- | ---: |\n| **Build** | good |\n| Test | `ok` |");
    expect(html).toBe(
        "<table>\n<thead>\n<tr>\n<th>Task</th>\n<th>Result</th>\n</tr>\n</thead>\n<tbody>\n<tr>\n<td><strong>Build</strong></td>\n<td>good</td>\n</tr>\n<tr>\n<td>Test</td>\n<td><code>ok</code></td>\n</tr>\n</tbody>\n</table>",
    );
    expect(text).toBe("Task\tResult\nBuild\tgood\nTest\tok");
});

test("preserves quotes and hard line breaks", () => {
    expect(formats("> First  \n> Second")).toEqual({
        html: "<blockquote>\n<p>First<br>\nSecond</p>\n</blockquote>",
        text: "First\nSecond",
    });
});

test("drops raw HTML, script blocks, unsafe URL schemes and event attributes", () => {
    expect(
        formats(
            "<script>alert(1)</script>\n\nA <img src=x onerror=alert(1)> [click](jav&#x61;script:alert%281%29) " +
                '[data](data:text/html,hi) <b onclick="alert(1)">label</b> &lt;script&gt;.',
        ),
    ).toEqual({
        html: "<p>A  click data label &lt;script&gt;.</p>",
        text: "A  click data label <script>.",
    });
});

test("copies oversized messages as escaped raw text without parsing", () => {
    const source = "<script>sample</script>\n".repeat(MARKDOWN_MAX_LINES);
    expect(formats(source)).toEqual({
        html: "<pre>" + "&lt;script&gt;sample&lt;/script&gt;\n".repeat(MARKDOWN_MAX_LINES) + "</pre>",
        text: source,
    });
});

test("handles empty messages", () => {
    expect(formats(" \n\n")).toEqual({ html: "", text: "" });
});
