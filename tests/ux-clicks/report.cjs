// Pair by task, independently of execution order. Never average failed paths.
const assert = require("node:assert/strict");
const fs = require("node:fs");

function stats(values) {
  const ordered = [...values].sort((a, b) => a - b);
  const n = values.length;
  const total = values.reduce((a, b) => a + b, 0);
  return {
    n, total, mean: (total / n).toFixed(2),
    median: (ordered[Math.floor((n - 1) / 2)] + ordered[Math.floor(n / 2)]) / 2,
    p90: ordered[Math.ceil(.90 * n) - 1], p95: ordered[Math.ceil(.95 * n) - 1],
    max: ordered.at(-1), "≤2": values.filter(n => n <= 2).length, "≥5": values.filter(n => n >= 5).length,
  };
}

function csv(rows) {
  const line = fields => fields.map(v => '"' + String(v).replaceAll('"', '""') + '"').join(",");
  const fields = ["Group", "Start", "Area", "Target", "Desktop", "Phone", "Desktop path", "Phone path", "Notes"];
  return [line(fields), ...rows.map(({ cohort, role, area, goal, desktop, phone }) => {
    const note = desktop && phone && desktop.note !== phone.note
      ? "Desktop " + desktop.note + " / Phone " + phone.note : (desktop || phone).note;
    return line([cohort, role, area, goal, desktop?.steps.length ?? "", phone?.steps.length ?? "",
      desktop?.steps.join(" > ") ?? "", phone?.steps.join(" > ") ?? "", note]);
  })].join("\n") + "\n";
}

module.exports = function report(targets, write, checkBudget = false) {
  const pairs = new Map();
  for (const target of targets) {
    const { area, role, goal, steps } = target;
    const cohort = role === "Admin" ? "Admin" : target.cohort;
    const key = JSON.stringify([cohort, role, area, goal]);
    const side = target.phone ? "phone" : "desktop";
    const row = pairs.get(key) || { cohort, role, area, goal };
    assert(!row[side], "Duplicate " + side + " target " + key);
    assert(steps.every(step => step && !step.includes(" > ")), "Invalid step in " + key);
    row[side] = target;
    pairs.set(key, row);
  }
  const rows = [...pairs.values()];
  for (const row of rows) {
    const paired = Boolean(row.desktop && row.phone);
    assert.equal(paired, row.cohort !== "Single layout", "Check viewport coverage for " + row.goal);
  }
  const base = rows.filter(r => r.cohort === "Baseline");
  // Multiple useful answers can be on the same page. Also report a sensitivity
  // check where identical pairs of action sequences from one role count once.
  const distinct = new Map(base.map(r =>
    [JSON.stringify([r.role, r.desktop.steps, r.phone.steps]), r]));
  const summary = {};
  for (const side of ["desktop", "phone"]) {
    const counts = base.map(r => r[side].steps.length);
    summary[side] = stats(counts);
    for (const role of ["Public", "Racer"]) {
      summary[side + " " + role] = stats(base.filter(r => r.role === role).map(r => r[side].steps.length));
    }
    summary[side + " distinct routes"] = stats([...distinct.values()].map(r => r[side].steps.length));
    const distribution = Array.from({ length: Math.max(...counts) + 1 }, (_, i) => counts.filter(n => n === i).length);
    console.log(side, "histogram from 0 clicks", distribution.join(", "));
    console.log(side, "worst", base.filter(r => r[side].steps.length === summary[side].max).map(r => r.goal));
  }
  console.table(summary);
  const areas = {};
  for (const area of new Set(base.map(r => r.area))) {
    const slice = base.filter(r => r.area === area);
    const d = stats(slice.map(r => r.desktop.steps.length)), m = stats(slice.map(r => r.phone.steps.length));
    areas[area] = { targets: d.n, desktop: d.mean, phone: m.mean, desktopMax: d.max, phoneMax: m.max };
  }
  console.table(areas);
  console.log(rows.length, "targets,", targets.length, "checks,", base.length, "paired baseline targets");
  const over = rows.filter(row => [row.desktop, row.phone].some(t => t && t.steps.length > 3));
  if (over.length) console.table(over.map(({ cohort, goal, desktop, phone }) => ({
    group: cohort, goal, desktop: desktop?.steps.length, phone: phone?.steps.length,
  })));
  if (checkBudget) {
    for (const side of ["desktop", "phone"]) {
      const stats = summary[side];
      assert(stats.n && stats["≤2"] > stats.n / 2, "Expected a majority of goals within two actions on " + side);
      assert(stats.max <= 3, "Baseline exceeds three actions on " + side);
    }
  }
  if (write) fs.writeFileSync("docs/ux-clicks.csv", csv(rows));
};
