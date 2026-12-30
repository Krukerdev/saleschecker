'use strict';

// Every value in these tests is invented solely to exercise the rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Papa = require('../vendor/papaparse.min.js');
const Core = require('../js/core.js');

const headers = ['Department', 'UPC', 'Description', 'qtySold', 'Retail', 'Cost', 'Pack', 'Extended Retail', 'Extended Cost', 'Profit', 'Margin', 'Reorder', 'Vendor Name', 'Fictional header', ...Array(26).fill('')];
function standardRow(overrides = {}) {
  const row = ['Fictional department', '00000000123', 'Fictional item', '30.5', '5.00', '24', '12', '130', '61', '69', '53.08', '', '2026/11/25', 'Fictional vendor', ...Array(26).fill('')];
  Object.entries(overrides).forEach(([position, value]) => { row[Number(position)] = value; });
  return row;
}
function rawCsv(rows = [standardRow()], head = headers) { return Papa.unparse([head, ...rows]); }
function row(overrides = {}) {
  const parsed = Core.parseDate('2026/12/01');
  return Object.assign({
    id: 'fictional-row', sourceRow: 2, department: 'Fictional department', upc: '00000000123',
    description: 'Fictional item', vendor: 'Fictional vendor', units: 40, retail: 10,
    caseCost: 4, pack: 1, revenue: 360, totalCost: 160, profit: 200, margin: 0.555,
    lastSold: parsed.iso, lastSoldDay: parsed.day, missingNumeric: []
  }, overrides);
}
function atDay(day) { return { lastSoldDay: day, lastSold: new Date(day * 86400000).toISOString().slice(0, 10) }; }
function analyzed(overrides = {}, settings) { return Core.analyzeRows([row(overrides)], settings).rows[0]; }

test('strict UTF-8 decoding falls back to Windows-1252 only when necessary', () => {
  assert.deepEqual(Core.decodeBuffer(Buffer.from('café', 'utf8')), { text: 'café', encoding: 'UTF-8' });
  assert.deepEqual(Core.decodeBuffer(Buffer.from([0x63, 0x61, 0x66, 0xe9])), { text: 'café', encoding: 'Windows-1252' });
});

test('parses the positional 40-column format, including quoted text and text UPCs', () => {
  const raw = Core.parseCsv(rawCsv([standardRow({ 2: 'Fictional, item', 3: '30.5', 10: '53.08%' })]));
  assert.equal(raw.headers.length, 40);
  assert.equal(Core.checkStandardLayout(raw).ok, true);
  const item = Core.mapRows(raw, Core.POSITION_MAP)[0];
  assert.equal(item.upc, '00000000123');
  assert.equal(item.description, 'Fictional, item');
  assert.equal(item.units, 30.5);
  assert.equal(item.revenue, 130);
  assert.equal(item.totalCost, 61);
  assert.equal(item.profit, 69);
  assert.ok(Math.abs(item.margin - 0.5308) < 1e-12);
  assert.equal(item.vendor, 'Fictional vendor');
  assert.equal(item.lastSold, '2026-11-25');
});

test('accepts blank last-sold placeholders but rejects malformed and impossible dates', () => {
  assert.equal(Core.parseDate('    /  /'), null);
  assert.equal(Core.parseDate(''), null);
  assert.equal(Core.parseDate('2026/02/30'), undefined);
  assert.equal(Core.parseDate('2026-02-28'), undefined);
  assert.equal(Core.parseDate('2024/02/29').iso, '2024-02-29');
  assert.equal(Core.checkStandardLayout(Core.parseCsv(rawCsv([standardRow({ 12: ' / / ' })]))).ok, true);
  assert.equal(Core.checkStandardLayout(Core.parseCsv(rawCsv([standardRow({ 12: '2026/02/30' })]))).ok, false);
});

test('recognizes common numeric formats and does not silently accept invalid numbers', () => {
  assert.equal(Core.parseNumber('($1,234.50)'), -1234.5);
  assert.equal(Core.parseNumber(' 5.25% '), 5.25);
  assert.equal(Core.parseNumber('.25'), 0.25);
  assert.equal(Core.parseNumber(''), null);
  assert.ok(Number.isNaN(Core.parseNumber('1,2')));
  assert.ok(Number.isNaN(Core.parseNumber('not a number')));
  assert.equal(Core.checkStandardLayout(Core.parseCsv(rawCsv([standardRow({ 3: 'not a number' })]))).ok, false);
});

