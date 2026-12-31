#!/usr/bin/env node
/* Is a guide's MICHELIN edition stamp behind the selection that is already out?
 *
 *   node scripts/michelin-watch.mjs            human-readable report; always exits 0
 *   node scripts/michelin-watch.mjs --json     one JSON object, for the workflow to branch on
 *
 * WHY THIS EXISTS: each guide carries meta.michelinEdition, and the markers on its venues belong to that
 * edition. MICHELIN re-reveals each selection once a year at a ceremony, and the two guides here are in
 * DIFFERENT selections with different ceremonies months apart — Boston in Northeast Cities (December),
 * Raleigh in American South (October/November). Nothing in the repository notices when a ceremony has
 * come and gone, so a guide can publish last year's badges indefinitely. That is exactly what happened to
 * Raleigh: the American South 2026 selection was revealed on 21 Oct 2026 and the file still said 2025 ten
 * weeks later, because the re-check that caught Boston was scoped to Boston.
 *
 * This is a REPORT, not a gate. It never fails a build and it never edits data. Deciding what a venue's
 * marker should be needs a person reading the selection; all this does is say "the ceremony has happened,
 * go and look".
 *
 * The ceremony DATE MOVES year to year (American South: 3 Nov 2025, then 21 Oct 2026), so this deliberately
 * does not watch for a date. It waits until a city's window has safely closed and then asks the only
 * question it can answer offline: does the recorded edition still name last year?
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const core = createRequire(import.meta.url)(join(ROOT, "lib", "validate-core.js"));

/* Per-city ceremony facts. `expectBy` is MM-DD: the point by which that year's selection has reliably
   been published, set a comfortable margin after the latest ceremony we have seen, so a late ceremony
   does not trigger a false alarm. Widen the margin rather than chase a date if a ceremony slips. */
const CEREMONIES = {
  boston: {
    selection: "MICHELIN Guide Northeast Cities",
    expectBy: "12-20",
    seen: "14 Dec 2026"
  },
  raleigh: {
    selection: "MICHELIN Guide American South",
    expectBy: "11-10",
    seen: "3 Nov 2025, 21 Oct 2026"
  }
};

const pad = (n) => String(n).padStart(2, "0");

function check(key, today) {
  const city = core.cityFor(key);
  const ceremony = CEREMONIES[key];
  const file = join(ROOT, city.dataPath);

  if (!ceremony) return { key, label: city.label, state: "unregistered",
    note: `no ceremony is recorded for ${key} in scripts/michelin-watch.mjs — add one, or this guide is watched by nothing.` };
  if (!existsSync(file)) return { key, label: city.label, state: "absent", note: `${city.dataPath} does not exist yet.` };

  let edition;
  try {
    edition = JSON.parse(readFileSync(file, "utf8")).meta?.michelinEdition;
  } catch (e) {
    return { key, label: city.label, state: "unreadable", note: `${city.dataPath} did not parse — ${e.message}` };
  }

  const base = { key, label: city.label, dataPath: city.dataPath, selection: ceremony.selection,
                 ceremoniesSeen: ceremony.seen, edition: edition ?? null };

  if (!edition) return { ...base, state: "unstamped",
    note: `${city.dataPath} has no meta.michelinEdition, so its badges cannot say which selection they are from.` };

  const year = Number((String(edition).match(/\b(20\d{2})\b/) || [])[1]);
  if (!year) return { ...base, state: "unparseable",
    note: `meta.michelinEdition is ${JSON.stringify(edition)} and carries no four-digit year, so staleness cannot be judged.` };

  /* The window for THIS calendar year closes on expectBy; before then, last year's stamp is still correct. */
  const stamp = `${today.getUTCFullYear()}-${pad(today.getUTCMonth() + 1)}-${pad(today.getUTCDate())}`;
  const dueThisYear = `${today.getUTCFullYear()}-${ceremony.expectBy}`;
  const expected = stamp >= dueThisYear ? today.getUTCFullYear() : today.getUTCFullYear() - 1;

  if (year >= expected) return { ...base, state: "current", expected, year };
  return { ...base, state: "stale", expected, year, behind: expected - year,
    note: `${city.label} is stamped ${JSON.stringify(edition)} but the ${expected} ${ceremony.selection} selection should be published by ${dueThisYear}.` };
}

/* The issue text lives here rather than in the workflow: YAML block scalars and shell heredocs do not mix,
   and prose is easier to review in a file than inside a run: step. The marker is what stops the workflow
   filing the same reminder twice. */
function issueFor(r) {
  const marker = `<!-- michelin-watch:${r.key}:${r.expected ?? "?"} -->`;
  const selection = r.selection ?? "MICHELIN";
  const dataPath = r.dataPath ?? `${r.key}/data.json`;
  return {
    title: `MICHELIN re-check due: ${r.label} (${r.expected ?? "?"} ${selection})`,
    body: [
      r.note,
      "",
      `**Recorded now:** \`meta.michelinEdition\` in \`${dataPath}\` is \`${r.edition ?? "none"}\`.`,
      "",
      "This is an automated reminder from *MICHELIN edition watch*. Nothing has been changed, and nothing",
      "offline can decide what a marker should be — a venue may have been added, promoted, demoted or",
      "dropped, and only reading the published selection tells you which.",
      "",
      "### What to do",
      "",
      `1. Confirm the ceremony happened and the ${selection} selection is published. If it was postponed, or`,
      "   you cannot verify the list, close this issue — that is a valid outcome.",
      `2. Check **every** dining venue in \`${dataPath}\`, not only those already carrying a \`michelin\` field.`,
      "   Clearing the field is a field change, not an entry removal.",
      "3. Update `meta.michelinEdition`, bump `meta.version` by exactly 1, and set `updatedAt` / `updatedBy`.",
      `4. \`node scripts/guard.mjs ${dataPath}\` must report 0 errors, and \`node scripts/cities.mjs --check\` must pass.`,
      "5. Open a pull request listing each change with its source, and what you checked but left alone.",
      "   **Do not commit straight to `main`** — merging publishes to the live guide within about five minutes.",
      "",
      "Never infer a distinction from fame, a James Beard award or a best-of list: cite a MICHELIN source or",
      "named reporting of the selection. `guide.michelin.com` sits behind bot protection and often returns 403.",
      "",
      `Ceremonies seen so far for this selection: ${r.ceremoniesSeen ?? "none recorded"}. The date moves year to`,
      "year, so the script waits for the window to close rather than watching for a date.",
      "",
      "The other city is a different selection with a different ceremony — leave its data file alone.",
      "",
      "See [MAINTAINING.md](../blob/main/MAINTAINING.md#the-michelin-edition-stamp).",
      "",
      marker
    ].join("\n"),
    marker
  };
}

const today = new Date();
const results = core.cityKeys().map((k) => check(k, today));
const stale = results.filter((r) => ["stale", "unstamped", "unparseable", "unregistered"].includes(r.state));

if (process.argv.includes("--json")) {
  const withIssues = results.map((r) => (stale.includes(r) ? { ...r, issue: issueFor(r) } : r));
  console.log(JSON.stringify({ checkedOn: today.toISOString().slice(0, 10), stale: stale.length, results: withIssues }, null, 2));
} else {
  for (const r of results) {
    const head = `${r.label.padEnd(10)} ${r.state.padEnd(12)} ${r.edition ? JSON.stringify(r.edition) : "—"}`;
    console.log(r.note ? `${head}\n  ${r.note}` : head);
  }
  console.log(stale.length ? `\n${stale.length} guide(s) need a MICHELIN re-check.` : "\nEvery guide's MICHELIN edition is current.");
}
