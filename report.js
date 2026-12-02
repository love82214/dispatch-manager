'use strict';

const DispatchReport = (() => {
  const CREW = '左車長、右駕駛';
  const PENDING = '統計範圍：正常派車且未確認的車輛';
  const SCOPE_LINE = /^統計範圍：(.+)。$/u;
  const PREVIEW = '尚未建立紀錄（固定編組預覽）';
  const GENERAL = '一般派車';
  const FULL = '完整名單';
  const NORMAL = '正常派車';
  const TASK_PREFIX = '任務 ';
  const RULE = '────────';
  const COUNTS = /^列管\s*(\d+)\s*輛\s*[/／]\s*應派\s*(\d+)\s*輛\s*[/／]\s*已派\s*(\d+)\s*輛(?:\s*[/／]\s*未確認\s*(\d+)\s*輛)?$/u;
  const HEADING = /^(.*?)(?:[:：]\s*(\d+)\s*輛|[（(]\s*(\d+)\s*輛[）)])$/u;
  const ROW = /^(?:(☑|☐|✅|\[\s*x?\s*\])\s*)?(軍\s*[A-Za-z0-9Ａ-Ｚａ-ｚ０-９]+\s*[-－—–−]\s*[0-9０-９]+)(?=$|\s|（未確認）)\s*(.*)$/iu;
  const DAY = /^\d{4}-\d{2}-\d{2} 派車確認表$/;
  const CONNECTORS = [' - ', '｜', ' · '];
  const READ_CONNECTORS = [...CONNECTORS, '|'];
  const CONTINUATION = '  ';
  const defaults = Object.freeze({
    showChecks: false, showPending: false, showMode: false, showCrew: true, showNote: true,
    markPending: true, groupTotal: false, connector: CONNECTORS[0], spacing: 'blank',
    titleStyle: 'colon', brackets: false, separator: false, topTypes: ['1', '3', '2'],
    bottomTypes: 'all', typeOrder: ['1', '3', '2'], unitOrder: [], taskOrder: [],
    // Keep the V10.0 preset field readable. Compact reports always show each vehicle once.
    hideZero: true, hideDuplicate: true
  });

  function format(saved) {
    const result = {...defaults};
    const lists = ['topTypes', 'bottomTypes', 'typeOrder', 'unitOrder', 'taskOrder'];
    for (const key of lists) {
      if (Array.isArray(saved?.[key])) result[key] = [...new Set(saved[key].filter(item => typeof item === 'string'))];
    }
    for (const key of ['topTypes', 'bottomTypes']) {
      if (saved?.[key] === 'all') result[key] = 'all';
    }
    for (const [key, defaultValue] of Object.entries(defaults)) {
      if (typeof defaultValue === 'boolean' && typeof saved?.[key] === 'boolean') result[key] = saved[key];
    }
    if (CONNECTORS.includes(saved?.connector)) result.connector = saved.connector;
    if (saved?.spacing === 'tight') result.spacing = 'tight';
    if (saved?.titleStyle === 'parentheses') result.titleStyle = 'parentheses';
    return result;
  }

  function ordered(values, priority) {
    const available = new Set(values);
    return [...new Set([...priority.filter(value => available.has(value)), ...available])];
  }

  function quote(value, punctuation) {
    const escaped = value.replace(/[\\\r\n]/g, char => ({'\\': '\\\\', '\r': '\\r', '\n': '\\n'}[char]));
    return punctuation ? escaped.replace(punctuation, '\\$&') : escaped;
  }

  function unquote(value) {
    return value.replace(/\\(.)/gs, (_, char) => ({r: '\r', n: '\n'}[char] ?? char));
  }

  function title(name, count, options) {
    let label = quote(name);
    if (ROW.test(label)) label = '\\' + label;
    const text = options.titleStyle === 'parentheses' ? `${label}（${count}輛）` : `${label}：${count}輛`;
    return options.brackets ? `【${text}】` : text;
  }

  function heading(line) {
    const match = line.replace(/^【(.*)】$/u, '$1').match(HEADING);
    if (!match) return null;
    if ((match[1].match(/\\+$/u)?.[0].length ?? 0) % 2) return null;
    const count = Number(match[2] ?? match[3]);
    return Number.isSafeInteger(count) ? {name: unquote(match[1]), count} : null;
  }

  function unitLabel(unit) {
    let label = quote(unit, /[｜|：:（）()【】]/g).replace(/ ([-·]) /g, ' \\$1 ');
    if (ROW.test(label) || label === CREW || isRule(label)) label = '\\' + label;
    return label;
  }

  function typeTotals(cars, list, getType) {
    const counts = new Map();
    for (const car of cars) {
      const type = getType(car);
      if (list !== 'all' && !list.includes(type.code)) continue;
      const current = counts.get(type.name);
      counts.set(type.name, current ? {...current, count: current.count + 1} : {...type, count: 1});
    }
    return counts;
  }

  function orderedTypes(counts, options, catalogOrder) {
    const items = [...counts.values()];
    const codes = ordered([...catalogOrder, ...items.map(type => type.code)], options.typeOrder);
    const rank = new Map(codes.map((code, index) => [code, index]));
    return items.sort((a, b) => (rank.get(a.code) ?? codes.length) - (rank.get(b.code) ?? codes.length));
  }

  function terms(counts, total, options, catalogOrder) {
    return [
      ...(options.groupTotal ? [`共${total}輛`] : []),
      ...orderedTypes(counts, options, catalogOrder).map(({name, count}) => {
        const escaped = quote(name, /[、，,｜|]/g);
        const unnamed = /^軍[A-Z0-9]+$/u.test(name);
        // A full-width count distinguishes a numeric suffix in a custom name.
        const number = !unnamed && /\d$/u.test(name)
          ? String(count).replace(/\d/g, digit => '０１２３４５６７８９'[Number(digit)]) : count;
        return escaped + (unnamed ? ' ' : '') + number;
      })
    ];
  }

  function countTypes(rows, getType, catalogOrder) {
    return new Map(orderedTypes(typeTotals(rows, 'all', getType), defaults, catalogOrder).map(type => [type.name, type]));
  }

  function statistics(rows, {units, unitOf, getType, catalogOrder}) {
    const byUnit = RosterChanges.group(rows, unitOf);
    const byType = cars => typeTotals(cars, 'all', getType);
    const types = countTypes(rows, getType, catalogOrder);
    const groups = units.map(unit => {
      const cars = byUnit.get(unit) ?? [];
      return {unit, total: cars.length, types: byType(cars)};
    }).filter(group => group.total);
    const sum = values => [...values].reduce((total, value) => total + value.count, 0);
    if (new Set(rows.map(car => car.id)).size !== rows.length ||
        groups.reduce((total, group) => total + group.total, 0) !== rows.length || sum(types.values()) !== rows.length ||
        groups.some(group => sum(group.types.values()) !== group.total) ||
        [...types].some(([name, {count}]) => groups.reduce((total, group) => total + (group.types.get(name)?.count ?? 0), 0) !== count)) {
      throw new Error('排組及車種統計與來源車輛不符，請人工核對。');
    }
    return {total: rows.length, types, groups, catalogOrder};
  }

  function writeStatistics(date, model, label) {
    const {total, types, groups, catalogOrder} = model;
    const numbers = (counts, count) => terms(counts, count, defaults, catalogOrder).join('、');
    const lines = [`${date} 車輛統計表`, ...(label ? [`統計範圍：${quote(label)}`, `範圍車輛${total}輛`] : [`列管${total}輛`])];
    if (groups.length) lines.push('', ...groups.map(group => `${unitLabel(group.unit || '未填排組')} - ${numbers(group.types, group.total)}`));
    if (types.size) {
      const primary = new Map([...types].filter(([, type]) => defaults.typeOrder.includes(type.code)));
      const other = new Map([...types].filter(([name]) => !primary.has(name)));
      lines.push('', '車種合計：', ...[primary, other].filter(items => items.size).map(items => numbers(items, total)));
    }
    lines.push('', `總計${total}輛`);
    return lines.join('\n');
  }

  function writeTaskSummary(date, sections, options) {
    const total = sections.reduce((sum, {model}) => sum + model.total, 0);
    const blocks = [`${date} 任務分類摘要\n指定任務${total}輛`];
    for (const {task, model} of sections) {
      const {groups, catalogOrder} = model;
      const groupsInOrder = ordered(groups.map(group => group.unit), options.unitOrder);
      const byUnit = new Map(groups.map(group => [group.unit, group]));
      const body = groupsInOrder.map(unit => {
        const group = byUnit.get(unit);
        const types = new Map([...group.types].filter(([, {code}]) => options.topTypes === 'all' || options.topTypes.includes(code)));
        const items = terms(types, group.total, options, catalogOrder);
        return unitLabel(unit || '未填排組') + (items.length ? options.connector + items.join('、') : '');
      });
      blocks.push([title(task, model.total, options), ...body].join('\n'));
    }
    return blocks.join(options.spacing === 'blank' ? '\n\n' : '\n');
  }

  function vehicleText(car, options, inline) {
    const crew = options.showCrew && (car.captain || car.driver)
      ? [car.captain, car.driver].map(name => quote(name, /[、，,／/：:]/g)).join('、') : '';
    const note = options.showNote && car.note ? '備註：' + formatNote(car.note) : '';
    const identifier = car.id + (options.markPending && car.status === NORMAL && !car.checked
      ? '（未確認）' : '');
    return [
      options.showChecks && (car.checked ? '☑' : '☐'), identifier, crew,
      inline && car.status !== NORMAL && '派遣狀態：' + car.status,
      inline && car.task && '任務：' + quote(car.task, /[:：]/g), note
    ].filter(Boolean).join(' ');
  }

  function formatNote(note) {
    const body = note.trimEnd();
    return body.split('\n').map(line => quote(line)).join('\n' + CONTINUATION) + quote(note.slice(body.length));
  }

  function splitTerms(value) {
    const result = [];
    let token = '';
    for (let index = 0; index < value.length; index++) {
      const char = value[index];
      if (char === '\\' && index + 1 < value.length) token += char + value[++index];
      else if ('、，,'.includes(char)) {
        result.push(token.trim());
        token = '';
      } else token += char;
    }
    return [...result, token.trim()];
  }

  function isRule(line) {
    return /^[-─━—–＝=]{3,}$/u.test(line);
  }

  function findConnector(line, start = 0) {
    for (let index = start; index < line.length; index++) {
      if (line[index] === '\\') {
        index++;
        continue;
      }
      const connector = READ_CONNECTORS.find(value => line.startsWith(value, index));
      if (connector) return {connector, index};
    }
    return null;
  }

  function readGroup(line, boundary = findConnector(line)) {
    const name = unquote(boundary ? line.slice(0, boundary.index).trimEnd() : line);
    const items = boundary ? splitTerms(line.slice(boundary.index + boundary.connector.length)) : [];
    const types = new Map();
    let total;
    let invalid = !name;
    for (const item of items) {
      const whole = item.match(/^共\s*(\d+)\s*輛$/u);
      if (whole && total === undefined) {
        total = Number(whole[1]);
        if (!Number.isSafeInteger(total)) invalid = true;
        continue;
      }
      const part = item.match(/^((?:\\.|[^\\])+?)\s*(\d+|[０-９]+)$/u);
      const label = part && unquote(part[1].trimEnd());
      const count = part && Number(part[2].normalize('NFKC'));
      if (!label || !Number.isSafeInteger(count) || count < 1 || types.has(label)) invalid = true;
      else types.set(label, count);
    }
    return {name, types, total, invalid, rows: []};
  }

  function groupHeading(line) {
    for (let boundary = findConnector(line); boundary; boundary = findConnector(line, boundary.index + 1)) {
      const group = readGroup(line, boundary);
      if (!group.invalid) return group;
    }
    return null;
  }

  function readVehicle(match, continuation, unit, normalizeId, statuses, issues) {
    const [, mark, id, suffix = ''] = match;
    const car = {id: normalizeId(id), unit};
    let detail = suffix;
    if (mark) car.checked = !/^(?:☐|\[\s*\])$/u.test(mark);
    if (detail.startsWith('（未確認）')) {
      if (car.checked === true) issues.push(`${car.id} 的勾選與未確認標示有衝突，請人工核對。`);
      car.checked = false;
      car.status = NORMAL;
      detail = detail.slice('（未確認）'.length).trimStart();
    }
    const markers = [];
    const inside = CrewAudit.bracketPositions(detail);
    for (const marker of detail.matchAll(/(?:^| )(派遣狀態|任務|備註)[:：]/gu)) {
      if (inside(marker.index)) continue;
      markers.push(marker);
      if (marker[1] === '備註') break;
    }
    const people = detail.slice(0, markers[0]?.index ?? detail.length).trimEnd();
    if (people) {
      const {parts, separated} = CrewAudit.splitNames(people);
      if (!separated || parts.length !== 2) issues.push(`${car.id} 的人員欄位缺少可辨識的車長、駕駛分隔，請核對。`);
      else {
        if (parts[0]) car.captain = unquote(parts[0]);
        if (parts[1]) car.driver = unquote(parts[1]);
      }
    }
    for (const [index, marker] of markers.entries()) {
      const field = {'派遣狀態': 'status', '任務': 'task', '備註': 'note'}[marker[1]];
      const raw = detail.slice(marker.index + marker[0].length, markers[index + 1]?.index ?? detail.length);
      const value = unquote(raw + (field === 'note' ? continuation : ''));
      if ((car[field] !== undefined && car[field] !== value) || (field === 'status' && !statuses.includes(value))) {
        issues.push(`${car.id} 的${marker[1]}欄位重複或無法辨識，請人工核對。`);
      } else car[field] = value;
    }
    if (continuation && car.note === undefined) issues.push(`${car.id} 的續行缺少備註欄位，請人工核對。`);
    return car;
  }

  function readText(text, {normalizeId, statuses}) {
    const lines = text.replace(/\r\n?/g, '\n').trim().split('\n');
    const issues = [], ignored = [], sections = [];
    const dateLine = lines.findIndex(line => DAY.test(line));
    const totalsLine = lines.findIndex(line => COUNTS.test(line.trim()));
    const divider = lines.indexOf(CREW);
    const lowerAt = divider - 1;
    const lower = heading(lines[lowerAt] ?? '');
    const pending = lines.includes(PENDING);
    const scopeLabel = lines[totalsLine + 1]?.match(SCOPE_LINE)?.[1];
    const declared = lines[totalsLine]?.trim().match(COUNTS)?.slice(1).map(value => value === undefined ? undefined : Number(value));
    const lowerPresent = lower && [GENERAL, FULL].includes(lower.name);
    // The lower heading distinguishes this layout even when the optional fourth total is shown.
    const looksModern = dateLine >= 0 && (lowerPresent && declared || (declared && declared[3] === undefined && divider >= 0));
    if (!looksModern) return null;
    if (!(declared && lowerPresent && dateLine < totalsLine && totalsLine < lowerAt) ||
        !declared.filter(value => value !== undefined).every(Number.isSafeInteger)) {
      return {issues: ['缺少完整的報表總計或一般派車／完整名單標題，請核對貼上的內容。'], ignored, sections, declared};
    }
    const general = {...lower, groups: []};
    let section = null, group = null;
    for (let index = totalsLine + 1; index < lines.length; index++) {
      const line = lines[index];
      if (!line.trim() || isRule(line.trim()) ||
          (index <= totalsLine + 2 && ([PENDING, PREVIEW].includes(line) || SCOPE_LINE.test(line)))) continue;
      if (index === lowerAt) {
        section = general;
        group = null;
        continue;
      }
      if (index === divider) continue;
      const entry = line.match(ROW);
      const category = !entry && index < lowerAt && heading(line);
      if (category) {
        section = {...category, groups: []};
        sections.push(section);
        group = null;
        continue;
      }
      if (!section) {
        issues.push(`第${index + 1}行不在可辨識的分類中，請人工核對。`);
        continue;
      }
      if (entry) {
        if (!group) {
          issues.push(`第${index + 1}行的車輛缺少排組標題，請人工核對。`);
          continue;
        }
        let continuation = '';
        while (lines[index + 1]?.startsWith(CONTINUATION)) {
          continuation += '\n' + lines[++index].slice(CONTINUATION.length);
        }
        const id = normalizeId(entry[2]);
        if (/^軍9-/u.test(id)) {
          ignored.push(id);
          group.excluded++;
          continue;
        }
        group.rows.push(readVehicle(entry, continuation, group.name, normalizeId, statuses, issues));
        continue;
      }
      group = {...(groupHeading(line) ?? readGroup(line)), excluded: 0};
      section.groups.push(group);
    }
    for (const block of [...sections, general]) {
      const units = new Set(), ids = new Set();
      for (const group of block.groups) {
        const size = group.rows.length + group.excluded;
        const subTotal = [...group.types.values()].reduce((sum, number) => sum + number, 0);
        if (!size || group.invalid || units.has(group.name) || subTotal > size ||
            (group.total !== undefined && group.total !== size)) {
          issues.push(`排組「${group.name}」重複、無車輛或車種小計有誤，請人工核對。`);
        }
        units.add(group.name);
        for (const car of group.rows) {
          if (ids.has(car.id)) issues.push(`${car.id} 在「${block.name}」重複出現，請人工核對。`);
          ids.add(car.id);
        }
      }
      block.rows = block.groups.flatMap(group => group.rows);
      if ((block === general || block.groups.length) && block.rows.length !== block.count) {
        issues.push(`分類「${block.name}」標示 ${block.count} 輛，辨識到 ${block.rows.length} 輛，請人工核對。`);
      }
    }
    if (ignored.length) issues.push('報表含已排除的軍9車輛，請確認列管與分類數量後重新匯入。');
    if (sections.some(section => section.groups.length) &&
        sections.some(section => section.count && !section.groups.length)) {
      issues.push('部分非零分類缺少車輛明細，請核對報表是否完整。');
    }
    return {issues, ignored: [...new Set(ignored)], sections, general, declared, pending, scopeLabel};
  }

  function sameVehicles(actual, expected, label) {
    const units = new Map(expected.map(car => [car.id, car.unit]));
    if (actual.length !== units.size || new Set(actual.map(car => car.id)).size !== units.size ||
        actual.some(car => units.get(car.id) !== car.unit)) {
      throw new Error(`${label}的車號或排組與來源不符，請人工核對。`);
    }
  }

  function validate(text, model, context) {
    const parsed = readText(text, context);
    if (!parsed || parsed.issues.length) throw new Error(parsed?.issues[0] ?? '無法核對報表格式。');
    const actualBlocks = [...parsed.sections, parsed.general];
    const visible = actualBlocks.flatMap(block => block.rows);
    const unique = new Map(visible.map(car => [car.id, car]));
    sameVehicles([...unique.values()], model.scope, '整份報表');
    if (model.compact && (visible.length !== unique.size ||
        actualBlocks.reduce((total, block) => total + block.count, 0) !== model.scope.length)) {
      throw new Error('精簡報表含重複車輛，或分類加總與列管數量不符。');
    }
    if (parsed.pending !== model.pending || parsed.scopeLabel !== model.scopeLabel ||
        parsed.declared.some((value, index) => value !== model.totals[index]) ||
        model.totals.length !== parsed.declared.filter(value => value !== undefined).length ||
        parsed.sections.length !== model.sections.length) {
      throw new Error('報表範圍、主要統計或分類數量與來源不符。');
    }
    const source = [...model.sections, model.general];
    for (const [index, actual] of actualBlocks.entries()) {
      const expected = source[index];
      if (actual.name !== expected.name || actual.count !== expected.count || actual.groups.length !== expected.groups.length) {
        throw new Error(`「${expected.name}」的標題、數量或排組與來源不符。`);
      }
      sameVehicles(actual.rows, expected.groups.flatMap(group => group.cars), `「${expected.name}」`);
      for (const [groupIndex, group] of actual.groups.entries()) {
        const original = expected.groups[groupIndex];
        if (group.name !== original.unit || group.total !== original.total ||
            group.types.size !== original.counts.size ||
            [...original.counts].some(([name, {count}]) => group.types.get(name) !== count)) {
          throw new Error(`排組「${original.unit}」的車種統計與來源不符。`);
        }
        sameVehicles(group.rows, original.cars, `「${original.unit}」`);
      }
    }
  }

  function hasTaskQualifier(name, statuses) {
    return name.startsWith(TASK_PREFIX) &&
      (statuses.includes(name.slice(TASK_PREFIX.length)) || name.startsWith(TASK_PREFIX.repeat(2)));
  }

  function write(date, rows, {pending, preview, scopeLabel, mode, options, normalizeId, statuses, tasks, getType, catalogOrder, units}) {
    const scope = pending ? rows.filter(car => car.status === NORMAL && !car.checked) : rows;
    const normal = scope.filter(car => car.status === NORMAL);
    const done = normal.filter(car => car.checked).length;
    const totals = [scope.length, normal.length, done];
    if (options.showPending) totals.push(normal.length - done);
    const compact = mode === 'compact';
    const unitsInOrder = ordered(units, options.unitOrder);
    const groups = (cars, list) => {
      const byUnit = new Map();
      for (const car of cars) {
        if (!byUnit.has(car.unit)) byUnit.set(car.unit, []);
        byUnit.get(car.unit).push(car);
      }
      return unitsInOrder.filter(unit => byUnit.has(unit)).map(unit => {
        const vehicles = byUnit.get(unit);
        return {unit, cars: vehicles, counts: typeTotals(vehicles, list, getType),
          total: options.groupTotal ? vehicles.length : undefined};
      });
    };
    const section = (name, cars) => ({
      name, count: cars.length, groups: mode === 'counts' ? [] : groups(cars, options.topTypes)
    });
    const includedTasks = [...new Set([...tasks, ...scope.map(car => car.task).filter(Boolean)])];
    const sections = [
      ...statuses.filter(status => status !== NORMAL).map(status =>
        section(status, scope.filter(car => car.status === status && (!compact || !car.task)))),
      ...ordered(includedTasks, options.taskOrder).map(task => section(
        compact && (statuses.includes(task) || hasTaskQualifier(task, statuses)) ? TASK_PREFIX + task : task,
        scope.filter(car => car.task === task)
      ))
    ].filter(block => block.count || !options.hideZero);
    const lower = compact ? normal.filter(car => !car.task) : scope;
    const general = {name: compact ? GENERAL : FULL, count: lower.length, groups: groups(lower, options.bottomTypes)};
    const gap = options.spacing === 'blank' ? '\n\n' : '\n';
    const classGap = options.separator ? gap + RULE + gap : gap;
    const groupText = ({unit, cars, counts}) => {
      const items = terms(counts, cars.length, options, catalogOrder);
      return [unitLabel(unit) + (items.length ? options.connector + items.join('、') : ''),
        ...cars.map(car => vehicleText(car, options, mode === 'counts'))].join('\n');
    };
    const titleLine = (block) => title(block.name, block.count, options);
    const preamble = [
      `${date} 派車確認表`,
      totals.map((count, index) => ['列管', '應派', '已派', '未確認'][index] + count + '輛').join(' / '),
      ...(pending ? [PENDING] : scopeLabel ? [`統計範圍：${quote(scopeLabel)}。`] : []), ...(preview ? [PREVIEW] : [])
    ].join('\n');
    const blocks = [preamble,
      ...sections.map(block => titleLine(block) + (block.groups.length ? '\n' + block.groups.map(groupText).join(gap) : '')),
      titleLine(general) + '\n' + CREW + (general.groups.length ? gap + general.groups.map(groupText).join(gap) : '')
    ];
    const text = blocks.join(classGap);
    // The pending scope is readable context placed immediately after the primary totals.
    validate(text, {scope, totals, pending, scopeLabel: scopeLabel ? quote(scopeLabel) : undefined, sections, general, compact}, {normalizeId, statuses});
    return text;
  }

  function importGaps(rows) {
    const needsChecks = rows.some(car => car.checked === undefined);
    const missing = ['手動指定車種'];
    if (rows.some(car => !car.rule)) missing.push('部分特殊規則');
    if (needsChecks) missing.unshift('部分勾選狀態');
    if (rows.some(car => car.captain === undefined || car.driver === undefined)) missing.push('部分車長或駕駛');
    if (rows.some(car => car.note === undefined)) missing.push('部分備註');
    if (rows.some(car => car.task === undefined)) missing.push('未列出的任務欄位');
    const message = `此純文字無法完整還原${missing.join('、')}。套用時會保留相同車號已有的上述欄位；新車的缺漏欄位保持未填或未確認。完整還原請使用單日完整資料或備份。`;
    return {needsChecks, message};
  }

  function totalsIssue(rows, declared, pending) {
    const [total, required, done, unconfirmed] = declared;
    if (rows.length !== total) return `報表列管 ${total} 輛，辨識到 ${rows.length} 輛，請核對是否缺少車輛。`;
    if (pending && rows.some(car => (car.status && car.status !== NORMAL) || car.checked === true)) {
      return '未確認名單含不在統計範圍的車輛，請人工核對。';
    }
    const normal = rows.filter(car => car.status === NORMAL);
    const unspecified = rows.filter(car => car.status === undefined);
    const needNormal = required - normal.length;
    const confirmed = normal.filter(car => car.checked === true).length;
    const minDone = confirmed + Math.max(0, needNormal - unspecified.filter(car => car.checked !== true).length);
    const maxDone = confirmed + normal.filter(car => car.checked === undefined).length +
      Math.min(needNormal, unspecified.filter(car => car.checked !== false).length);
    if (needNormal < 0 || needNormal > unspecified.length || done < minDone || done > maxDone ||
        (unconfirmed !== undefined && unconfirmed !== required - done)) {
      return '應派、已派或未確認統計與可辨識的車輛明細不符，請人工核對。';
    }
    return '';
  }

  function readFragment(text, {force, normalizeId, statuses, tasks, choices, unitHeading, legacyRow, legacyFields, applyRules}) {
    const lines = text.split('\n');
    const isCrew = line => /^左\s*車長\s*[、，,]\s*右\s*駕駛$/u.test(line);
    const categoryHeading = line => {
      if (/^(?:排組|單位)\s*[:：]/u.test(line)) return null;
      const counted = heading(line);
      if (counted) return counted;
      const name = line.replace(/^【(.*)】$/u, '$1').replace(/[:：]\s*$/u, '');
      return [GENERAL, FULL, ...tasks].includes(name) ? {name, count: null} : null;
    };
    if (!force && !lines.some(raw => {
      const line = raw.trim();
      return ((!legacyRow(line)) && (categoryHeading(line) || groupHeading(line))) || DAY.test(line) || isCrew(line) ||
        /^(?:報表模式\s*[:：]|列管\s*\d+)/u.test(line);
    })) return null;

    const issues = [], ignored = [], ambiguous = [], rules = [], sections = [];
    const vehicles = new Map(), categories = new Map();
    let unit = '待確認', section;
    let blocked = false;
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index].trim();
      if (isCrew(line)) {
        unit = '待確認';
        if (section?.name !== GENERAL && section?.name !== FULL) section = undefined;
        continue;
      }
      if (!line || DAY.test(line) || isRule(line) || line === PENDING || line === PREVIEW || SCOPE_LINE.test(line) ||
          /^(?:報表模式\s*[:：]|列管\s*\d+)/u.test(line)) continue;
      if (/^(?:註|備註|注)\s*[:：]/u.test(line)) {
        rules.push(line);
        continue;
      }

      const marker = legacyRow(line);
      if (marker) {
        const {id, prefix, details, loose} = marker;
        if (/^軍9-/u.test(id)) {
          ignored.push(id);
          continue;
        }
        if (vehicles.has(id)) {
          blocked = true;
          issues.push(`第${index + 1}行重複車號：${id}（${vehicles.get(id).unit}、${unit}），請保留正確的一筆。`);
          continue;
        }
        const match = line.match(ROW);
        let continuation = '';
        if (match && /(?:^|\s)備註[:：]/u.test(details)) {
          while (lines[index + 1]?.startsWith(CONTINUATION)) continuation += '\n' + lines[++index].slice(CONTINUATION.length);
        }
        const car = match && (continuation || !loose)
          ? readVehicle(match, continuation, unit, normalizeId, statuses, issues)
          : legacyFields(details, id, unit, prefix, issues);
        if (section) {
          section.actual++;
          categories.set(id, section.name);
          const {field, value} = section;
          if (field && car[field] !== undefined && car[field] !== value) {
            issues.push(`${id} 的欄位與「${section.name}」分類衝突，請核對文字。`);
            blocked = true;
          } else if (field) car[field] = value;
          if (section.name === GENERAL) {
            if (car.task) {
              issues.push(`${id} 在一般派車區另有指定任務，請核對文字。`);
              blocked = true;
            } else car.task = '';
          }
        }
        vehicles.set(id, car);
        continue;
      }

      const category = categoryHeading(line);
      if (category) {
        const {name, count} = category;
        const position = sections.length;
        const status = statuses.includes(name);
        const qualified = hasTaskQualifier(name, statuses);
        const knownTask = tasks.includes(name);
        const choice = choices[position];
        const options = qualified ? [
          ['task', '任務「' + name.slice(TASK_PREFIX.length) + '」'],
          ['literal', '沿用舊版完整任務名稱「' + name + '」']
        ] : status && knownTask ? [['status', '派遣狀態'], ['task', '同名自訂任務']] : [];
        if (options.length) ambiguous.push({index: position, name, count, options});
        let field, value;
        if (name === GENERAL) {
          field = 'status';
          value = NORMAL;
        } else if (name !== FULL) {
          if (!name.trim()) {
            issues.push(`第${index + 1}行分類名稱空白。`);
            blocked = true;
          } else {
            field = choice === 'status' || (!choice && status) ? 'status' : 'task';
            value = qualified && choice !== 'literal' ? name.slice(TASK_PREFIX.length) : name;
          }
        }
        section = {name, count, field, value, actual: 0};
        sections.push(section);
        unit = '待確認';
        continue;
      }
      const group = !/^(?:排組|單位)\s*[:：]/u.test(line) && groupHeading(line);
      unit = group?.name || unitHeading(line) || '待確認';
      if (unit === '待確認' && line !== unit) {
        issues.push(`第${index + 1}行排組待確認：${line}`);
        section = undefined;
      }
    }
    const rows = [...vehicles.values()];
    applyRules(rows, rules, issues);
    for (const section of sections) {
      if (section.count !== null && section.count !== section.actual) {
        issues.push(`「${section.name}」原標示 ${section.count} 輛，此片段辨識 ${section.actual} 輛。`);
      }
    }
    return {rows, issues, ignored, categories, ambiguous, blocked, fragment: true,
      awaitingCategory: ambiguous.some(({index, options}) => !options.some(([value]) => value === choices[index]))};
  }

  function read(text, {normalizeId, statuses, tasks, getType, choices = {}}) {
    const parsed = readText(text, {normalizeId, statuses});
    if (!parsed) return null;
    const {issues, ignored, sections, general, declared, pending, scopeLabel} = parsed;
    const result = {rows: [], issues, ignored};
    if (!general || issues.length) return {...result, blocked: true};
    const errors = [];
    const compact = general.name === GENERAL;
    const countsOnly = !sections.some(section => section.groups.length) &&
      (sections.some(section => section.count) || general.rows.some(car => car.task || car.status));
    const candidates = sections.map(({name, count}, index) => statuses.includes(name) && name !== NORMAL && count ? index : -1)
      .filter(index => index >= 0);
    const statusRows = candidates.flatMap(index => sections[index].rows);
    const statusIds = new Set(statusRows.map(car => car.id));
    const suspicious = !countsOnly && (statusIds.size > declared[0] - declared[1] ||
      statusIds.size !== statusRows.length || (compact && general.rows.some(car => statusIds.has(car.id))));
    const ambiguous = candidates.filter(index => {
      const name = sections[index].name;
      return (tasks.includes(name) || sections.filter(section => section.name === name && section.count).length > 1 ||
        suspicious) && !countsOnly;
    }).map(index => ({index, name: sections[index].name, count: sections[index].count,
      options: [['status', '派遣狀態'], ['task', '同名自訂任務']]}));
    if (compact) for (const [index, {name, count}] of sections.entries()) {
      if (count && hasTaskQualifier(name, statuses)) {
        ambiguous.push({index, name, count, options: [
          ['task', '任務「' + name.slice(TASK_PREFIX.length) + '」'],
          ['literal', '沿用舊版完整任務名稱「' + name + '」']
        ]});
      }
    }
    ambiguous.sort((a, b) => a.index - b.index);
    const unresolved = ambiguous.filter(({index, options}) => !options.some(([key]) => choices[index] === key));
    if (unresolved.length) {
      issues.push('部分分類可能是派遣狀態或同名自訂任務。請逐一選擇，再核對預覽。');
      return {...result, ambiguous, awaitingCategory: true};
    }

    const cars = new Map(), categories = new Map();
    const merge = car => {
      const previous = cars.get(car.id) ?? {};
      const labels = {unit: '排組', status: '派遣狀態', task: '任務', captain: '車長', driver: '駕駛', note: '備註', checked: '勾選'};
      for (const [field, label] of Object.entries(labels)) {
        if (previous[field] !== undefined && car[field] !== undefined && previous[field] !== car[field]) {
          errors.push(`${car.id} 的${label}有衝突，請人工核對。`);
        }
      }
      cars.set(car.id, {...previous, ...car});
    };
    const kinds = new Set();
    for (const [index, block] of sections.entries()) {
      const qualified = compact && hasTaskQualifier(block.name, statuses);
      const choice = choices[index];
      const field = choice === 'literal' || qualified ? 'task' :
        choice || (statuses.includes(block.name) && block.name !== NORMAL ? 'status' : 'task');
      const name = qualified && choice !== 'literal' ? block.name.slice(TASK_PREFIX.length) : block.name;
      if (field === 'task' && block.count && !name.trim()) errors.push('報表含空白任務名稱，請核對分類。');
      const key = field + ':' + name;
      if (!countsOnly && kinds.has(key)) errors.push(`分類「${block.name}」重複，請人工核對。`);
      kinds.add(key);
      for (const car of block.rows) {
        merge(car);
        merge({id: car.id, [field]: name});
        if (field === 'task' || !categories.has(car.id)) categories.set(car.id, name);
      }
    }
    if (compact) {
      const overlap = general.rows.find(car => cars.has(car.id));
      if (overlap) errors.push(`${overlap.id} 同時位於一般派車及上方分類，請人工核對。`);
      if (general.rows.some(car => car.task || (car.status && car.status !== NORMAL))) {
        errors.push('一般派車區含特殊狀態或任務，請人工核對。');
      }
    }
    for (const car of general.rows) {
      merge(compact ? {...car, task: '', status: NORMAL} : car);
      if (!categories.has(car.id)) categories.set(car.id, general.name);
    }
    const rows = [...cars.values()].map(car => !compact || pending ? {...car, status: car.status ?? NORMAL} : car);
    const totalsError = totalsIssue(rows, declared, pending);
    if (totalsError) errors.push(totalsError);
    if (countsOnly) {
      const actual = new Map();
      const tally = name => actual.set(name, (actual.get(name) ?? 0) + 1);
      for (const car of rows) {
        if (car.status !== NORMAL) tally(car.status);
        if (car.task) tally(car.task);
      }
      const declaredCounts = new Map();
      for (const {name, count} of sections) declaredCounts.set(name, count + (declaredCounts.get(name) ?? 0));
      if ([...new Set([...actual.keys(), ...declaredCounts.keys()])].some(name =>
        (actual.get(name) ?? 0) !== (declaredCounts.get(name) ?? 0))) {
        errors.push('分類統計與完整名單中的派遣狀態或任務不符，請人工核對。');
      }
    }
    const {needsChecks, message} = importGaps(rows);
    const needsStatuses = rows.some(car => car.status === undefined);
    if (needsStatuses) issues.push('精簡報表的任務分類省略部分派遣狀態。請沿用相同車號已有的狀態，或核對後逐車指定。');
    if (rows.length) issues.push(message);
    const unverifiedTypes = [...sections, general].some(block => block.groups.some(group => {
      const auto = new Map();
      for (const car of group.rows) {
        const name = getType(car).name;
        auto.set(name, (auto.get(name) ?? 0) + 1);
      }
      return [...group.types].some(([name, count]) => auto.get(name) !== count);
    }));
    if (unverifiedTypes) issues.push('部分車種小計與本機自動辨識不同，請核對自訂車種或手動指定車種。');
    return {...result, rows, categories, needsChecks, needsStatuses, declared, pending, ambiguous,
      fragment: Boolean(scopeLabel || pending),
      issues: [...new Set([...errors, ...issues])], blocked: errors.length > 0};
  }

  return {format, ordered, countTypes, statistics, writeStatistics, writeTaskSummary, write, read, readFragment, groupHeading, importGaps, totalsIssue};
})();