test('requests mapping when column count or expected headers do not match', () => {
  const short = Core.parseCsv(rawCsv([standardRow().slice(0, 14)], headers.slice(0, 14)));
  assert.equal(Core.checkStandardLayout(short).ok, false);
  const wrongHeader = headers.slice(); wrongHeader[0] = 'Something else';
  assert.equal(Core.checkStandardLayout(Core.parseCsv(rawCsv(undefined, wrongHeader))).ok, false);
  const wrongTail = headers.slice(); wrongTail[39] = 'Not blank';
  assert.equal(Core.checkStandardLayout(Core.parseCsv(rawCsv(undefined, wrongTail))).ok, false);
});

test('manual mapping is explicit, rejects duplicate columns, and supports optional fields', () => {
  const raw = Core.parseCsv(Papa.unparse([
    ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
    ['10.5', '6', '12', '3', '90', '42', '48', '53.3']
  ]));
  const mapping = { department: -1, upc: -1, description: -1, units: 0, retail: 1, caseCost: 2, pack: 3, revenue: 4, totalCost: 5, profit: 6, margin: 7, lastSold: -1, vendor: -1 };
  assert.deepEqual(Core.validateMapping(raw, mapping), []);
  const item = Core.mapRows(raw, mapping)[0];
  assert.equal(item.units, 10.5);
  assert.equal(item.upc, '');
  assert.equal(item.lastSold, '');
  assert.equal(Core.analyzeRows([item]).rows[0].flags.missing, true);
  assert.ok(Core.validateMapping(raw, { ...mapping, profit: 4 }).some(message => message.includes('different columns')));
});

test('empty and malformed CSVs produce useful errors', () => {
  assert.throws(() => Core.parseCsv(''), /empty/i);
  assert.throws(() => Core.parseCsv('header only'), /header row/i);
  assert.throws(() => Core.parseCsv('a,b\n"unclosed,b'), /formatting problem/i);
});

test('uses case cost divided by pack, reported totals, and source margin', () => {
  const item = analyzed({ units: 4, retail: 10, caseCost: 24, pack: 6, revenue: 34, totalCost: 17, profit: 17, margin: 0.5 });
  assert.equal(item.unitCost, 4);
  assert.equal(item.averagePrice, 8.5);
  assert.equal(item.currentMargin, 0.6);
  assert.deepEqual(Core.summary([item]), { revenue: 34, cost: 17, profit: 17, margin: 0.5, products: 1, units: 4 });
  assert.equal(analyzed({ pack: 0 }).unitCost, null);
  assert.equal(analyzed({ units: 0 }).averagePrice, null);
  assert.equal(analyzed({ revenue: null }).averagePrice, null);
  assert.equal(analyzed({ retail: 0 }).currentMargin, null);
});

test('a wholly blank numeric column is unavailable, not a reported zero', () => {
  const totals = Core.summary([row({ revenue: null, totalCost: null, profit: null, units: null })]);
  assert.equal(totals.revenue, null);
  assert.equal(totals.cost, null);
  assert.equal(totals.profit, null);
  assert.equal(totals.units, null);
  assert.equal(totals.margin, null);
  assert.equal(Core.summary([]).revenue, 0);
});

test('loss, at-cost, missing-data, and suspicious rules use their exact boundaries', () => {
  assert.equal(analyzed({ caseCost: 1, profit: -0.01 }).flags.loss, true);
  assert.equal(analyzed({ caseCost: 0, profit: -1 }).flags.loss, false);
  assert.equal(analyzed({ caseCost: 10, pack: 1, retail: 10 }).flags.belowCost, true);
  assert.equal(analyzed({ caseCost: 10, pack: 0, retail: 10 }).flags.belowCost, false);
  assert.equal(analyzed({ caseCost: 0 }).flags.missing, true);
  assert.equal(analyzed({ retail: 0 }).flags.missing, true);
  assert.equal(analyzed({ description: '' }).flags.missing, true);
  assert.equal(analyzed({ margin: 0.75, caseCost: 15, pack: 1, retail: 10 }).flags.suspicious, false);
  assert.equal(analyzed({ margin: 0.7501, caseCost: 15, pack: 1, retail: 10 }).flags.suspicious, true);
  assert.equal(analyzed({ margin: 0.5, caseCost: 15.01, pack: 1, retail: 10 }).flags.suspicious, true);
});

