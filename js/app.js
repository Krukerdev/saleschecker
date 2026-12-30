/* All file reading, calculations, charts, and exports stay in this browser tab. */
(function () {
  'use strict';

  const Core = window.SalesCore;
  const $ = id => document.getElementById(id);
  const state = {
    files: [], activeId: null, beforeId: null, afterId: null, mode: 'single',
    settings: Object.assign({}, Core.DEFAULT_SETTINGS), tables: Object.create(null), nextId: 1,
    visibleRows: [], mapping: null
  };
  const charts = Object.create(null);
  let importQueue = Promise.resolve();
  let renderTimer;

  const moneyWhole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  const moneyCents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const numberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
  const percentFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
  const valid = value => typeof value === 'number' && Number.isFinite(value);
  const money = (value, cents) => valid(value) ? (cents ? moneyCents : moneyWhole).format(value) : '—';
  const num = value => valid(value) ? numberFormat.format(value) : '—';
  const pct = value => valid(value) ? `${percentFormat.format(value * 100)}%` : '—';
  const signedMoney = (value, cents) => !valid(value) ? '—' : value > 0 ? `+${money(value, cents)}` : money(value, cents);
  const signedNum = value => !valid(value) ? '—' : value > 0 ? `+${num(value)}` : num(value);
  const signedPp = value => !valid(value) ? '—' : `${value > 0 ? '+' : ''}${percentFormat.format(value * 100)} pp`;
  const dateLabel = value => {
    if (!value) return '—';
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(date);
  };
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  };
  const clear = node => node.replaceChildren();
  const icon = name => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.setAttribute('aria-hidden', 'true');
    svg.append(use);
    return svg;
  };
  function notify(text, tone) {
    const notice = $('notice');
    notice.textContent = text;
    notice.className = `notice${tone ? ` is-${tone}` : ''}`;
    notice.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    notice.hidden = !text;
  }
  function activeFile() { return state.files.find(file => file.id === state.activeId); }
  function fileById(id) { return state.files.find(file => file.id === id); }
  function option(value, text) {
    const node = document.createElement('option');
    node.value = value;
    node.textContent = text;
    return node;
  }

  function readBuffer(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Your browser could not read the file. Check its permissions and try again.'));
      reader.onabort = () => reject(new Error('Reading the file was cancelled. Please try again.'));
      reader.onload = () => resolve(reader.result);
      try { reader.readAsArrayBuffer(file); }
      catch (_) { reject(new Error('Your browser could not open this file. Please choose it again.')); }
    });
  }
  function addParsedFile(name, raw, mapping, encoding, fictional) {
    const rows = Core.mapRows(raw, mapping);
    const file = { id: `file-${state.nextId++}`, name, rows, encoding, fictional: !!fictional, mapped: mapping !== Core.POSITION_MAP };
    state.files.push(file);
    state.activeId = file.id;
    if (state.files.length >= 2) {
      if (!fileById(state.beforeId)) state.beforeId = state.files[0].id;
      if (!fileById(state.afterId) || state.afterId === state.beforeId) state.afterId = state.files.find(item => item.id !== state.beforeId).id;
    }
    render();
    return file;
  }
  async function importFiles(files) {
    const successes = [];
    const failures = [];
    for (const file of files) {
      try {
        notify(`Reading ${file.name} on this device…`);
        const decoded = Core.decodeBuffer(await readBuffer(file));
        const raw = Core.parseCsv(decoded.text);
        const layout = Core.checkStandardLayout(raw);
        let mapping = Core.POSITION_MAP;
        if (!layout.ok) {
          mapping = await askForMapping(file.name, raw, layout.problems);
          if (!mapping) { failures.push(`${file.name}: import cancelled.`); continue; }
        }
        addParsedFile(file.name, raw, mapping, decoded.encoding, false);
        successes.push(`${file.name}${decoded.encoding === 'Windows-1252' ? ' (read as Windows-1252)' : ''}`);
      } catch (error) {
        failures.push(`${file.name}: ${error && error.message ? error.message : 'The file could not be read. Please try another CSV.'}`);
      }
    }
    const messages = [];
    if (successes.length) messages.push(`Ready: ${successes.join(', ')}.`);
    if (failures.length) messages.push(...failures);
    notify(messages.join(' '), failures.length ? 'error' : 'success');
  }
  function queueFiles(files) {
    if (!files || !files.length) return;
    const list = Array.from(files);
    importQueue = importQueue.then(() => importFiles(list)).catch(() => notify('Something went wrong while reading the files. Please try again.', 'error'));
  }
  document.querySelectorAll('[data-choose-files]').forEach(button => button.addEventListener('click', () => $('file-input').click()));
  $('file-input').addEventListener('change', event => { queueFiles(event.target.files); event.target.value = ''; });
  document.addEventListener('dragover', event => { if (event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files')) { event.preventDefault(); $('drop-zone').classList.add('is-dragging'); } });
  document.addEventListener('dragleave', event => { if (!event.relatedTarget) $('drop-zone').classList.remove('is-dragging'); });
  document.addEventListener('drop', event => {
    event.preventDefault();
    $('drop-zone').classList.remove('is-dragging');
    if (event.dataTransfer) queueFiles(event.dataTransfer.files);
  });
  $('try-example').addEventListener('click', () => {
    try {
      const raw = Core.parseCsv(window.FICTIONAL_SAMPLE_CSV);
      if (!Core.checkStandardLayout(raw).ok) throw new Error('The fictional example is not in the expected format.');
      addParsedFile('Fictional example', raw, Core.POSITION_MAP, 'UTF-8', true);
      notify('You are viewing entirely made-up example data. Add your own CSV whenever you are ready.', 'success');
    } catch (error) { notify(`The example could not be opened. ${error.message}`, 'error'); }
  });

  function askForMapping(name, raw, problems) {
    return new Promise(resolve => {
      state.mapping = { raw, resolve };
      $('mapping-description').textContent = `${name} does not match the expected layout. Choose the correct column for each field.`;
      $('mapping-reasons').textContent = problems.slice(0, 4).join(' ');
      $('mapping-error').hidden = true;
      const grid = $('mapping-grid');
      clear(grid);
      for (const field of Core.FIELDS) {
        const label = el('label', '', `${field.label}${field.required ? ' *' : ''}`);
        const select = document.createElement('select');
        select.name = field.key;
        select.append(option('-1', field.required ? 'Choose a column…' : 'Not in this file'));
        raw.headers.forEach((header, index) => select.append(option(String(index), `Column ${index + 1} — ${header.trim() || '(blank header)'}`)));
        label.append(select);
        grid.append(label);
      }
      $('mapping-dialog').showModal();
    });
  }
  function finishMapping(mapping) {
    const context = state.mapping;
    state.mapping = null;
    if ($('mapping-dialog').open) $('mapping-dialog').close();
    clear($('mapping-grid'));
    $('mapping-reasons').textContent = '';
    $('mapping-description').textContent = 'This file does not match the expected layout. Choose the correct column for each field.';
    $('mapping-error').textContent = '';
    if (context) context.resolve(mapping);
  }
  $('mapping-form').addEventListener('submit', event => {
    event.preventDefault();
    if (!state.mapping) return;
    const mapping = {};
    for (const field of Core.FIELDS) mapping[field.key] = Number(event.currentTarget.elements.namedItem(field.key).value);
    const problems = Core.validateMapping(state.mapping.raw, mapping);
    if (problems.length) {
      $('mapping-error').textContent = problems.join(' ');
      $('mapping-error').hidden = false;
      return;
    }
    finishMapping(mapping);
  });
  $('cancel-mapping').addEventListener('click', () => finishMapping(null));
  $('cancel-mapping-bottom').addEventListener('click', () => finishMapping(null));
  $('mapping-dialog').addEventListener('cancel', event => { event.preventDefault(); finishMapping(null); });

  function fillSettings(settings) {
    const form = $('settings-form');
    for (const key of Object.keys(Core.DEFAULT_SETTINGS)) form.elements.namedItem(key).value = settings[key];
    $('settings-error').hidden = true;
  }
  $('open-settings').addEventListener('click', () => { fillSettings(state.settings); $('settings-dialog').showModal(); });
  $('close-settings').addEventListener('click', () => $('settings-dialog').close());
  $('reset-settings').addEventListener('click', () => fillSettings(Core.DEFAULT_SETTINGS));
  $('settings-form').addEventListener('submit', event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const settings = {};
    for (const key of Object.keys(Core.DEFAULT_SETTINGS)) settings[key] = Number(form.elements.namedItem(key).value);
    let message = '';
    if (settings.gemUnitsMin > settings.gemUnitsMax) message = 'The minimum hidden-gem units cannot be greater than the maximum.';
    else if (settings.gemMarginMin > settings.gemMarginMax) message = 'The minimum hidden-gem margin cannot be greater than the maximum.';
    else if (settings.targetMargin >= 100 || settings.targetMargin < 0) message = 'The target margin must be at least 0% and less than 100%.';
    if (message) { $('settings-error').textContent = message; $('settings-error').hidden = false; return; }
    state.settings = settings;
    $('settings-dialog').close();
    notify('Rule settings updated for this browser tab.', 'success');
    render();
  });
  $('theme-toggle').addEventListener('click', () => {
    const current = document.documentElement.dataset.theme || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = current === 'dark' ? 'light' : 'dark';
    if (state.files.length) renderReport();
  });

  function updateFileOptions() {
    for (const id of ['active-file', 'before-file', 'after-file']) {
      const select = $(id);
      clear(select);
      state.files.forEach(file => select.append(option(file.id, `${file.name}${file.fictional ? ' · fictional' : ''}`)));
    }
    $('active-file').value = state.activeId || '';
    $('before-file').value = state.beforeId || '';
    $('after-file').value = state.afterId || '';
  }
  $('active-file').addEventListener('change', event => { state.activeId = event.target.value; render(); });
  $('rename-file').addEventListener('click', () => {
    const file = activeFile();
    if (!file) return;
    $('rename-input').value = file.name;
    $('rename-dialog').showModal();
    $('rename-input').select();
  });
  $('rename-form').addEventListener('submit', event => {
    event.preventDefault();
    const file = activeFile();
    const value = $('rename-input').value.trim();
    if (!file || !value) return;
    file.name = value;
    $('rename-dialog').close();
    render();
  });
  $('cancel-rename').addEventListener('click', () => $('rename-dialog').close());
  $('cancel-rename-bottom').addEventListener('click', () => $('rename-dialog').close());
  $('rename-dialog').addEventListener('close', () => { $('rename-input').value = ''; });
  $('remove-file').addEventListener('click', () => {
    const file = activeFile();
    if (!file || !window.confirm(`Remove “${file.name}” from this tab? The original file on your device will not be changed.`)) return;
    state.files = state.files.filter(item => item.id !== file.id);
    state.activeId = state.files.length ? state.files[0].id : null;
    if (state.files.length < 2) { state.mode = 'single'; state.beforeId = null; state.afterId = null; }
    else {
      if (!fileById(state.beforeId)) state.beforeId = state.files[0].id;
      if (!fileById(state.afterId) || state.afterId === state.beforeId) state.afterId = state.files.find(item => item.id !== state.beforeId).id;
    }
    notify('File removed from this tab. The original file was not changed.', 'success');
    render();
  });
  function selectMode(mode) {
    if (mode === 'compare' && state.files.length < 2) {
      notify('Add at least two files to compare them.', 'error');
      return;
    }
    state.mode = mode;
    render();
    if (mode === 'compare') $('compare-heading').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  $('single-tab').addEventListener('click', () => selectMode('single'));
  $('compare-tab').addEventListener('click', () => selectMode('compare'));
  $('nav-compare').addEventListener('click', () => selectMode('compare'));
  for (const [id, key, other] of [['before-file', 'beforeId', 'afterId'], ['after-file', 'afterId', 'beforeId']]) {
    $(id).addEventListener('change', event => {
      state[key] = event.target.value;
      if (state[key] === state[other]) state[other] = state.files.find(file => file.id !== state[key]).id;
      render();
    });
  }

  const filterIds = {
    search: 'filter-search', department: 'filter-department', vendor: 'filter-vendor', flag: 'filter-flag',
    dateFrom: 'filter-date-from', dateTo: 'filter-date-to', marginMin: 'filter-margin-min', marginMax: 'filter-margin-max',
    unitsMin: 'filter-units-min', unitsMax: 'filter-units-max'
  };
  function getFilters() { return Object.fromEntries(Object.entries(filterIds).map(([key, id]) => [key, $(id).value])); }
  function updateFilterOptions(rows) {
    for (const [field, id, all] of [['department', 'filter-department', 'All departments'], ['vendor', 'filter-vendor', 'All vendors']]) {
      const select = $(id);
      const current = select.value;
      const values = Array.from(new Set(rows.map(row => row[field] || 'Unassigned'))).sort((a, b) => a.localeCompare(b));
      clear(select);
      select.append(option('', all));
      values.forEach(value => select.append(option(value, value)));
      select.value = values.includes(current) ? current : '';
    }
  }
  function queueRender() { clearTimeout(renderTimer); renderTimer = setTimeout(renderReport, 100); }
  Object.values(filterIds).forEach(id => {
    const node = $(id);
    node.addEventListener(node.tagName === 'SELECT' ? 'change' : 'input', queueRender);
  });
  $('clear-filters').addEventListener('click', () => { Object.values(filterIds).forEach(id => { $(id).value = ''; }); renderReport(); });

  // Cells are built with textContent, never with CSV-derived HTML.
  function downloadTable(config, sorted) {
    const columns = config.exportColumns || config.columns;
    const data = sorted.map(row => columns.map(column => {
      const value = (column.exportValue || column.value)(row);
      return value == null || (typeof value === 'number' && !Number.isFinite(value)) ? '' : value;
    }));
    const csv = Papa.unparse({ fields: columns.map(column => column.label), data }, { escapeFormulae: /^(?:[\t\r\n]|[ \t\r\n]*[=+\-@])/ });
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
    link.href = url;
    link.download = `${config.filename || 'filtered-report'}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function renderTable(id, config) {
    const container = $(id);
    const tableState = state.tables[id] || (state.tables[id] = { sortKey: config.defaultSort || config.columns[0].key, dir: config.defaultDir || 'asc', page: 0 });
    const sortColumn = config.columns.find(column => column.key === tableState.sortKey) || config.columns[0];
    const sorted = config.rows.map((row, index) => ({ row, index })).sort((a, b) => {
      const av = (sortColumn.sortValue || sortColumn.value)(a.row);
      const bv = (sortColumn.sortValue || sortColumn.value)(b.row);
      if (av == null || (typeof av === 'number' && !Number.isFinite(av))) return bv == null || (typeof bv === 'number' && !Number.isFinite(bv)) ? a.index - b.index : 1;
      if (bv == null || (typeof bv === 'number' && !Number.isFinite(bv))) return -1;
      const order = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' });
      return order ? order * (tableState.dir === 'asc' ? 1 : -1) : a.index - b.index;
    }).map(item => item.row);
    const pageSize = state.printing ? Math.max(1, sorted.length) : 8;
    const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
    tableState.page = Math.max(0, Math.min(tableState.page, pages - 1));
    const start = tableState.page * pageSize;
    clear(container);
    const shell = el('div', 'table-shell');
    const header = el('div', 'table-header');
    const titleWrap = el('div');
    titleWrap.append(el('h3', '', config.title));
    if (config.subtitle) titleWrap.append(el('p', '', config.subtitle));
    const exportButton = el('button', 'export-button');
    exportButton.type = 'button';
    exportButton.append(icon('download'), document.createTextNode('Export CSV'));
    exportButton.disabled = !sorted.length;
    exportButton.addEventListener('click', () => downloadTable(config, sorted));
    header.append(titleWrap, exportButton);
    const scroll = el('div', 'table-scroll');
    const table = document.createElement('table');
    const thead = document.createElement('thead');
    const headingRow = document.createElement('tr');
    config.columns.forEach(column => {
      const th = document.createElement('th');
      th.scope = 'col';
      if (tableState.sortKey === column.key) th.setAttribute('aria-sort', tableState.dir === 'asc' ? 'ascending' : 'descending');
      const button = document.createElement('button');
      button.type = 'button';
      button.append(document.createTextNode(column.label));
      const arrow = el('span', 'sort-arrow', tableState.sortKey === column.key ? (tableState.dir === 'asc' ? '↑' : '↓') : '↕');
      arrow.setAttribute('aria-hidden', 'true');
      button.append(arrow);
      button.addEventListener('click', () => {
        if (tableState.sortKey === column.key) tableState.dir = tableState.dir === 'asc' ? 'desc' : 'asc';
        else { tableState.sortKey = column.key; tableState.dir = column.initialDir || 'asc'; }
        tableState.page = 0;
        renderTable(id, config);
      });
      th.append(button);
      headingRow.append(th);
    });
    thead.append(headingRow);
    const tbody = document.createElement('tbody');
    if (!sorted.length) {
      const row = document.createElement('tr');
      const td = el('td', 'table-empty', config.empty || 'No rows match the current filters.');
      td.colSpan = config.columns.length;
      row.append(td);
      tbody.append(row);
    } else {
      sorted.slice(start, start + pageSize).forEach(rowData => {
        const row = document.createElement('tr');
        config.columns.forEach(column => {
          const td = document.createElement('td');
          if (column.render) column.render(td, rowData);
          else {
            const value = column.value(rowData);
            td.textContent = column.format ? column.format(value) : (value == null || value === '' ? '—' : String(value));
          }
          row.append(td);
        });
        tbody.append(row);
      });
    }
    table.append(thead, tbody);
    scroll.append(table);
    const footer = el('div', 'table-footer');
    footer.append(el('span', '', sorted.length ? `${start + 1}–${Math.min(start + pageSize, sorted.length)} of ${num(sorted.length)} rows` : '0 rows'));
    const pagination = el('div', 'pagination');
    const prev = el('button', '', '‹'); prev.type = 'button'; prev.setAttribute('aria-label', `Previous page of ${config.title}`); prev.disabled = tableState.page === 0;
    const next = el('button', '', '›'); next.type = 'button'; next.setAttribute('aria-label', `Next page of ${config.title}`); next.disabled = tableState.page >= pages - 1;
    prev.addEventListener('click', () => { tableState.page--; renderTable(id, config); });
    next.addEventListener('click', () => { tableState.page++; renderTable(id, config); });
    pagination.append(prev, el('span', 'page-current', `${tableState.page + 1} / ${pages}`), next);
    footer.append(pagination);
    shell.append(header, scroll, footer);
    container.append(shell);
  }

  const flagDefinitions = [
    ['loss', 'Loss', 'danger'], ['belowCost', 'At / below cost', 'danger'],
    ['suspicious', 'Check pack / margin', 'warning'], ['missing', 'Missing data', 'warning'],
    ['lowMargin', 'Low margin', 'warning'], ['delist', 'Delist review', 'warning'],
    ['hero', 'Hero', ''], ['gem', 'Hidden gem', '']
  ];
  function flagText(row) { return flagDefinitions.filter(([key]) => row.flags && row.flags[key]).map(([, label]) => label).join(', '); }
  function renderFlags(td, row) {
    const wrap = el('div', 'flag-list');
    for (const [key, label, tone] of flagDefinitions) {
      if (row.flags && row.flags[key]) wrap.append(el('span', `flag-badge${tone ? ` ${tone}` : ''}`, label));
    }
    if (!wrap.childNodes.length) wrap.append(el('span', '', '—'));
    td.append(wrap);
  }
  function productCell(td, row) {
    td.append(el('span', 'cell-main', Core.productName(row)));
    const details = [];
    if (row.upc) details.push(`UPC ${row.upc}`);
    if (row.sourceRow) details.push(`row ${row.sourceRow}`);
    if (details.length) td.append(el('span', 'cell-sub', details.join(' · ')));
  }
  const productCol = { key: 'product', label: 'Product', value: row => Core.productName(row), render: productCell };
  const upcCol = { key: 'upc', label: 'UPC', value: row => row.upc };
  const departmentCol = { key: 'department', label: 'Department', value: row => row.department || 'Unassigned' };
  const vendorCol = { key: 'vendor', label: 'Vendor', value: row => row.vendor || 'Unassigned' };
  const unitsCol = { key: 'units', label: 'Units', value: row => row.units, format: num, initialDir: 'desc' };
  const revenueCol = { key: 'revenue', label: 'Revenue', value: row => row.revenue, format: money, initialDir: 'desc' };
  const profitCol = { key: 'profit', label: 'Profit', value: row => row.profit, format: money, initialDir: 'desc', render(td, row) { td.textContent = money(row.profit); if (row.profit < 0) td.classList.add('money-negative'); } };
  const marginCol = { key: 'margin', label: 'Reported margin', value: row => row.margin, format: pct, initialDir: 'desc', exportValue: row => row.margin == null ? '' : row.margin * 100 };
  const currentMarginCol = { key: 'currentMargin', label: 'Current margin', value: row => row.currentMargin, format: pct, initialDir: 'desc', exportValue: row => row.currentMargin == null ? '' : row.currentMargin * 100 };
  const dateCol = { key: 'lastSold', label: 'Last sold', value: row => row.lastSold, format: dateLabel };
  const flagsCol = { key: 'flags', label: 'Flags', value: flagText, render: renderFlags };
  const retailCol = { key: 'retail', label: 'Current price', value: row => row.retail, format: value => money(value, true), initialDir: 'desc' };
  const unitCostCol = { key: 'unitCost', label: 'Unit cost', value: row => row.unitCost, format: value => money(value, true), initialDir: 'desc' };

  function renderSummary(rows, file) {
    const summary = Core.summary(rows);
    const data = [
      ['Revenue', money(summary.revenue), 'Actual sales in file', 'bars'],
      ['Cost', money(summary.cost), 'Reported total cost', 'box'],
      ['Profit', money(summary.profit), 'Reported gross profit', 'bolt'],
      ['Margin', pct(summary.margin), 'Profit ÷ revenue', 'grid'],
      ['Products', num(summary.products), 'Source rows, not unique UPCs', 'box'],
      ['Units', num(summary.units), 'Units or pounds sold', 'bars']
    ];
    const root = $('summary-cards'); clear(root);
    data.forEach(([label, value, help, glyph]) => {
      const card = el('div', 'summary-card');
      const top = el('div', 'summary-card-top');
      const tick = el('span', 'summary-tick'); tick.append(icon(glyph));
      top.append(el('span', 'summary-label', label), tick);
      card.append(top, el('div', 'summary-value', value), el('div', 'summary-help', help));
      root.append(card);
    });
    $('row-count').textContent = `${num(rows.length)} ${rows.length === 1 ? 'ROW' : 'ROWS'} SHOWN`;
    $('summary-caption').textContent = file.fictional ? 'A look at the entirely made-up example data.' : 'The numbers that matter, in one place.';
  }
  function renderActions(rows) {
    const root = $('action-cards'); clear(root);
    const actions = Core.makeActions(rows);
    if (!actions.length) { root.append(el('div', 'empty-card', 'No actions to show for the current filters.')); return; }
    actions.forEach((action, index) => {
      const tone = ['loss', 'belowCost'].includes(action.flag) ? 'danger' : ['suspicious', 'missing', 'delist', 'lowMargin'].includes(action.flag) ? 'warning' : '';
      const card = el('article', `action-card${tone ? ` tone-${tone}` : ''}`);
      const top = el('div', 'action-top');
      const symbol = el('span', 'action-icon'); symbol.append(icon(tone ? 'bolt' : 'bars'));
      top.append(symbol, el('span', 'action-index', `0${index + 1} / ACTION`));
      const names = action.products.slice(0, 3).map(Core.productName).join(', ');
      const more = action.products.length > 3 ? `, +${action.products.length - 3} more` : '';
      const products = `${num(action.products.length)} ${action.products.length === 1 ? 'product' : 'products'}: ${names}${more}`;
      const bottom = el('div', 'action-bottom');
      const value = el('div', 'action-value', money(action.revenue));
      value.append(document.createTextNode(' '), el('small', '', 'revenue represented'));
      bottom.append(value);
      if (action.recordedLoss != null) bottom.append(el('span', 'action-products', `${money(action.recordedLoss)} recorded loss`));
      bottom.append(el('p', 'action-instruction', action.action));
      card.append(top, el('h3', '', action.title), el('p', 'action-problem', action.problem), el('p', 'action-products', products), bottom);
      root.append(card);
    });
  }
  function renderRankedList(id, rows, options) {
    const root = $(id); clear(root);
    if (!rows.length) { root.append(el('div', 'rank-empty', options.empty || 'Nothing to show for these filters.')); return; }
    rows.forEach((row, index) => {
      const item = el('div', 'ranked-row');
      const name = el('span', 'rank-name', options.name(row));
      const sub = options.sub && options.sub(row);
      if (sub) name.append(el('small', '', sub));
      const value = options.value(row);
      const amount = el('span', `rank-value${options.delta && value < 0 ? ' negative' : options.delta && value > 0 ? ' positive' : ''}`, options.delta ? signedMoney(value) : money(value));
      item.append(el('span', 'rank-number', String(index + 1).padStart(2, '0')), name, amount);
      root.append(item);
    });
  }
  function cssColor(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function destroyChart(id) { if (charts[id]) { charts[id].destroy(); delete charts[id]; } }
  function destroyCharts() { Object.keys(charts).forEach(destroyChart); }
  function chartSetup(id, count) {
    destroyChart(id);
    const canvas = $(id);
    const empty = $(`${id}-empty`);
    canvas.hidden = !count;
    empty.hidden = !!count;
    return count && window.Chart ? canvas : null;
  }
  function shortLabel(value, limit) { const text = String(value); return text.length > limit ? `${text.slice(0, limit - 1)}…` : text; }
  function renderBarChart(id, rows, label, value) {
    const items = rows.slice(0, 10);
    const canvas = chartSetup(id, items.length);
    if (!canvas) return;
    const accent = cssColor('--accent');
    const muted = cssColor('--muted');
    const line = cssColor('--line');
    charts[id] = new Chart(canvas, {
      type: 'bar',
      data: { labels: items.map(item => shortLabel(label(item), 26)), datasets: [{ label: 'Revenue', data: items.map(value), backgroundColor: accent, borderRadius: 4, maxBarThickness: 17 }] },
      options: {
        animation: false, responsive: true, maintainAspectRatio: false, indexAxis: 'y',
        plugins: { legend: { display: false }, tooltip: { callbacks: { title: contexts => label(items[contexts[0].dataIndex]), label: context => ` Revenue: ${money(context.raw)}` } } },
        scales: {
          x: { beginAtZero: true, grid: { color: line }, border: { display: false }, ticks: { color: muted, maxTicksLimit: 5, font: { size: 10 }, callback: tick => money(Number(tick)) } },
          y: { grid: { display: false }, border: { display: false }, ticks: { color: muted, font: { size: 10 } } }
        }
      }
    });
  }
  function renderScatter(rows) {
    const points = rows.filter(row => valid(row.units) && valid(row.margin));
    const canvas = chartSetup('scatter-chart', points.length);
    if (!canvas) return;
    const categories = [
      { label: 'Other', color: cssColor('--muted'), rows: [] },
      { label: 'Hero / gem', color: cssColor('--accent'), rows: [] },
      { label: 'Needs review', color: cssColor('--amber'), rows: [] },
      { label: 'Price problem', color: cssColor('--red'), rows: [] }
    ];
    points.forEach(row => {
      const index = row.flags.loss || row.flags.belowCost ? 3 : row.flags.suspicious || row.flags.missing || row.flags.delist || row.flags.lowMargin ? 2 : row.flags.hero || row.flags.gem ? 1 : 0;
      categories[index].rows.push(row);
    });
    charts['scatter-chart'] = new Chart(canvas, {
      type: 'scatter',
      data: { datasets: categories.map(category => ({ label: category.label, data: category.rows.map(row => ({ x: row.units, y: row.margin * 100, row })), backgroundColor: category.color, pointRadius: 4.5, pointHoverRadius: 6 })) },
      options: {
        animation: false, responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: context => { const point = context.raw; return `${Core.productName(point.row)}: ${num(point.x)} units, ${percentFormat.format(point.y)}% margin`; }, afterLabel: context => flagText(context.raw.row) || 'No flags' } } },
        scales: {
          x: { title: { display: true, text: 'Units or pounds sold', color: cssColor('--muted'), font: { size: 10 } }, ticks: { color: cssColor('--muted'), font: { size: 10 } }, grid: { color: cssColor('--line') }, border: { display: false } },
          y: { title: { display: true, text: 'Reported margin %', color: cssColor('--muted'), font: { size: 10 } }, ticks: { color: cssColor('--muted'), font: { size: 10 }, callback: value => `${value}%` }, grid: { color: cssColor('--line') }, border: { display: false } }
        }
      }
    });
  }

  function renderSingleTables(rows) {
    const urgent = rows.filter(row => row.flags.loss || row.flags.belowCost);
    $('urgent-count').textContent = `${num(urgent.length)} TO REVIEW`;
    const suggestedCol = {
      key: 'suggestedPrice', label: 'Suggested price', value: row => row.suggestedPrice,
      render(td, row) { td.append(el('span', 'cell-main', money(row.suggestedPrice, true))); if (row.suggestedPrice != null) td.append(el('span', 'cell-sub', 'verify cost and pack size first')); }
    };
    renderTable('urgent-table', { title: 'Price issues', subtitle: 'Losses and current prices at or below unit cost', filename: 'price-issues', rows: urgent, columns: [productCol, unitsCol, revenueCol, profitCol, retailCol, unitCostCol, suggestedCol, flagsCol], defaultSort: 'revenue', defaultDir: 'desc', empty: 'No urgent price problems match the current filters.' });
    renderTable('hero-table', { title: 'Hero products', subtitle: 'Top revenue products in the whole file, filtered above', filename: 'hero-products', rows: rows.filter(row => row.flags.hero), columns: [productCol, departmentCol, unitsCol, revenueCol, profitCol, marginCol, currentMarginCol], defaultSort: 'revenue', defaultDir: 'desc', empty: 'No hero products match the current filters.' });
    renderTable('gems-table', { title: 'Hidden gems', subtitle: 'Promising products to investigate', filename: 'hidden-gems', rows: rows.filter(row => row.flags.gem), columns: [productCol, departmentCol, unitsCol, revenueCol, marginCol, currentMarginCol, dateCol], defaultSort: 'revenue', defaultDir: 'desc', empty: 'No hidden gems match the current filters.' });
    renderTable('delist-table', { title: 'Products for review', subtitle: 'Consider context before making a delisting decision', filename: 'delist-review', rows: rows.filter(row => row.flags.delist), columns: [productCol, departmentCol, unitsCol, revenueCol, profitCol, dateCol], defaultSort: 'lastSold', defaultDir: 'asc', empty: 'No products meet the delist-review rule in the current filters.' });
    const averageCol = { key: 'averagePrice', label: 'Avg. selling price', value: row => row.averagePrice, format: value => money(value, true) };
    renderTable('products-table', { title: 'Product details', subtitle: 'All filtered rows, including duplicates', filename: 'products', rows, columns: [productCol, upcCol, departmentCol, vendorCol, unitsCol, revenueCol, profitCol, marginCol, retailCol, unitCostCol, currentMarginCol, averageCol, dateCol, flagsCol], defaultSort: 'revenue', defaultDir: 'desc' });
    const departmentRows = Core.groupBy(rows, 'department');
    const vendorRows = Core.groupBy(rows, 'vendor');
    const groupName = { key: 'name', label: 'Department', value: row => row.name };
    const groupCount = { key: 'products', label: 'Products', value: row => row.products, format: num };
    const perProduct = { key: 'perProduct', label: 'Revenue / product', value: row => row.products && valid(row.revenue) ? row.revenue / row.products : null, format: money };
    const groupMargin = { key: 'margin', label: 'Margin', value: row => row.margin, format: pct, exportValue: row => row.margin == null ? '' : row.margin * 100 };
    renderTable('department-table', { title: 'Department details', subtitle: 'Margin is reported profit divided by reported revenue', filename: 'departments', rows: departmentRows, columns: [groupName, groupCount, unitsCol, revenueCol, profitCol, groupMargin, perProduct], defaultSort: 'revenue', defaultDir: 'desc' });
    renderTable('vendor-table', { title: 'Vendor details', subtitle: 'Margin is reported profit divided by reported revenue', filename: 'vendors', rows: vendorRows, columns: [Object.assign({}, groupName, { label: 'Vendor' }), groupCount, revenueCol, profitCol, groupMargin], defaultSort: 'revenue', defaultDir: 'desc' });
    return { departmentRows, vendorRows };
  }

  function renderWhatIf(rows) {
    const select = $('what-if-product');
    const selected = select.value;
    clear(select); select.append(option('', 'Select a product'));
    rows.forEach(row => select.append(option(row.id, `${Core.productName(row)}${row.upc ? ` · ${row.upc}` : ''} · row ${row.sourceRow}`)));
    select.value = rows.some(row => row.id === selected) ? selected : '';
    state.visibleRows = rows;
    renderWhatIfResult();
  }
  function renderWhatIfResult() {
    const row = state.visibleRows.find(item => item.id === $('what-if-product').value);
    const root = $('what-if-result'); clear(root);
    root.append(el('span', 'section-kicker', 'THE SCENARIO'));
    if (!row) {
      $('what-if-current').textContent = 'Choose a product to see its current price and unit cost.';
      root.append(el('strong', '', 'Your what-if appears here'), el('p', '', 'Enter a price and your expected unit change to see the modeled difference.'));
      return;
    }
    $('what-if-current').textContent = `Current price ${money(row.retail, true)} · unit cost ${money(row.unitCost, true)} · ${num(row.units)} units · reported profit ${money(row.profit)}.`;
    const priceText = $('what-if-price').value;
    const unitsText = $('what-if-units').value;
    if (!priceText || !unitsText) {
      root.append(el('strong', '', 'Add your assumptions'), el('p', '', 'Enter a new price and the expected change in units. Enter 0 if you expect no change.'));
      return;
    }
    const result = Core.whatIf(row, Number(priceText), Number(unitsText));
    if (result.error) { root.append(el('strong', '', 'Check your inputs'), el('p', 'scenario-error', result.error)); return; }
    root.append(el('strong', '', `${signedMoney(result.change, true)} modeled profit`));
    root.append(el('p', '', `${money(result.projected, true)} projected vs. ${money(result.baseline, true)} current-price baseline.`));
    root.append(el('p', 'scenario-detail', `${num(result.projectedUnits)} modeled units at ${money(Number(priceText), true)}. This is not reported profit.`));
  }
  $('what-if-product').addEventListener('change', () => { $('what-if-price').value = ''; $('what-if-units').value = ''; renderWhatIfResult(); });
  $('what-if-price').addEventListener('input', renderWhatIfResult);
  $('what-if-units').addEventListener('input', renderWhatIfResult);

  function renderNotes(rows, fileInfo, analysis, comparisonMode) {
    const notes = [];
    if (!rows.length) notes.push('No rows match the current filters.');
    const missing = rows.filter(row => row.flags.missing).length;
    const packs = rows.filter(row => row.pack == null || row.pack <= 0).length;
    const missingDates = rows.filter(row => !row.lastSold).length;
    const blankNumbers = rows.filter(row => (row.missingNumeric || []).length).length;
    const unusual = rows.filter(row => row.flags.suspicious).length;
    const negativeFields = rows.filter(row => row.caseCost < 0 || row.retail < 0 || row.pack < 0).length;
    if (missing) notes.push(`${num(missing)} ${missing === 1 ? 'row has' : 'rows have'} missing cost, price, or description.`);
    if (packs) notes.push(`${num(packs)} ${packs === 1 ? 'row has' : 'rows have'} no usable pack size; unit cost and current margin cannot be calculated.`);
    if (blankNumbers) notes.push(`${num(blankNumbers)} ${blankNumbers === 1 ? 'row has' : 'rows have'} blank numeric cells. Blank amounts are excluded from totals; a wholly blank column shows a dash.`);
    if (missingDates) notes.push(`${num(missingDates)} ${missingDates === 1 ? 'row has' : 'rows have'} no last-sold date; date-based rules cannot evaluate those rows.`);
    if (unusual) notes.push(`${num(unusual)} ${unusual === 1 ? 'row has' : 'rows have'} an unusual margin or unit cost; check pack size.`);
    if (negativeFields) notes.push(`${num(negativeFields)} ${negativeFields === 1 ? 'row has' : 'rows have'} a negative price, case cost, or pack size; verify the source.`);
    if (!comparisonMode) {
      const seen = new Set(); let duplicates = 0;
      for (const row of rows) {
        const key = row.upc ? `u:${row.upc}` : row.description ? `n:${row.description.trim().toLocaleLowerCase()}` : '';
        if (key && seen.has(key)) duplicates++;
        if (key) seen.add(key);
      }
      if (duplicates) notes.push(`${num(duplicates)} duplicate-looking ${duplicates === 1 ? 'row is' : 'rows are'} kept separate in this view.`);
      notes.push(analysis.newestDate ? `Date-based rules use ${dateLabel(analysis.newestDate)}, the newest last-sold date in the whole file.` : 'There are no valid last-sold dates in this file; date-based rules cannot run.');
    } else {
      const combined = rows.reduce((total, row) => total + Math.max(0, (row.sourceCount || 1) - 1), 0);
      if (combined) notes.push(`${num(combined)} duplicate ${combined === 1 ? 'row was' : 'rows were'} combined for this comparison.`);
      notes.push('A product is included when either file matches all filters; both matched periods remain visible.');
    }
    if (fileInfo.some(file => file.encoding === 'Windows-1252')) notes.push('At least one file was decoded as Windows-1252 after strict UTF-8 decoding failed.');
    if (fileInfo.some(file => file.mapped)) notes.push('At least one file uses the columns you selected in the mapping screen.');
    notes.push(comparisonMode ? 'Comparison product and group margins use reported profit divided by reported revenue.' : 'Product margins use the source margin percentage; grouped totals use reported profit divided by revenue.');
    const list = $('data-notes'); clear(list); notes.forEach(note => list.append(el('li', '', note)));
  }

  function renderSingle(file, filters) {
    const analysis = Core.analyzeRows(file.rows, state.settings);
    const rows = Core.filterRows(analysis.rows, filters);
    $('file-meta').textContent = `${file.fictional ? 'FICTIONAL EXAMPLE · ' : ''}${num(file.rows.length)} source rows${analysis.newestDate ? ` · newest last sold ${dateLabel(analysis.newestDate)}` : ''}`;
    $('hero-explanation').textContent = `Your top ${num(state.settings.heroPercent)}% by revenue in this file. Keep an eye on availability.`;
    renderSummary(rows, file);
    renderActions(rows);
    const groups = renderSingleTables(rows);
    const topRevenue = rows.filter(row => valid(row.revenue)).sort((a, b) => b.revenue - a.revenue).slice(0, 10);
    const topProfit = rows.filter(row => valid(row.profit)).sort((a, b) => b.profit - a.profit).slice(0, 6);
    renderBarChart('product-chart', topRevenue, Core.productName, row => row.revenue || 0);
    renderRankedList('top-profit-list', topProfit, { name: Core.productName, sub: row => row.department || 'Unassigned', value: row => row.profit });
    renderScatter(rows);
    renderBarChart('department-chart', groups.departmentRows, row => row.name, row => row.revenue);
    renderBarChart('vendor-chart', groups.vendorRows, row => row.name, row => row.revenue);
    renderWhatIf(rows);
    renderNotes(rows, [file], analysis, false);
  }

  function changeCell(td, delta, before, after, kind) {
    const format = kind === 'margin' ? pct : kind === 'units' ? num : kind === 'cents' ? value => money(value, true) : money;
    const change = kind === 'margin' ? signedPp(delta) : kind === 'units' ? signedNum(delta) : signedMoney(delta, kind === 'cents');
    const main = el('span', `cell-main${valid(delta) && delta < 0 ? ' money-negative' : valid(delta) && delta > 0 ? ' money-positive' : ''}`, change);
    td.append(main, el('span', 'cell-sub', `${format(before)} → ${format(after)}`));
  }
  function comparisonColumn(key, label, field, kind) {
    return {
      key, label, value: row => row[key], initialDir: 'desc',
      render(td, row) { changeCell(td, row[key], row.before ? row.before[field] : null, row.after ? row.after[field] : null, kind); }
    };
  }
  function comparisonExports(nameColumn, includeStatus) {
    const result = [nameColumn];
    if (includeStatus) result.push({ label: 'UPC', value: row => row.upc }, { label: 'Status', value: row => row.status });
    for (const [label, field, deltaKey, isMargin] of [
      ['Revenue', 'revenue', 'revenueDelta', false], ['Profit', 'profit', 'profitDelta', false],
      ['Margin %', 'margin', 'marginDelta', true], ['Units', 'units', 'unitsDelta', false]
    ]) {
      const get = (row, side) => row[side] && valid(row[side][field]) ? row[side][field] * (isMargin ? 100 : 1) : '';
      result.push({ label: `Before ${label}`, value: row => get(row, 'before') }, { label: `After ${label}`, value: row => get(row, 'after') }, { label: `Change in ${isMargin ? 'margin (percentage points)' : label.toLowerCase()}`, value: row => valid(row[deltaKey]) ? row[deltaKey] * (isMargin ? 100 : 1) : '' });
    }
    return result;
  }
  function departmentComparisons(beforeRows, afterRows) {
    const before = new Map(Core.groupBy(beforeRows, 'department').map(group => [group.name, group]));
    const after = new Map(Core.groupBy(afterRows, 'department').map(group => [group.name, group]));
    return Array.from(new Set([...before.keys(), ...after.keys()]), name => {
      const b = before.get(name) || null;
      const a = after.get(name) || null;
      const delta = field => (a && !valid(a[field])) || (b && !valid(b[field])) ? null : (a ? a[field] : 0) - (b ? b[field] : 0);
      return {
        name, before: b, after: a,
        revenueDelta: delta('revenue'),
        profitDelta: delta('profit'),
        unitsDelta: delta('units'),
        marginDelta: b && a && valid(b.margin) && valid(a.margin) ? a.margin - b.margin : null
      };
    });
  }
  function renderCompareSummary(beforeRows, afterRows) {
    const before = Core.summary(beforeRows);
    const after = Core.summary(afterRows);
    const values = [
      ['Revenue change', valid(before.revenue) && valid(after.revenue) ? after.revenue - before.revenue : null, before.revenue, after.revenue, 'money'],
      ['Profit change', valid(before.profit) && valid(after.profit) ? after.profit - before.profit : null, before.profit, after.profit, 'money'],
      ['Margin change', valid(before.margin) && valid(after.margin) ? after.margin - before.margin : null, before.margin, after.margin, 'margin'],
      ['Units change', valid(before.units) && valid(after.units) ? after.units - before.units : null, before.units, after.units, 'units']
    ];
    const root = $('compare-summary'); clear(root);
    values.forEach(([label, delta, b, a, kind]) => {
      const card = el('div', 'surface compare-stat');
      const text = kind === 'margin' ? signedPp(delta) : kind === 'units' ? signedNum(delta) : signedMoney(delta);
      const format = kind === 'margin' ? pct : kind === 'units' ? num : money;
      card.append(el('span', 'summary-label', label), el('div', `compare-value${valid(delta) && delta < 0 ? ' negative' : valid(delta) && delta > 0 ? ' positive' : ''}`, text), el('p', '', `${format(b)} before → ${format(a)} after`));
      root.append(card);
    });
  }
  function isCostOrPriceChanged(pair) {
    if (!pair.before || !pair.after) return false;
    return ['retail', 'caseCost', 'unitCost'].some(field => {
      const before = pair.before[field]; const after = pair.after[field];
      if (!valid(before) && !valid(after)) return false;
      if (!valid(before) || !valid(after)) return true;
      return Math.abs(after - before) > 1e-9;
    });
  }
  function renderCompareTables(pairs, beforeRows, afterRows) {
    const nameCol = { key: 'name', label: 'Department', value: row => row.name };
    const changeColumns = [
      comparisonColumn('revenueDelta', 'Revenue change', 'revenue', 'money'),
      comparisonColumn('profitDelta', 'Profit change', 'profit', 'money'),
      comparisonColumn('marginDelta', 'Margin change', 'margin', 'margin'),
      comparisonColumn('unitsDelta', 'Units change', 'units', 'units')
    ];
    renderTable('compare-department-table', {
      title: 'Department comparison', subtitle: 'Change shown above; before → after shown below', filename: 'compare-departments',
      rows: departmentComparisons(beforeRows, afterRows), columns: [nameCol, ...changeColumns],
      exportColumns: comparisonExports({ label: 'Department', value: row => row.name }, false), defaultSort: 'revenueDelta', defaultDir: 'desc'
    });
    const pairProduct = {
      key: 'description', label: 'Product', value: row => row.description,
      render(td, row) { td.append(el('span', 'cell-main', row.description)); if (row.upc) td.append(el('span', 'cell-sub', `UPC ${row.upc}`)); }
    };
    const statusCol = {
      key: 'status', label: 'Status', value: row => row.status,
      render(td, row) { const label = row.status === 'new' ? 'New' : row.status === 'missing' ? 'Missing' : 'Matched'; td.append(el('span', `flag-badge${row.status === 'missing' ? ' warning' : ''}`, label)); }
    };
    const newPairs = pairs.filter(pair => pair.status === 'new');
    const missingPairs = pairs.filter(pair => pair.status === 'missing');
    const changed = pairs.filter(isCostOrPriceChanged);
    const counts = $('compare-counts'); clear(counts);
    [[newPairs.length, 'new products'], [missingPairs.length, 'missing products'], [changed.length, 'cost / price changes']].forEach(([count, label]) => {
      const node = el('div', 'compare-count'); node.append(el('strong', '', num(count)), document.createTextNode(` ${label}`)); counts.append(node);
    });
    function sideTable(id, title, list, side) {
      const sideRevenue = { key: 'revenue', label: 'Revenue', value: row => row[side].revenue, format: money };
      const sideUnits = { key: 'units', label: 'Units', value: row => row[side].units, format: num };
      renderTable(id, { title, subtitle: side === 'after' ? 'Only in the after file' : 'Only in the before file', filename: side === 'after' ? 'new-products' : 'missing-products', rows: list, columns: [pairProduct, sideRevenue, sideUnits], defaultSort: 'revenue', defaultDir: 'desc', empty: `No ${side === 'after' ? 'new' : 'missing'} products match the filters.` });
    }
    sideTable('new-products-table', 'New products', newPairs, 'after');
    sideTable('missing-products-table', 'Missing products', missingPairs, 'before');
    renderTable('compare-products-table', {
      title: 'All product changes', subtitle: 'Change shown above; before → after shown below', filename: 'compare-products',
      rows: pairs, columns: [pairProduct, statusCol, ...changeColumns],
      exportColumns: comparisonExports({ label: 'Product', value: row => row.description }, true), defaultSort: 'revenueDelta', defaultDir: 'desc'
    });
    const priceCols = [
      comparisonColumn('retailDelta', 'Current price change', 'retail', 'cents'),
      comparisonColumn('caseCostDelta', 'Case cost change', 'caseCost', 'cents'),
      comparisonColumn('unitCostDelta', 'Unit cost change', 'unitCost', 'cents')
    ];
    const priceExports = [{ label: 'Product', value: row => row.description }, { label: 'UPC', value: row => row.upc }];
    for (const [label, field, delta] of [['Current price', 'retail', 'retailDelta'], ['Case cost', 'caseCost', 'caseCostDelta'], ['Unit cost', 'unitCost', 'unitCostDelta']]) {
      priceExports.push({ label: `Before ${label}`, value: row => row.before[field] }, { label: `After ${label}`, value: row => row.after[field] }, { label: `Change in ${label.toLowerCase()}`, value: row => row[delta] });
    }
    renderTable('price-changes-table', { title: 'Price & cost changes', subtitle: 'Change shown above; before → after shown below', filename: 'price-cost-changes', rows: changed, columns: [pairProduct, ...priceCols], exportColumns: priceExports, defaultSort: 'retailDelta', defaultDir: 'desc', empty: 'No cost or price changes match the current filters.' });
  }
  function renderCompare(beforeFile, afterFile, filters) {
    const result = Core.compare(beforeFile.rows, afterFile.rows, state.settings);
    const pairs = Core.filterPairs(result.pairs, filters);
    const beforeRows = pairs.map(pair => pair.before).filter(Boolean);
    const afterRows = pairs.map(pair => pair.after).filter(Boolean);
    $('file-meta').textContent = `${beforeFile.fictional || afterFile.fictional ? 'INCLUDES FICTIONAL DATA · ' : ''}${num(pairs.length)} matched or unmatched products shown`;
    renderCompareSummary(beforeRows, afterRows);
    const gainers = pairs.filter(pair => pair.revenueDelta > 0).sort((a, b) => b.revenueDelta - a.revenueDelta).slice(0, 6);
    const decliners = pairs.filter(pair => pair.revenueDelta < 0).sort((a, b) => a.revenueDelta - b.revenueDelta).slice(0, 6);
    const options = { name: pair => pair.description, sub: pair => pair.status === 'new' ? 'New product' : pair.status === 'missing' ? 'Missing product' : pair.upc ? `UPC ${pair.upc}` : 'Matched by name', value: pair => pair.revenueDelta, delta: true };
    renderRankedList('gainers-list', gainers, Object.assign({ empty: 'No revenue gains match the filters.' }, options));
    renderRankedList('decliners-list', decliners, Object.assign({ empty: 'No revenue declines match the filters.' }, options));
    renderCompareTables(pairs, beforeRows, afterRows);
    renderNotes(beforeRows.concat(afterRows), [beforeFile, afterFile], null, true);
  }
  function renderReport() {
    if (!state.files.length) return;
    const before = fileById(state.beforeId);
    const after = fileById(state.afterId);
    const file = activeFile();
    const comparing = state.mode === 'compare' && before && after;
    updateFilterOptions(comparing ? before.rows.concat(after.rows) : file.rows);
    const filters = getFilters();
    const activeCount = Object.values(filters).filter(Boolean).length;
    $('filter-count').textContent = String(activeCount);
    $('filter-count').hidden = !activeCount;
    $('filter-context').textContent = comparing ? 'A matched product is included if either file matches all filters. Dates mean last sold.' : 'Dates refer to last sold, not the file’s reporting period.';
    if (comparing) { destroyCharts(); renderCompare(before, after, filters); }
    else renderSingle(file, filters);
  }
  function clearSingleContent() {
    for (const id of ['summary-cards', 'action-cards', 'urgent-table', 'hero-table', 'gems-table', 'delist-table', 'top-profit-list', 'department-table', 'vendor-table', 'products-table', 'what-if-product', 'what-if-result']) clear($(id));
    $('what-if-price').value = '';
    $('what-if-units').value = '';
    $('what-if-current').textContent = '';
    state.visibleRows = [];
    destroyCharts();
  }
  function clearCompareContent() {
    for (const id of ['compare-summary', 'gainers-list', 'decliners-list', 'compare-department-table', 'compare-counts', 'new-products-table', 'missing-products-table', 'compare-products-table', 'price-changes-table']) clear($(id));
  }
  function render() {
    const hasFiles = state.files.length > 0;
    $('empty-view').hidden = hasFiles;
    $('workspace').hidden = !hasFiles;
    if (!hasFiles) {
      clearSingleContent(); clearCompareContent(); clear($('data-notes'));
      for (const id of ['active-file', 'before-file', 'after-file', 'filter-department', 'filter-vendor']) clear($(id));
      Object.values(filterIds).forEach(id => { $(id).value = ''; });
      $('file-meta').textContent = '';
      $('row-count').textContent = '';
      $('breadcrumb-current').textContent = 'OVERVIEW';
      return;
    }
    const comparing = state.mode === 'compare';
    if (comparing) clearSingleContent(); else clearCompareContent();
    updateFileOptions();
    $('single-view').hidden = comparing;
    $('compare-view').hidden = !comparing;
    $('compare-selects').hidden = !comparing;
    $('single-tab').classList.toggle('selected', !comparing);
    $('compare-tab').classList.toggle('selected', comparing);
    $('single-tab').setAttribute('aria-pressed', String(!comparing));
    $('compare-tab').setAttribute('aria-pressed', String(comparing));
    $('breadcrumb-current').textContent = comparing ? 'COMPARE' : 'OVERVIEW';
    renderReport();
  }
  document.querySelectorAll('.side-nav a[href^="#"]').forEach(link => link.addEventListener('click', () => {
    if (state.mode === 'compare' && state.files.length) { state.mode = 'single'; render(); }
  }));
  window.addEventListener('beforeprint', () => { state.printing = true; if (state.files.length) renderReport(); });
  window.addEventListener('afterprint', () => { state.printing = false; if (state.files.length) renderReport(); });
  render();
})();
