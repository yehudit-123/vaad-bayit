/**
 * Compares two read measurements of e2e/perfReads.ts (same volume dataset):
 *   npx tsx e2e/perfCompare.ts before after [--markdown]
 * Prints reads per step before and after, and checks that every ₪ amount on every screen is
 * identical (exit code 1 when an amount differs or a step is missing).
 */
import fs from 'node:fs';
import path from 'node:path';

const [beforeLabel = 'before', afterLabel = 'after'] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const markdown = process.argv.includes('--markdown');
const load = (label: string) => JSON.parse(fs.readFileSync(path.resolve(`e2e/.output/perf/reads-${label}.json`), 'utf8'));
const before = load(beforeLabel);
const after = load(afterLabel);
const afterByStep = new Map<string, any>(after.results.map((r: any) => [`${r.who}|${r.step}`, r]));

let amountProblems = 0;
const rows: string[] = [];
for (const b of before.results) {
  const a = afterByStep.get(`${b.who}|${b.step}`);
  if (!a) {
    rows.push(`| ${b.who} | ${b.step} | ${b.total} | (missing) | |`);
    amountProblems++;
    continue;
  }
  const same = JSON.stringify(b.amounts) === JSON.stringify(a.amounts);
  if (!same) amountProblems++;
  const note = [b.error || a.error ? 'step error' : '', same ? '' : `amounts differ (${b.amounts.length} vs ${a.amounts.length})`].filter(Boolean).join('; ');
  const change = b.total === a.total ? '' : `${a.total - b.total > 0 ? '+' : ''}${a.total - b.total}`;
  rows.push(markdown
    ? `| ${b.who === 'admin' ? 'מנהל' : 'דייר'} | ${b.step} | ${b.total} | ${a.total} | ${change} | ${b.amounts.length}${same ? ' ✓' : ' ✗'}${note ? ` ${note}` : ''} |`
    : `${b.who.padEnd(6)} ${String(b.total).padStart(6)} ${String(a.total).padStart(6)} ${change.padStart(6)}  ${same ? 'same' : 'DIFF'}  ${b.step}${note ? `  [${note}]` : ''}`);
}
if (markdown) {
  console.log('| | מסך | לפני | אחרי | שינוי | סכומי ₪ זהים |');
  console.log('|---|---|---:|---:|---:|---|');
}
console.log(rows.join('\n'));
console.log(`\n${before.results.length} steps; ${amountProblems} with different amounts or missing.`);
process.exit(amountProblems ? 1 : 0);