test('hero selection is the top 10 percent of source rows, rounded up', () => {
  const items = Array.from({ length: 11 }, (_, index) => row({ id: String(index), revenue: index * 10 }));
  const report = Core.analyzeRows(items);
  assert.deepEqual(report.rows.filter(item => item.flags.hero).map(item => item.id), ['9', '10']);
  assert.equal(Core.analyzeRows(items, { heroPercent: 0 }).rows.filter(item => item.flags.hero).length, 0);
  assert.equal(Core.analyzeRows([row({ revenue: null })]).rows[0].flags.hero, false);
});

test('delist uses a strict 170-day boundary relative to the newest file date', () => {
  const newest = Core.parseDate('2026/12/01').day;
  const items = [
    row({ id: 'anchor', units: 20 }),
    row({ id: 'old', units: 3, ...atDay(newest - 171) }),
    row({ id: 'boundary', units: 3, ...atDay(newest - 170) }),
    row({ id: 'many', units: 3.01, ...atDay(newest - 171) }),
    row({ id: 'undated', units: 1, lastSold: '', lastSoldDay: null })
  ];
  const flags = Object.fromEntries(Core.analyzeRows(items).rows.map(item => [item.id, item.flags.delist]));
  assert.deepEqual(flags, { anchor: false, old: true, boundary: false, many: false, undated: false });
});

test('hidden-gem bounds and 77-day boundary are inclusive', () => {
  const newest = Core.parseDate('2026/12/01').day;
  const base = { retail: 10, caseCost: 6, pack: 1 };
  const items = [
    row({ ...base, id: 'anchor', units: 1 }),
    row({ ...base, id: 'lower', units: 30, margin: 0.45, ...atDay(newest - 77) }),
    row({ ...base, id: 'upper', units: 150, margin: 0.70, ...atDay(newest - 1) }),
    row({ ...base, id: 'too-old', units: 30, margin: 0.45, ...atDay(newest - 78) }),
    row({ ...base, id: 'too-many', units: 151, margin: 0.6 }),
    row({ ...base, id: 'low-margin', units: 30, margin: 0.449 }),
    row({ ...base, id: 'low-current', units: 30, margin: 0.5, caseCost: 6.01 })
  ];
  const flags = Object.fromEntries(Core.analyzeRows(items).rows.map(item => [item.id, item.flags.gem]));
  assert.deepEqual(flags, { anchor: false, lower: true, upper: true, 'too-old': false, 'too-many': false, 'low-margin': false, 'low-current': false });
});

test('low-margin seller requires revenue above the limit and current margin below it', () => {
  assert.equal(analyzed({ revenue: 2000, retail: 100, caseCost: 90, pack: 1 }).flags.lowMargin, false);
  assert.equal(analyzed({ revenue: 2000.01, retail: 100, caseCost: 90, pack: 1 }).flags.lowMargin, true);
  assert.equal(analyzed({ revenue: 2000.01, retail: 100, caseCost: 85, pack: 1 }).flags.lowMargin, false);
  assert.equal(analyzed({ revenue: 2000.01, retail: 100, caseCost: 90, pack: 1 }, { lowCurrentMargin: 5 }).flags.lowMargin, false);
});

test('decimal arithmetic does not exclude exact rule and filter boundaries', () => {
  assert.equal(analyzed({ caseCost: 2.4, pack: 3, retail: 0.8 }).flags.belowCost, true);
  assert.equal(analyzed({ retail: 3, caseCost: 1.8, pack: 1, units: 30, margin: 0.5 }).flags.gem, true);
  const raw = Core.parseCsv(rawCsv([standardRow({ 10: '53.08' })]));
  const items = Core.analyzeRows(Core.mapRows(raw, Core.POSITION_MAP)).rows;
  assert.equal(Core.filterRows(items, { marginMin: '53.08', marginMax: '53.08' }).length, 1);
});

test('suggested prices round upward to a cents digit of 9', () => {
  assert.equal(Core.suggestedPrice(1, 15), 1.19);
  assert.equal(Core.suggestedPrice(1.09, 0), 1.09);
  assert.equal(Core.suggestedPrice(1.10, 0), 1.19);
  assert.equal(Core.suggestedPrice(0, 15), null);
  assert.equal(Core.suggestedPrice(1, 100), null);
  for (const cost of [0.01, 1, 2.49, 20.99]) {
    const price = Core.suggestedPrice(cost, 15);
    assert.ok(price >= cost / 0.85 - 1e-10);
    assert.equal(Math.round(price * 100) % 10, 9);
  }
});

