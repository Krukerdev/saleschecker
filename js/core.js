/* The analysis layer is deliberately independent of the page and of any network. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../vendor/papaparse.min.js'));
  } else {
    root.SalesCore = factory(root.Papa);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Papa) {
  'use strict';

  const DAY_MS = 86400000;
  const DEFAULT_SETTINGS = Object.freeze({
    suspiciousMargin: 75,
    suspiciousCostMultiple: 1.5,
    heroPercent: 10,
    delistUnits: 3,
    delistDays: 170,
    gemUnitsMin: 30,
    gemUnitsMax: 150,
    gemMarginMin: 45,
    gemMarginMax: 70,
    gemCurrentMarginMin: 40,
    gemDays: 77,
    lowRevenue: 2000,
    lowCurrentMargin: 15,
    targetMargin: 15
  });
  const FIELDS = Object.freeze([
    { key: 'department', label: 'Department', position: 0, required: false },
    { key: 'upc', label: 'UPC', position: 1, required: false },
    { key: 'description', label: 'Product description', position: 2, required: false },
    { key: 'units', label: 'Units or pounds sold', position: 3, required: true, numeric: true },
    { key: 'retail', label: 'Current retail price', position: 4, required: true, numeric: true },
    { key: 'caseCost', label: 'Cost per case', position: 5, required: true, numeric: true },
    { key: 'pack', label: 'Units per case', position: 6, required: true, numeric: true },
    { key: 'revenue', label: 'Actual revenue', position: 7, required: true, numeric: true },
    { key: 'totalCost', label: 'Total cost', position: 8, required: true, numeric: true },
    { key: 'profit', label: 'Reported profit', position: 9, required: true, numeric: true },
    { key: 'margin', label: 'Reported margin %', position: 10, required: true, numeric: true },
    { key: 'lastSold', label: 'Last-sold date', position: 12, required: false, date: true },
    { key: 'vendor', label: 'Vendor', position: 13, required: false }
  ]);
  const POSITION_MAP = Object.freeze(Object.fromEntries(FIELDS.map(field => [field.key, field.position])));
  const EXPECTED_HEADERS = [
    'department', 'upc', 'description', 'qtysold', 'retail', 'cost', 'pack',
    'extendedretail', 'extendedcost', 'profit', 'margin', 'reorder', 'vendorname'
  ];

  function parseNumber(value) {
    let text = String(value == null ? '' : value).trim();
    if (!text) return null;
    let parentheses = false;
    if (text.startsWith('(') && text.endsWith(')')) {
      parentheses = true;
      text = text.slice(1, -1).trim();
    }
    text = text.replace(/\s/g, '').replace(/\$/g, '');
    if (text.endsWith('%')) text = text.slice(0, -1);
    if (!/^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)$/.test(text)) return NaN;
    if (parentheses && /^[+-]/.test(text)) return NaN;
    const number = Number(text.replace(/,/g, '')) * (parentheses ? -1 : 1);
    return Number.isFinite(number) ? number : NaN;
  }

  // null means genuinely blank; undefined means that a nonblank value is invalid.
  function parseDate(value) {
    const text = String(value == null ? '' : value).trim();
    if (!text || /^\s*\/\s*\/\s*$/.test(text)) return null;
    const match = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(text);
    if (!match) return undefined;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(0);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCFullYear(year, month - 1, day);
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
    return { iso: `${match[1]}-${match[2]}-${match[3]}`, day: Math.floor(date.getTime() / DAY_MS) };
  }

  function decodeBuffer(buffer) {
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer), encoding: 'UTF-8' };
    } catch (_) {
      try { return { text: new TextDecoder('windows-1252').decode(buffer), encoding: 'Windows-1252' }; }
      catch (error) { throw new Error('The text could not be decoded as UTF-8 or Windows-1252. Try saving it in one of those formats.'); }
    }
  }

  function parseCsv(text) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('This file is empty. Choose a CSV with a header and at least one data row.');
    const parsed = Papa.parse(text.replace(/^\uFEFF/, ''), { delimiter: ',', skipEmptyLines: 'greedy' });
    if (parsed.errors.length) {
      const error = parsed.errors[0];
      const place = Number.isInteger(error.row) ? ` near row ${error.row + 1}` : '';
      throw new Error(`The CSV has a formatting problem${place}. Check for an unclosed or misplaced quotation mark and try again.`);
    }
    if (parsed.data.length < 2) throw new Error('The CSV needs a header row and at least one non-empty product row.');
    return { headers: parsed.data[0].map(value => String(value)), records: parsed.data.slice(1) };
  }

  function normalizedHeader(value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  function validateMapping(raw, mapping) {
    const problems = [];
    const selected = new Map();
    for (const field of FIELDS) {
      const index = mapping[field.key];
      if (index == null || index === -1) {
        if (field.required) problems.push(`Choose a column for ${field.label.toLowerCase()}.`);
        continue;
      }
      if (!Number.isInteger(index) || index < 0 || index >= raw.headers.length) {
        problems.push(`Choose an available column for ${field.label.toLowerCase()}.`);
        continue;
      }
      if (selected.has(index)) problems.push(`Use different columns for ${selected.get(index)} and ${field.label.toLowerCase()}.`);
      else selected.set(index, field.label.toLowerCase());
    }
    if (problems.length) return problems;
    let invalidCount = 0;
    for (let rowIndex = 0; rowIndex < raw.records.length; rowIndex++) {
      const record = raw.records[rowIndex];
      for (const field of FIELDS) {
        const index = mapping[field.key];
        if (index == null || index === -1 || (!field.numeric && !field.date)) continue;
        const value = record[index] == null ? '' : record[index];
        const invalid = field.numeric ? Number.isNaN(parseNumber(value)) : parseDate(value) === undefined;
        if (invalid) {
          invalidCount++;
          if (problems.length < 4) {
            problems.push(`Row ${rowIndex + 2}: ${field.label} must be ${field.date ? 'a date in YYYY/MM/DD format or blank' : 'a number or blank'}.`);
          }
        }
      }
    }
    if (invalidCount > problems.length) problems.push(`${invalidCount - problems.length} more values also need attention.`);
    return problems;
  }

  function checkStandardLayout(raw) {
    const problems = [];
    if (raw.headers.length !== 40) problems.push(`Expected 40 header columns, but found ${raw.headers.length}.`);
    else {
      if (EXPECTED_HEADERS.some((header, index) => normalizedHeader(raw.headers[index]) !== header)) {
        problems.push('The first 13 headers do not match the expected export layout.');
      }
      if (raw.headers.slice(14).some(header => header.trim() !== '')) problems.push('The final 26 headers should be blank.');
    }
    if (raw.headers.length >= 14) problems.push(...validateMapping(raw, POSITION_MAP));
    return { ok: problems.length === 0, problems };
  }

  function mapRows(raw, mapping) {
    const problems = validateMapping(raw, mapping);
    if (problems.length) throw new Error(problems.join(' '));
    return raw.records.map((record, index) => {
      const get = key => {
        const position = mapping[key];
        return position == null || position === -1 ? '' : (record[position] == null ? '' : String(record[position]));
      };
      const date = parseDate(get('lastSold'));
      const numeric = {};
      for (const field of FIELDS.filter(item => item.numeric)) numeric[field.key] = parseNumber(get(field.key));
      return {
        id: `row-${index + 2}`,
        sourceRow: index + 2,
        department: get('department').trim(),
        upc: get('upc').trim(),
        description: get('description').trim(),
        vendor: get('vendor').trim(),
        units: numeric.units,
        retail: numeric.retail,
        caseCost: numeric.caseCost,
        pack: numeric.pack,
        revenue: numeric.revenue,
        totalCost: numeric.totalCost,
        profit: numeric.profit,
        // The source column is a percentage: 45 and 45% both mean 45 percent.
        margin: numeric.margin == null ? null : numeric.margin / 100,
        lastSold: date ? date.iso : '',
        lastSoldDay: date ? date.day : null,
        missingNumeric: Object.keys(numeric).filter(key => numeric[key] == null)
      };
    });
  }

  // Avoid misclassifying mathematically equal decimal boundaries because of
  // binary floating-point representation (for example 2.4 / 3 versus 0.8).
  function tolerance(a, b) { return 1e-12 * Math.max(1, Math.abs(a), Math.abs(b)); }
  function atLeast(a, b) { return a >= b - tolerance(a, b); }
  function atMost(a, b) { return a <= b + tolerance(a, b); }
  function above(a, b) { return a > b + tolerance(a, b); }
  function below(a, b) { return a < b - tolerance(a, b); }

  function sum(rows, field) {
    return rows.reduce((total, row) => total + (Number.isFinite(row[field]) ? row[field] : 0), 0);
  }

  function knownSum(rows, field) {
    return rows.length && !rows.some(row => Number.isFinite(row[field])) ? null : sum(rows, field);
  }

  function unitCost(row) {
    return Number.isFinite(row.caseCost) && Number.isFinite(row.pack) && row.pack > 0 ? row.caseCost / row.pack : null;
  }

  function currentMargin(row, cost) {
    return row.retail > 0 && cost > 0 ? (row.retail - cost) / row.retail : null;
  }

  function suggestedPrice(cost, targetPercent) {
    if (!(cost > 0) || !Number.isFinite(targetPercent) || targetPercent < 0 || targetPercent >= 100) return null;
    const cents = cost / (1 - targetPercent / 100) * 100;
    // The next price with a 9 in the cents' final digit, never below the target.
    return (Math.ceil((cents - 9 - 1e-9) / 10) * 10 + 9) / 100;
  }

  function analyzeRows(inputRows, options) {
    const settings = Object.assign({}, DEFAULT_SETTINGS, options || {});
    let newestDay = null;
    for (const row of inputRows) {
      if (Number.isFinite(row.lastSoldDay) && (newestDay == null || row.lastSoldDay > newestDay)) newestDay = row.lastSoldDay;
    }
    const ranked = inputRows.map((row, index) => ({ row, index })).filter(item => Number.isFinite(item.row.revenue)).sort((a, b) => {
      const av = Number.isFinite(a.row.revenue) ? a.row.revenue : -Infinity;
      const bv = Number.isFinite(b.row.revenue) ? b.row.revenue : -Infinity;
      return bv - av || a.index - b.index;
    });
    const heroCount = Math.max(0, Math.min(ranked.length, Math.ceil(inputRows.length * settings.heroPercent / 100)));
    const heroes = new Set(ranked.slice(0, heroCount).map(item => item.index));
    const rows = inputRows.map((row, index) => {
      const cost = unitCost(row);
      const current = currentMargin(row, cost);
      const hasDate = Number.isFinite(row.lastSoldDay) && newestDay != null;
      const flags = {
        loss: row.caseCost > 0 && row.profit < 0,
        belowCost: row.caseCost > 0 && row.retail > 0 && cost != null && atLeast(cost, row.retail),
        missing: row.caseCost == null || row.caseCost === 0 || row.retail == null || row.retail === 0 || !row.description,
        suspicious: (row.margin != null && above(row.margin, settings.suspiciousMargin / 100)) ||
          (cost != null && Number.isFinite(row.retail) && above(cost, settings.suspiciousCostMultiple * row.retail)),
        hero: heroes.has(index),
        delist: row.units != null && atMost(row.units, settings.delistUnits) && hasDate && row.lastSoldDay < newestDay - settings.delistDays,
        gem: row.units != null && atLeast(row.units, settings.gemUnitsMin) && atMost(row.units, settings.gemUnitsMax) &&
          row.margin != null && atLeast(row.margin, settings.gemMarginMin / 100) && atMost(row.margin, settings.gemMarginMax / 100) &&
          current != null && atLeast(current, settings.gemCurrentMarginMin / 100) && hasDate && row.lastSoldDay >= newestDay - settings.gemDays,
        lowMargin: row.revenue != null && above(row.revenue, settings.lowRevenue) && current != null && below(current, settings.lowCurrentMargin / 100)
      };
      return Object.assign({}, row, {
        unitCost: cost,
        currentMargin: current,
        averagePrice: Number.isFinite(row.revenue) && Number.isFinite(row.units) && row.units !== 0 ? row.revenue / row.units : null,
        suggestedPrice: (flags.loss || flags.belowCost) ? suggestedPrice(cost, settings.targetMargin) : null,
        flags
      });
    });
    return { rows, newestDay, newestDate: newestDay == null ? '' : new Date(newestDay * DAY_MS).toISOString().slice(0, 10) };
  }

  function summary(rows) {
    const revenue = knownSum(rows, 'revenue');
    const profit = knownSum(rows, 'profit');
    return {
      revenue,
      cost: knownSum(rows, 'totalCost'),
      profit,
      margin: Number.isFinite(revenue) && revenue !== 0 && Number.isFinite(profit) ? profit / revenue : null,
      products: rows.length,
      units: knownSum(rows, 'units')
    };
  }

  function filterRows(rows, filters) {
    const f = filters || {};
    const search = String(f.search || '').trim().toLocaleLowerCase();
    const numberSet = value => value !== '' && value != null && Number.isFinite(Number(value));
    return rows.filter(row => {
      if (f.department && (row.department || 'Unassigned') !== f.department) return false;
      if (f.vendor && (row.vendor || 'Unassigned') !== f.vendor) return false;
      if (search && !`${row.description} ${row.upc}`.toLocaleLowerCase().includes(search)) return false;
      if (f.dateFrom && (!row.lastSold || row.lastSold < f.dateFrom)) return false;
      if (f.dateTo && (!row.lastSold || row.lastSold > f.dateTo)) return false;
      if (numberSet(f.marginMin) && (row.margin == null || !atLeast(row.margin, Number(f.marginMin) / 100))) return false;
      if (numberSet(f.marginMax) && (row.margin == null || !atMost(row.margin, Number(f.marginMax) / 100))) return false;
      if (numberSet(f.unitsMin) && (row.units == null || !atLeast(row.units, Number(f.unitsMin)))) return false;
      if (numberSet(f.unitsMax) && (row.units == null || !atMost(row.units, Number(f.unitsMax)))) return false;
      if (f.flag && !row.flags[f.flag]) return false;
      return true;
    });
  }

  function groupBy(rows, field) {
    const groups = new Map();
    for (const row of rows) {
      const name = row[field] || 'Unassigned';
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(row);
    }
    return Array.from(groups, ([name, members]) => Object.assign({ name, rows: members }, summary(members)))
      .sort((a, b) => (b.revenue ?? -Infinity) - (a.revenue ?? -Infinity) || a.name.localeCompare(b.name));
  }

  function productName(row) {
    return row.description || (row.upc ? `UPC ${row.upc}` : 'Unnamed product');
  }

  function makeActions(rows) {
    const definitions = [
      { flag: 'loss', title: 'Stop recorded losses', problem: 'Sold at a loss', action: 'Verify cost and pack size first, then review the price.' },
      { flag: 'belowCost', title: 'Review prices at cost', problem: 'Current price is at or below unit cost', action: 'Verify cost and pack size first before changing the price.' },
      { flag: 'lowMargin', title: 'Review thin margins', problem: 'High sales with a low current margin', action: 'Check the price and cost before making a change.' },
      { flag: 'suspicious', title: 'Check unusual numbers', problem: 'Margin or unit cost looks unusual', action: 'Check pack size, cost, and the reported margin.' },
      { flag: 'missing', title: 'Fill in missing details', problem: 'Cost, price, or product name is missing', action: 'Complete the missing product information.' },
      { flag: 'hero', title: 'Protect your top sellers', problem: 'These products lead on revenue', action: 'Keep these products available and monitor stock.' },
      { flag: 'gem', title: 'Give hidden gems a look', problem: 'Solid sales and healthy margins', action: 'Consider more visibility, then check the results.' },
      { flag: 'delist', title: 'Review slow sellers', problem: 'Few sold and no recent last-sold date', action: 'Check stock, seasonality, and local knowledge before delisting.' }
    ];
    return definitions.map((definition, priority) => {
      const products = rows.filter(row => row.flags[definition.flag]);
      return Object.assign({}, definition, {
        products,
        revenue: knownSum(products, 'revenue'),
        recordedLoss: definition.flag === 'loss' ? -sum(products, 'profit') : null,
        priority
      });
    }).filter(item => item.products.length)
      .sort((a, b) => (Number.isFinite(b.revenue) ? Math.abs(b.revenue) : -Infinity) - (Number.isFinite(a.revenue) ? Math.abs(a.revenue) : -Infinity) || a.priority - b.priority)
      .slice(0, 5);
  }

  function nameKey(value) {
    return String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  }

  // This is called only for comparison. Single-file views retain every source row.
  function combineRows(rows, fileKey) {
    const nameToUpcs = new Map();
    for (const row of rows) {
      const name = nameKey(row.description);
      if (name && row.upc) {
        if (!nameToUpcs.has(name)) nameToUpcs.set(name, new Set());
        nameToUpcs.get(name).add(row.upc);
      }
    }
    const groups = new Map();
    for (const row of rows) {
      const name = nameKey(row.description);
      const candidates = nameToUpcs.get(name);
      const resolvedUpc = row.upc || (candidates && candidates.size === 1 ? Array.from(candidates)[0] : '');
      const key = resolvedUpc ? `upc:${resolvedUpc}` : name ? `name:${name}` : `unknown:${fileKey}:${row.sourceRow}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    return Array.from(groups, ([key, members]) => {
      const newest = members.reduce((best, row) => {
        const a = Number.isFinite(row.lastSoldDay) ? row.lastSoldDay : -Infinity;
        const b = Number.isFinite(best.lastSoldDay) ? best.lastSoldDay : -Infinity;
        return a > b || (a === b && row.sourceRow > best.sourceRow) ? row : best;
      }, members[0]);
      const total = field => members.some(row => Number.isFinite(row[field])) ? sum(members, field) : null;
      const revenue = total('revenue');
      const profit = total('profit');
      const knownUpc = members.find(row => row.upc);
      const knownName = members.find(row => row.description);
      return Object.assign({}, newest, {
        id: `${fileKey}:${key}`,
        upc: newest.upc || (knownUpc ? knownUpc.upc : ''),
        description: newest.description || (knownName ? knownName.description : ''),
        aliases: Array.from(new Set(members.map(row => nameKey(row.description)).filter(Boolean))),
        units: total('units'),
        revenue,
        totalCost: total('totalCost'),
        profit,
        margin: revenue != null && revenue !== 0 && profit != null ? profit / revenue : null,
        sourceCount: members.length,
        missingNumeric: Array.from(new Set(members.flatMap(row => row.missingNumeric || [])))
      });
    });
  }

  function pairRows(beforeRows, afterRows) {
    const pairs = [];
    const matchedBefore = new Set();
    const matchedAfter = new Set();
    const afterByUpc = new Map();
    afterRows.forEach((row, index) => { if (row.upc) afterByUpc.set(row.upc, index); });
    function pair(beforeIndex, afterIndex) {
      matchedBefore.add(beforeIndex);
      matchedAfter.add(afterIndex);
      pairs.push({ before: beforeRows[beforeIndex], after: afterRows[afterIndex], status: 'matched' });
    }
    beforeRows.forEach((row, index) => {
      const other = row.upc ? afterByUpc.get(row.upc) : undefined;
      if (other !== undefined) pair(index, other);
    });
    const afterByName = new Map();
    afterRows.forEach((row, index) => {
      if (matchedAfter.has(index)) return;
      for (const name of row.aliases || [nameKey(row.description)]) {
        if (!name) continue;
        if (!afterByName.has(name)) afterByName.set(name, new Set());
        afterByName.get(name).add(index);
      }
    });
    const candidatesByBefore = new Map();
    const candidatesByAfter = new Map();
    beforeRows.forEach((row, index) => {
      if (matchedBefore.has(index)) return;
      const candidates = new Set();
      for (const name of row.aliases || [nameKey(row.description)]) {
        for (const other of afterByName.get(name) || []) {
          if (!row.upc || !afterRows[other].upc) candidates.add(other);
        }
      }
      candidatesByBefore.set(index, candidates);
      for (const other of candidates) {
        if (!candidatesByAfter.has(other)) candidatesByAfter.set(other, new Set());
        candidatesByAfter.get(other).add(index);
      }
    });
    for (const [index, candidates] of candidatesByBefore) {
      if (candidates.size !== 1) continue;
      const other = Array.from(candidates)[0];
      if (candidatesByAfter.get(other).size === 1 && !matchedAfter.has(other)) pair(index, other);
    }
    beforeRows.forEach((row, index) => { if (!matchedBefore.has(index)) pairs.push({ before: row, after: null, status: 'missing' }); });
    afterRows.forEach((row, index) => { if (!matchedAfter.has(index)) pairs.push({ before: null, after: row, status: 'new' }); });
    return pairs.map((item, index) => {
      const before = item.before;
      const after = item.after;
      const numericDelta = field => {
        if ((before && !Number.isFinite(before[field])) || (after && !Number.isFinite(after[field]))) return null;
        return (after ? after[field] : 0) - (before ? before[field] : 0);
      };
      const onlyIfBoth = field => before && after && Number.isFinite(before[field]) && Number.isFinite(after[field]) ? after[field] - before[field] : null;
      return Object.assign(item, {
        id: `pair-${index}`,
        description: productName(after || before),
        upc: (after && after.upc) || (before && before.upc) || '',
        revenueDelta: numericDelta('revenue'),
        profitDelta: numericDelta('profit'),
        unitsDelta: numericDelta('units'),
        marginDelta: onlyIfBoth('margin'),
        retailDelta: onlyIfBoth('retail'),
        caseCostDelta: onlyIfBoth('caseCost'),
        unitCostDelta: onlyIfBoth('unitCost')
      });
    });
  }

  function compare(beforeRows, afterRows, settings) {
    const before = analyzeRows(combineRows(beforeRows, 'before'), settings);
    const after = analyzeRows(combineRows(afterRows, 'after'), settings);
    return { before, after, pairs: pairRows(before.rows, after.rows) };
  }

  function filterPairs(pairs, filters) {
    return pairs.filter(pair => filterRows([pair.before, pair.after].filter(Boolean), filters).length > 0);
  }

  function whatIf(row, price, expectedPercent) {
    if (!row || !(row.retail > 0) || !(row.unitCost > 0) || !Number.isFinite(row.units) || row.units < 0) {
      return { error: 'This product needs a positive current price, a usable unit cost, and non-negative units.' };
    }
    if (!Number.isFinite(price) || price <= 0) return { error: 'Enter a new price greater than zero.' };
    if (!Number.isFinite(expectedPercent) || expectedPercent < -100) return { error: 'Enter an expected unit change of -100% or more.' };
    const projectedUnits = row.units * (1 + expectedPercent / 100);
    const baseline = (row.retail - row.unitCost) * row.units;
    const projected = (price - row.unitCost) * projectedUnits;
    return { projectedUnits, baseline, projected, change: projected - baseline };
  }

  return {
    DEFAULT_SETTINGS, FIELDS, POSITION_MAP, parseNumber, parseDate, decodeBuffer, parseCsv,
    validateMapping, checkStandardLayout, mapRows, unitCost, currentMargin,
    suggestedPrice, analyzeRows, summary, filterRows, groupBy, productName,
    makeActions, combineRows, pairRows, compare, filterPairs, whatIf, sum
  };
});