test('global filters combine all criteria and use row flags', () => {
  const report = Core.analyzeRows([
    row({ id: 'one', description: 'Fictional item A', upc: '000001', units: 40, margin: 0.5 }),
    row({ id: 'two', description: 'Fictional item B', upc: '000002', units: 10, margin: 0.2 })
  ]);
  const found = Core.filterRows(report.rows, { search: '000001', department: 'Fictional department', vendor: 'Fictional vendor', dateFrom: '2026-12-01', dateTo: '2026-12-01', marginMin: '50', marginMax: '50', unitsMin: '40', unitsMax: '40' });
  assert.deepEqual(found.map(item => item.id), ['one']);
  assert.equal(Core.filterRows(report.rows, { flag: 'hero' }).length, 1);
  assert.equal(Core.filterRows(report.rows, { dateFrom: '2026-12-02' }).length, 0);
});

test('action groups are ordered by the dollars of reported revenue represented', () => {
  const items = [
    { description: 'Fictional item A', upc: '', revenue: 100, profit: 10, flags: { hero: true } },
    { description: 'Fictional item B', upc: '', revenue: 500, profit: 10, flags: { missing: true } }
  ];
  assert.deepEqual(Core.makeActions(items).map(action => action.flag), ['missing', 'hero']);
});

test('duplicates remain separate in single view but are combined for comparisons', () => {
  const day = Core.parseDate('2026/12/01').day;
  const before = [
    row({ id: 'a', sourceRow: 2, upc: '0001', units: 10, revenue: 100, profit: 40, retail: 5, caseCost: 3, ...atDay(day - 5) }),
    row({ id: 'b', sourceRow: 3, upc: '0001', units: 5, revenue: 50, profit: 20, retail: 6, caseCost: 4, ...atDay(day) })
  ];
  const after = [row({ sourceRow: 2, upc: '0001', units: 20, revenue: 200, profit: 80, retail: 7, caseCost: 5 })];
  assert.equal(Core.analyzeRows(before).rows.length, 2);
  const comparison = Core.compare(before, after);
  assert.equal(comparison.before.rows.length, 1);
  assert.equal(comparison.before.rows[0].sourceCount, 2);
  assert.equal(comparison.before.rows[0].revenue, 150);
  assert.equal(comparison.before.rows[0].retail, 6);
  assert.equal(comparison.pairs[0].revenueDelta, 50);
  assert.equal(comparison.pairs[0].retailDelta, 1);
});

test('matching preserves leading zeros and only falls back to unambiguous blank-UPC names', () => {
  const a = row({ upc: '', description: 'Fictional item A' });
  const b = row({ upc: '0002', description: 'Fictional item A' });
  assert.equal(Core.compare([a], [b]).pairs[0].status, 'matched');
  const zeros = Core.compare([row({ upc: '0001' })], [row({ upc: '1' })]);
  assert.deepEqual(zeros.pairs.map(pair => pair.status).sort(), ['missing', 'new']);
  const ambiguous = Core.compare([a], [row({ upc: '0002', description: 'Fictional item A' }), row({ upc: '0003', description: 'Fictional item A', sourceRow: 3 })]);
  assert.deepEqual(ambiguous.pairs.map(pair => pair.status).sort(), ['missing', 'new', 'new']);
});

test('a missing numeric amount is not mistaken for zero in product deltas', () => {
  const comparison = Core.compare([row({ revenue: null })], [row({ revenue: 100 })]);
  assert.equal(comparison.pairs[0].revenueDelta, null);
});

test('what-if is a model based only on the entered change and current unit cost', () => {
  const item = analyzed({ retail: 10, caseCost: 4, pack: 1, units: 100, profit: 999 });
  assert.deepEqual(Core.whatIf(item, 12, -20), { projectedUnits: 80, baseline: 600, projected: 640, change: 40 });
  assert.equal(Core.whatIf(item, 12, -100).change, -600);
  assert.ok(Core.whatIf(item, 12, -101).error);
  assert.ok(Core.whatIf(item, 12, NaN).error);
  assert.ok(Core.whatIf(analyzed({ pack: 0 }), 12, 0).error);
});

test('offline example script and downloadable fictional CSV contain identical data', () => {
  const root = path.resolve(__dirname, '..');
  const csv = fs.readFileSync(path.join(root, 'sample/example.csv'), 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'sample/example-data.js'), 'utf8'), sandbox);
  assert.equal(sandbox.window.FICTIONAL_SAMPLE_CSV, csv);
  assert.equal(Core.checkStandardLayout(Core.parseCsv(csv)).ok, true);
});
