'use strict';
const $=id=>document.getElementById(id), esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Existing task catalogues may already contain a custom task named 停用.
const TASK_STATUS = ['正常派車', '不派', '臨時不派', '另有任務', '待命', '故障維修', '空車'];
const DISABLED_STATUS = '停用';
const STATUS = [...TASK_STATUS, DISABLED_STATUS];
const ORDER=['保','營','補','指','連','衛','無','空車'];
const unitName = unit => unit === '其他' ? '無' : unit;
const TASK_OPTION_PREFIX = 'task:';
const KEY='dispatch-mobile-v5-local'; const clone=o=>JSON.parse(JSON.stringify(o));
const dateNow=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10); const dow=d=>new Date(d+'T00:00:00Z').getUTCDay();
const idNorm=s=>String(s).normalize('NFKC').toUpperCase().replace(/[－—–−]/g,'-').replace(/\s/g,''); const valid=id=>/^軍[A-Z0-9]+-\d+$/.test(id); const excluded=id=>/^軍9-/.test(id);
const raw=``;
const UNCONFIRMED_UNIT = '待確認';
const ROSTER_VERSION_LINE = '【派車管理完整名單 v1】';
const FIXED_VERSION_LINE = '【派車管理固定名單 v1】';
const ROSTER_DATA_LINE = '【原始欄位・供重新匯入】';
const VEHICLE_ID = /軍\s*[A-Za-z0-9Ａ-Ｚａ-ｚ０-９]+\s*[-－—–−]\s*[0-9０-９]+/u;
const LINE_DECORATION = /^[🔵🟢🔶●◆■#*•\s]+/u;
const CHECKED_MARK = /^(?:☑|✅|\[\s*x\s*\])/i;
const ROW_PREFIX = /^(?:☑|☐|✅|\[\s*x?\s*\])?\s*$/i;
const GROUP_STATISTICS = /^(.*)[｜|]\s*(車種統計(?:[:：].*)?|[^｜|、，,\s]+\s+[0-9０-９]+(?:\s*[、，,]\s*[^｜|、，,\s]+\s+[0-9０-９]+)*)$/u;
const REPORT_TITLE = /^\d{4}-\d{2}-\d{2}\s+派車確認表$/;
const REPORT_CREW = '左車長、右駕駛';
const REPORT_CREW_LINE = /^左\s*車長\s*[、，,]\s*右\s*駕駛$/;
const REPORT_COMPACT = '報表模式：精簡明細版';
const REPORT_CONTINUATION = '  ↳ ';
const REPORT_SUMMARY_ROW = new RegExp(`^(.*?)[｜|]\\s*([☑☐])\\s*(${VEHICLE_ID.source})(.*)$`, 'u');
const REPORT_ROW_START = /^[☑☐]\s*軍/u;
const REPORT_TOTAL = /^列管\s*([0-9０-９]+)\s*輛\s*[/／]\s*應派/u;
const REPORT_LITERAL = /\\([\\、，,／/：:（）()【】\[\]])|\0/g;
const REPORT_PENDING_SCOPE = '統計範圍：正常派車且未確認的車輛';
const REPORT_STATUS = new RegExp(`^(${STATUS.join('|')})\\s*[:：]\\s*(\\d+)\\s*輛$`);
const REPORT_TASK = /^任務\s+(.*)[:：]\s*(\d+)\s*輛$/;
const REPORT_CATEGORY = /^【(.+)[:：]\s*([0-9０-９]+)\s*輛】$/u;
const REPORT_COUNTS = /^列管(\d+)輛 \/ 應派(\d+)輛 \/ 已派(\d+)輛 \/ 未確認(\d+)輛$/;
const MARKED_STATUS = new RegExp(`[（(【\\[]\\s*(${STATUS.join('|')})\\s*[）)】\\]]`, 'g');
const PLAIN_STATUS = new RegExp(`(?:^|\\s)(${STATUS.join('|')})(?=\\s|$)`);
const FIELD_MARKERS = /(任務|備註)\s*[:：]\s*/g;

function normalizeRosterText(text) {
  return text.replace(/\r\n?/g, '\n').trim();
}

// The checksum detects accidental changes to either part of a complete text export.
function rosterChecksum(text) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function encodeRosterReport(text, rows, marker = ROSTER_VERSION_LINE) {
  const source = normalizeRosterText(text);
  const [title, ...lines] = source.split('\n');
  const body = [title, marker, ...lines].join('\n');
  const fields = JSON.stringify(rows);
  return [body, '', ROSTER_DATA_LINE, rosterChecksum(body + '\n' + fields), fields].join('\n');
}

function rejectedRoster(issue) {
  return {rows: [], issues: [issue], ignored: [], blocked: true};
}

function readRosterReport(text) {
  const separator = '\n\n' + ROSTER_DATA_LINE + '\n';
  const at = text.lastIndexOf(separator);
  const marker = text.split('\n', 3).find(line => [ROSTER_VERSION_LINE, FIXED_VERSION_LINE].includes(line));
  if (!marker && at < 0) return null;
  if (!marker || at < 0) return rejectedRoster('完整文字名單不完整。請重新複製或匯出整份名單。');
  const payload = text.slice(at + separator.length);
  const split = payload.indexOf('\n');
  const fields = payload.slice(split + 1);
  if (split < 0 || payload.slice(0, split) !== rosterChecksum(text.slice(0, at) + '\n' + fields)) {
    return rejectedRoster('完整文字名單已更動或截斷。請使用完整的原始匯出內容。');
  }
  try {
    const rows = JSON.parse(fields);
    if (validRows(rows)) {
      return {rows, issues: [], ignored: [], snapshot: true, fixedSnapshot: marker === FIXED_VERSION_LINE};
    }
  } catch {
    // The original data block is never used as a partial roster.
  }
  return rejectedRoster('完整文字名單的原始欄位無效或含重複車號。');
}

function isReportPreamble(line, fromReport) {
  return REPORT_TITLE.test(line) || REPORT_CREW_LINE.test(line) || line === REPORT_PENDING_SCOPE || line === REPORT_COMPACT ||
    /^尚未建立紀錄[（(]固定編組預覽[）)]$/.test(line) ||
    /^(?:日期(?:[:：\s]|$)|派車確認表?$|北測派車(?:\s|$)|(?:列管|應派)\s*\d+\s*(?:台|輛))/.test(line) ||
    (fromReport && (REPORT_STATUS.test(line) || REPORT_TASK.test(line)));
}

function rosterUnitHeading(line, fromReport, summary) {
  if (fromReport && summary) return summary[1].trim() || UNCONFIRMED_UNIT;
  const clean = line.replace(LINE_DECORATION, '').trim();
  const explicit = clean.match(/^(?:排組|單位)\s*[:：]\s*(.*)$/) ||
    clean.match(/^(?:【([^】]+)】|\[([^\]]+)\])$/);
  if (explicit) return (explicit[1] ?? explicit[2]).trim() || null;
  const name = (summary ? summary[1].replace(LINE_DECORATION, '') : clean)
    .replace(/\s*[:：]\s*$/, '')
    .replace(/\s*[（(]\s*[0-9０-９]+\s*(?:台|輛)[^）)]*[）)]$/, '')
    .trim();
  if (!name) return null;
  if (summary || ORDER.includes(unitName(name)) || name === UNCONFIRMED_UNIT || unitCatalogue().some(entry => entry.name === name)) return name;
  if (/[:：]$/.test(clean) && /[\p{L}\p{N}]/u.test(name) && !VEHICLE_ID.test(clean)) return name;
  return /^[\p{L}\p{N}\s_·・－-]*(?:排|組|班|連|營|隊|中心|站|室)$/u.test(name) ? name : null;
}

function rosterVehicleFields(text, unit, fromReport) {
  const inside = CrewAudit.bracketPositions(text);
  const matches = [...text.matchAll(FIELD_MARKERS)].filter(match => !inside(match.index));
  const first = matches[0];
  const second = first && !(fromReport && first[1] === '備註') ? matches.find(m => m[1] !== first[1]) : null;
  const markers = [first, second].filter(Boolean);
  const fields = {task: '', note: ''};
  let people = text.slice(0, markers[0]?.index ?? text.length).trim();
  for (const [index, marker] of markers.entries()) {
    const key = marker[1] === '任務' ? 'task' : 'note';
    const value = text.slice(marker.index + marker[0].length, markers[index + 1]?.index ?? text.length).trim();
    fields[key] = value;
  }

  const explicit = [...people.matchAll(MARKED_STATUS)].pop();
  const label = explicit && (!fromReport || explicit.index + explicit[0].length === people.length)
    ? explicit
    : fromReport ? null : people.match(PLAIN_STATUS);
  const status = label?.[1] ?? (!fromReport && unit === '空車' ? '空車' : '正常派車');
  if (label) people = (people.slice(0, label.index) + people.slice(label.index + label[0].length)).trim();

  // The separator also preserves an intentionally empty left or right position.
  const {parts: names, separated} = CrewAudit.splitNames(people, {onSpaces: !fromReport});
  const [captain = '', driver = '', ...additional] = names;
  if (additional.length) fields.note = [fields.note, additional.join('、')].filter(Boolean).join('；');
  const unknownField = people.match(/(?:^|\s)([^\s:：、，,／/（）()]+)\s*[:：]/u)?.[1];
  return {captain, driver, status, ...fields, explicitStatus: Boolean(label), additional: additional.length, separated, unknownField};
}

function readRosterVehicle(id, unit, prefix, text, issues, {fromReport, compact, strict, classified, inferEmptyUnit = true}) {
  // Hide escaped punctuation while reading the inline fields, then restore their literal values.
  const literals = [];
  const input = compact ? text.replace(REPORT_LITERAL, (_, literal) => `\0${literals.push(literal ?? '\0') - 1}\0`) : text;
  const {explicitStatus, additional, separated, unknownField, ...fields} = rosterVehicleFields(input, unit, fromReport);
  if (literals.length) {
    for (const field of ['captain', 'driver', 'task', 'note']) {
      fields[field] = fields[field].replace(/\0(\d+)\0/g, (_, index) => literals[index]);
    }
  }
  if (additional) issues.push(`${id}：多於兩個人員欄位，已放入備註。`);
  if (unknownField) issues.push(`${id}：無法辨識欄位「${unknownField}」，請核對人員或派遣狀態。`);
  if (classified && (explicitStatus || fields.task)) {
    issues.push(`${id} 的狀態或任務須由分類標題提供，請人工核對。`);
  }
  if (fromReport && !separated && fields.captain) {
    issues.push(`${id}：舊版文字只有一個姓名，請核對車長與駕駛欄位。`);
  }
  if (!fromReport && !explicitStatus && (!inferEmptyUnit || unit !== '空車')) delete fields.status;
  return {id, unit, ...fields, ...(prefix.trim() ? {checked: CHECKED_MARK.test(prefix)} : {})};
}

function applyRosterRules(rows, rules, issues) {
  for (const line of rules) {
    const rule = line.match(/^(?:註|備註|注)\s*[:：]\s*(\S+)\s*(?:禮拜|星期|週)一車長派([^、，,]+)[、，,]\s*二[～~至-]五派(.+)$/u);
    const vehicle = rule ? idNorm(rule[1]) : '';
    const matches = valid(vehicle) ? rows.filter(c => c.id === vehicle)
      : /^\d+$/.test(vehicle) ? rows.filter(c => c.id.endsWith(vehicle)) : [];
    if (matches.length === 1) {
      matches[0].rule = {mon: rule[2].trim(), week: rule[3].trim()};
    } else {
      issues.push('未自動套用的規則：' + line);
    }
  }
}

function rosterVehiclePrefix(line, idIndex) {
  return line.slice(0, idIndex).replace(LINE_DECORATION, '').replace(/^[0-9０-９]+[.．、)）]\s*/, '');
}

function summaryVehicle(line) {
  const firstId = line.match(VEHICLE_ID);
  if (!firstId || ROW_PREFIX.test(rosterVehiclePrefix(line, firstId.index))) return null;
  const row = line.match(REPORT_SUMMARY_ROW);
  if (!row) return null;
  const [, unit, prefix, id, details] = row;
  return {id: idNorm(id), unit: unit.trim() || UNCONFIRMED_UNIT, prefix, details: details.trimStart()};
}

function readCompactDetails(lines, index, text) {
  while (lines[index + 1]?.startsWith(REPORT_CONTINUATION) || lines[index + 1] === REPORT_CONTINUATION.trimEnd()) {
    text += '\n' + lines[++index].slice(REPORT_CONTINUATION.length);
  }
  return {text, index};
}

function reportSingleLine(text) {
  return text.replace(/[\r\n]+/g, ' ／ ');
}

function reportTotal(lines) {
  for (const line of lines) {
    const count = line.trim().match(REPORT_TOTAL);
    if (count) return Number(count[1].normalize('NFKC'));
  }
  return null;
}

function checkReportTotal(parsed, expected, {allowExcluded = false} = {}) {
  const actual = parsed.rows.length;
  const includesExcludedVehicles = allowExcluded && expected === actual + parsed.ignored.length;
  if (expected !== null && expected !== actual && !includesExcludedVehicles) {
    parsed.blocked = true;
    parsed.issues.push(`報表列管 ${expected} 輛，辨識到 ${actual} 輛。請核對是否缺少車輛。`);
  }
  return parsed;
}

function mergeReportVehicle(rows, car, issues) {
  const previous = rows.get(car.id);
  if (!previous) {
    rows.set(car.id, car);
    return true;
  }
  const labels = Object.entries({
    unit: '排組', status: '派遣狀態', captain: '車長', driver: '駕駛', task: '任務', note: '備註', checked: '勾選'
  }).filter(([field]) => previous[field] !== undefined && car[field] !== undefined && previous[field] !== car[field])
    .map(([, label]) => label);
  if (!labels.length) {
    rows.set(car.id, {...previous, status: previous.status ?? car.status, task: previous.task ?? car.task});
    return true;
  }
  issues.push(`${car.id} 的${labels.join('、')}有衝突，請人工核對。`);
  return false;
}

function parseCompactRoster(lines, crewLine, summaryLines) {
  const expected = reportTotal(summaryLines);
  if (expected === null) return rejectedRoster('精簡明細版缺少列管總數。請貼上完整報表再核對。');
  const parsed = parseRosterLines(lines, {preambleEnd: crewLine, fromReport: true, compact: true});
  const rows = new Map(parsed.rows.map(car => [car.id, car]));
  const ignored = new Set(parsed.ignored);
  let section = null;
  for (let index = 0; index < summaryLines.length; index++) {
    const line = summaryLines[index].trim();
    const status = line.match(REPORT_STATUS)?.[1];
    const task = line.match(REPORT_TASK)?.[1];
    if (status !== undefined || task !== undefined) {
      section = {status, task: task?.trim()};
      continue;
    }
    if (!line || isReportPreamble(line, true)) continue;
    const entry = summaryVehicle(line);
    if (!entry) {
      parsed.issues.push(`第${index + 1}行無法辨識摘要明細，請人工核對。`);
      parsed.blocked = true;
      continue;
    }
    const details = readCompactDetails(summaryLines, index, entry.details);
    index = details.index;
    if (excluded(entry.id)) {
      ignored.add(entry.id);
      continue;
    }
    const car = readRosterVehicle(entry.id, entry.unit, entry.prefix, details.text, parsed.issues,
      {fromReport: true, compact: true});
    if ((section?.status !== undefined && section.status !== car.status) ||
        (section?.task !== undefined && section.task !== reportSingleLine(car.task).trim())) {
      parsed.issues.push(`${car.id} 的車輛明細與摘要分類有衝突，請人工核對。`);
      parsed.blocked = true;
    }
    if (!mergeReportVehicle(rows, car, parsed.issues)) parsed.blocked = true;
  }
  parsed.rows = [...rows.values()];
  parsed.ignored = [...ignored];
  parsed.issues = [...new Set(parsed.issues)];
  return checkReportTotal(parsed, expected);
}

function parsePlainRoster(text) {
  const lines = text.split('\n');
  const crewLine = lines.findIndex(line => REPORT_CREW_LINE.test(line.trim()));
  const summaryLines = crewLine === -1 ? lines : lines.slice(0, crewLine);
  const compact = summaryLines.some(line => line.trim() === REPORT_COMPACT);
  const titled = lines.slice(0, 3).some(line => REPORT_TITLE.test(line.trim()));
  if ((compact || titled) && summaryLines.some(line => REPORT_CATEGORY.test(line.trim()))) {
    return readLegacyGroupedReport(lines, crewLine);
  }
  const hasSummaryRows = summaryLines.some(summaryVehicle);
  if ((compact || hasSummaryRows || (titled && crewLine >= 0)) &&
      (crewLine === -1 || summaryLines.some(line => REPORT_ROW_START.test(line.trim())))) {
    return rejectedRoster('找不到有效的「左車長、右駕駛」分隔列。請貼上完整報表。');
  }
  // With no summary vehicles the current and V9.8 compact layouts have the same grouped roster.
  if (compact) return hasSummaryRows ? parseCompactRoster(lines, crewLine, summaryLines) : readLegacyGroupedReport(lines, crewLine);
  const fromReport = hasSummaryRows || titled;
  const parsed = parseRosterLines(lines, {preambleEnd: fromReport ? crewLine : -1, fromReport});
  // Older detailed reports have a complete grouped roster below the divider.
  return fromReport ? checkReportTotal(parsed, reportTotal(summaryLines), {allowExcluded: true}) : parsed;
}

function reportTypeCounts(summary) {
  const counts = new Map();
  for (const item of summary.split(/[、，,]/u)) {
    const part = item.trim().match(/^(\S+)\s+([0-9０-９]+)$/u);
    if (!part || counts.has(part[1])) return null;
    const number = Number(part[2].normalize('NFKC'));
    if (!Number.isSafeInteger(number) || number <= 0) return null;
    counts.set(part[1], number);
  }
  return counts;
}

function parseRosterLines(lines, {preambleEnd, fromReport, compact = false, strict = false, classified = false}) {
  const issues = [], ignored = [], rules = [];
  const vehicles = new Map();
  const reportedCounts = new Map();
  const reportTypes = new Map();
  const ignoredByUnit = new Map();
  let unit = UNCONFIRMED_UNIT;
  let blocked = false;

  for (let index = preambleEnd + 1; index < lines.length; index++) {
    const line = strict ? lines[index].trimEnd() : lines[index].trim();
    if (!line || (!strict && isReportPreamble(line, fromReport))) continue;
    if (!strict && /^(?:註|備註|注)\s*[:：]/.test(line)) {
      rules.push(line);
      continue;
    }
    const summary = line.match(GROUP_STATISTICS);
    const heading = rosterUnitHeading(line, fromReport, summary);
    const vehicle = line.match(VEHICLE_ID);
    const prefix = vehicle ? rosterVehiclePrefix(line, vehicle.index) : '';
    const startsRow = vehicle && (fromReport ? /^[☑☐]\s*$/.test(prefix) : ROW_PREFIX.test(prefix));
    if (!startsRow && (strict ? summary : heading)) {
      unit = strict ? summary[1] : heading;
      if (strict) {
        const types = reportTypeCounts(summary[2]);
        if (reportTypes.has(unit) || !types) {
          issues.push(`排組「${unit}」的車種統計無法辨識或重複，請人工核對。`);
          blocked = true;
        }
        reportTypes.set(unit, types);
      } else if (preambleEnd >= 0 && summary) {
        const numbers = [...summary[2].matchAll(/\s+([0-9０-９]+)(?=\s*(?:[、，,]|$))/gu)];
        if (numbers.length) reportedCounts.set(unit,
          numbers.reduce((total, match) => total + Number(match[1].normalize('NFKC')), 0));
      }
      continue;
    }
    if (!startsRow || (strict && !reportTypes.has(unit))) {
      unit = UNCONFIRMED_UNIT;
      issues.push(`第${index + 1}行排組待確認：${line}`);
      if (compact || strict) blocked = true;
      continue;
    }

    const rowLine = index + 1;
    let rest = line.slice(vehicle.index + vehicle[0].length).replace(/^[:：\s]+/, '');
    if (compact) {
      const details = readCompactDetails(lines, index, rest);
      rest = details.text;
      index = details.index;
    } else if (preambleEnd >= 0 && /(?:任務|備註)\s*[:：]/.test(rest)) {
      // A report row's final field can continue on the following lines.
      const details = [rest];
      while (index + 1 < lines.length) {
        const next = lines[index + 1].trim();
        if (REPORT_ROW_START.test(next) || GROUP_STATISTICS.test(next)) break;
        details.push(lines[++index]);
      }
      rest = details.join('\n').trimEnd();
    }
    const id = idNorm(vehicle[0]);
    if (excluded(id)) {
      ignored.push(id);
      ignoredByUnit.set(unit, (ignoredByUnit.get(unit) || 0) + 1);
      if (strict) {
        issues.push(`${id} 已排除，請核對報表車輛。`);
        blocked = true;
      }
      continue;
    }
    if ((strict || !compact) && vehicles.has(id)) {
      blocked = true;
      issues.push(`第${rowLine}行重複車號：${id}（${vehicles.get(id).unit}、${unit}），請保留正確的一筆。`);
      continue;
    }
    const previousIssues = issues.length;
    const car = readRosterVehicle(id, unit, prefix, rest, issues, {fromReport, compact, strict, classified});
    if (strict && compact && issues.length > previousIssues) blocked = true;
    if (compact && !strict) {
      if (!mergeReportVehicle(vehicles, car, issues)) blocked = true;
    } else {
      vehicles.set(id, car);
    }
  }
  const rows = [...vehicles.values()];
  applyRosterRules(rows, rules, issues);
  for (const [name, expected] of reportedCounts) {
    const actual = rows.filter(car => car.unit === name).length;
    if (actual !== expected && actual + (ignoredByUnit.get(name) || 0) !== expected) {
      blocked = true;
      issues.push(`報表「${name}」列出 ${expected} 輛，辨識到 ${actual} 輛。請核對排組或多行內容。`);
    }
  }
  if (strict) {
    const countsByGroup = new Map();
    for (const car of rows) {
      if (!countsByGroup.has(car.unit)) countsByGroup.set(car.unit, new Map());
      const counts = countsByGroup.get(car.unit);
      const nameOfType = VehicleTypes.legacyName(car);
      counts.set(nameOfType, (counts.get(nameOfType) ?? 0) + 1);
    }
    for (const [name, expected] of reportTypes) {
      const actual = countsByGroup.get(name);
      if (!expected || expected.size !== actual?.size || [...expected].some(([nameOfType, count]) => actual.get(nameOfType) !== count)) {
        issues.push(`排組「${name}」的車種小計與實際車輛不符，請人工核對。`);
        blocked = true;
      }
    }
  }
  return {rows, issues, ignored, blocked};
}

function decodeReportCategory(line) {
  const match = line.match(REPORT_CATEGORY);
  if (!match) return null;
  const [, title, count] = match;
  const total = Number(count.normalize('NFKC'));
  if (STATUS.includes(title)) return {field: 'status', value: title, count: total};
  const name = title.replace(/^任務 /, '').replace(/\\([\\rn])/g, (_, char) => ({'\\': '\\', r: '\r', n: '\n'}[char]));
  return {field: 'task', value: name, count: total};
}

function readReportSections(lines, issues) {
  const sections = [];
  const seen = new Set();
  let section;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const category = decodeReportCategory(line);
    if (category) {
      const key = `${category.field} ${category.value}`;
      if (seen.has(key) || !category.value || !Number.isSafeInteger(category.count) || category.count <= 0) {
        issues.push(`分類「${category.value}」的標題或數量無效，請人工核對。`);
      }
      seen.add(key);
      section = {...category, lines: []};
      sections.push(section);
    } else if (section) {
      section.lines.push(rawLine);
    } else if (!isReportPreamble(line, false)) {
      issues.push(`無法辨識報表內容「${line}」，請人工核對。`);
    }
  }
  return sections;
}

function readLegacyGroupedReport(lines, crewLine) {
  const summary = lines.slice(0, Math.max(0, crewLine));
  const totals = summary.find(line => REPORT_COUNTS.test(line.trim()));
  if (crewLine < 0 || !totals) return rejectedRoster('找不到完整的列管統計與「左車長、右駕駛」分隔列，請人工核對。');
  const issues = [];
  const sections = readReportSections(summary, issues);
  const general = parseRosterLines(lines, {preambleEnd: crewLine, fromReport: true, compact: true, strict: true});
  let blocked = general.blocked || issues.length > 0;
  issues.push(...general.issues);
  const cars = new Map(general.rows.map(car => [car.id, car]));
  if (general.rows.some(car => !normal(car) || car.task)) {
    issues.push('精簡報表下方出現異動或任務車輛，請人工核對。');
    blocked = true;
  }
  for (const section of sections) {
    const details = parseRosterLines(section.lines, {
      preambleEnd: -1, fromReport: true, compact: true, strict: true, classified: true
    });
    if (details.blocked) blocked = true;
    issues.push(...details.issues);
    for (const car of details.rows) {
      const assigned = {...car, status: undefined, task: undefined, [section.field]: section.value};
      if (!mergeReportVehicle(cars, assigned, issues)) blocked = true;
    }
    if (details.rows.length !== section.count) {
      issues.push(`分類「${section.value}」標示 ${section.count} 輛，辨識到 ${details.rows.length} 輛，請人工核對。`);
      blocked = true;
    }
  }
  const rows = [...cars.values()].map(car => ({...car, status: car.status ?? '正常派車', task: car.task ?? ''}));
  const declared = totals.trim().match(REPORT_COUNTS).slice(1).map(Number);
  const parsed = checkReportTotal({rows, issues: [...new Set(issues)], ignored: general.ignored, blocked}, declared[0]);
  if (declared[0] === rows.length) {
    const {total, required, done} = counts(rows);
    if ([total, required, done, required - done].some((number, index) => declared[index] !== number)) {
      parsed.issues.push('應派、已派或未確認的統計與車輛明細不符，請人工核對。');
      parsed.blocked = true;
    }
  }
  return parsed;
}

function fragmentVehicle(line) {
  const vehicle = line.match(VEHICLE_ID);
  if (!vehicle) return null;
  const prefix = rosterVehiclePrefix(line, vehicle.index);
  if (!ROW_PREFIX.test(prefix)) return null;
  const details = line.slice(vehicle.index + vehicle[0].length).replace(/^[:：\s]+/, '');
  const people = details.split(FIELD_MARKERS)[0];
  const loose = people.search(MARKED_STATUS) >= 0 || PLAIN_STATUS.test(people) ||
    (people && !people.startsWith('（未確認）') && !/[:：、，,／/\\]/u.test(people));
  return {id: idNorm(vehicle[0]), prefix, details, loose};
}

function parse(text, choices = {}, forceFragment = false, targetRows = []) {
  const source = normalizeRosterText(text);
  const snapshot = readRosterReport(source);
  if (snapshot) return forceFragment && snapshot.snapshot ? {...snapshot, fragment: true} : snapshot;
  // Initialization uses an empty, generic roster before preferences are loaded.
  if (!source) return parsePlainRoster(source);
  const knownTasks = [...taskGroups(reportChoiceRows()).keys()];
  const existing = new Map(targetRows.map(car => [car.id, car]));
  const options = {
    normalizeId: idNorm, statuses: STATUS, tasks: knownTasks, choices,
    getType: car => typeInfo(existing.get(car.id) ?? car)
  };
  const modern = !forceFragment && DispatchReport.read(source, options);
  if (modern) return checkImportedCrew(modern, existing, knownTasks);
  const lines = source.split('\n');
  const legacyComplete = lines.some(line => REPORT_TITLE.test(line.trim())) &&
    lines.some(line => REPORT_CREW_LINE.test(line.trim())) && reportTotal(lines) !== null &&
    lines.some(line => REPORT_ROW_START.test(line.trim()) || summaryVehicle(line.trim()));
  const fragment = (forceFragment || !legacyComplete) && DispatchReport.readFragment(source, {
    ...options, force: forceFragment,
    unitHeading: line => rosterUnitHeading(line, false, line.match(GROUP_STATISTICS)),
    legacyRow: fragmentVehicle, applyRules: applyRosterRules,
    legacyFields: (details, id, unit, prefix, issues) => omitEmptyImportFields(
      readRosterVehicle(id, unit, prefix, details, issues, {fromReport: false, inferEmptyUnit: false}))
  });
  const parsed = fragment || parsePlainRoster(source);
  if (legacyComplete) parsed.complete = true;
  if (!fragment) parsed.rows = parsed.rows.map(omitEmptyImportFields);
  if (parsed.rows.length) {
    const gaps = DispatchReport.importGaps(parsed.rows);
    parsed.needsChecks = gaps.needsChecks;
    parsed.issues.push(gaps.message);
    parsed.needsStatuses = parsed.rows.some(car => car.status === undefined);
  }
  return checkImportedCrew(parsed, existing, knownTasks);
}

function omitEmptyImportFields(car) {
  return Object.fromEntries(Object.entries(car)
    .filter(([field, value]) => !['captain', 'driver', 'note', 'task'].includes(field) || value !== ''));
}

function checkImportedCrew(parsed, existing, knownTasks) {
  const tasks = new Set(knownTasks);
  parsed.rows = parsed.rows.map(car => {
    const previous = existing.get(car.id);
    const {car: cleaned, changes, unresolved} = CrewAudit.clean(car, {
      statuses: STATUS, tasks, includeRules: true, fallbackNote: previous?.note
    });
    for (const {label, before, after} of changes) {
      parsed.issues.push(`${car.id}：${label}「${before}」→「${after || '空白'}」。有意義的附註已移至備註。`);
    }
    if (!unresolved.length) return cleaned;
    const alreadyStored = unresolved.every(label => {
      if (label === '車長') return previous?.captain === car.captain;
      if (label === '駕駛') return previous?.driver === car.driver;
      return JSON.stringify(previous?.rule) === JSON.stringify(car.rule);
    });
    parsed.issues.push(`${car.id}：${unresolved.join('、')}欄位有未辨識附註。${alreadyStored ? '保留本機原值，請在資料異常檢查核對。' : '請修正來源後再辨識。'}`);
    parsed.blocked ||= !alreadyStored;
    return cleaned;
  });
  return parsed;
}
function fixed(rows){return rows.map(c=>({...c,checked:false}))}function dayRows(base,date){return fixed(base).map(c=>({...c,captain:c.rule?(dow(date)===1?c.rule.mon:dow(date)>=2&&dow(date)<=5?c.rule.week:'待確認'):c.captain}))}
function initial() {
  return {version: 5, base: fixed(parse(raw).rows), date: dateNow(), rows: [], history: {}, noDateRecords: true};
}
function validRows(rows) {
  return Array.isArray(rows) && rows.every(car =>
    car && typeof car.id === 'string' && valid(car.id) && !excluded(car.id) &&
    typeof car.unit === 'string' && STATUS.includes(car.status) &&
    ['captain', 'driver', 'note'].every(field => typeof car[field] === 'string') &&
    typeof car.checked === 'boolean' && (car.task === undefined || typeof car.task === 'string') &&
    (car.vehicleType === undefined || VehicleTypes.validOverride(car.vehicleType)) &&
    (!car.rule || (typeof car.rule.mon === 'string' && typeof car.rule.week === 'string'))
  ) && new Set(rows.map(car => car.id)).size === rows.length;
}

function validState(data) {
  return data && data.version === 5 && validDate(data.date) && validRows(data.base) &&
    validRows(data.rows) && data.history && typeof data.history === 'object' && !Array.isArray(data.history) &&
    (data.taskCatalogue === undefined || TaskCatalogue.valid(data.taskCatalogue, TASK_STATUS)) &&
    (data.crewDirectory === undefined || CrewDirectory.valid(data.crewDirectory, STATUS, id => valid(id) && !excluded(id))) &&
    (data.fixedUndo === undefined || (data.fixedUndo && validRows(data.fixedUndo.rows) &&
      typeof data.fixedUndo.expected === 'string' && /^[0-9a-f]{64}$/u.test(data.fixedUndo.expected))) &&
    Object.entries(data.history).every(([date, rows]) => validDate(date) && validRows(rows));
}
function migrate(s){if(s.lastUpdate&&!s.updateByDate){s.updateByDate={[s.lastUpdate.date||s.date]:{...s.lastUpdate,date:s.lastUpdate.date||s.date}}}for(const rows of [s.base,s.rows,...Object.values(s.history)])for(const c of rows){if(c.task===undefined){c.task=''}}return s}
const storageMessages = {
  recovery: '安全復原模式：本機資料格式異常，原始內容已保留。可下載原始內容，或匯入有效的備份。',
  unreadable: '安全復原模式：無法讀取本機資料。原始資料未被變更，請確認瀏覽器允許本機儲存後重新載入，再視需要匯入備份。',
  failure: '本機儲存失敗，本次異動未儲存。請確認瀏覽器儲存權限或剩餘空間後重試。',
  conflict: '另一個分頁已變更本機資料。本頁已停止寫入，請重新載入後再操作。',
  unsupported: '此瀏覽器無法安全處理多分頁寫入。請使用支援 Web Locks 的瀏覽器開啟本網站。'
};
const STORAGE_VIEW_PREFIX = KEY + ':view:';
let state = initial();
let storedText;
let storageProblem = '';
let storageView = null;
let writing = false;
let restoreFailed = false;

try {
  storedText = localStorage.getItem(KEY);
  if (storedText !== null) {
    const loaded = JSON.parse(storedText);
    if (!validState(loaded)) throw new Error('Invalid dispatch data');
    state = migrate(loaded);
  }
} catch {
  storageProblem = storedText === undefined ? 'unreadable' : 'recovery';
}
if (!navigator.locks && !storageProblem) storageProblem = 'unsupported';

function showStorageStatus() {
  const message = (storageMessages[storageProblem] || '') + (storageProblem === 'recovery' && restoreFailed
    ? ' 備份還原未能儲存，請檢查瀏覽器權限或剩餘空間後重試。' : '');
  $('storageBanner').hidden = !message;
  if ($('storageMessage').textContent !== message) $('storageMessage').textContent = message;
  if ($('editorStorage').textContent !== message) $('editorStorage').textContent = message;
  $('editorStorage').hidden = !message;
  $('reloadStorage').hidden = !['unreadable', 'conflict'].includes(storageProblem);
  $('recoverStorage').hidden = storageProblem !== 'recovery';
  $('downloadRaw').hidden = storageProblem !== 'recovery';
  $('storage').textContent = message || '資料保存在此瀏覽器。';
  renderDateSelection();
  renderBatchControls();
  if (pendingImport) updateImportAction();
  if ($('fixedSettings').open) $('undoFixed').disabled = !state.fixedUndo || !canWrite();
  if ($('fixedApplyDialog').open) renderFixedDatePlan();
}

function setStorageProblem(problem) {
  storageProblem = problem;
  if (problem === 'conflict') {
    reviewUndo = null;
    releaseStorageView();
  }
  showStorageStatus();
}

function canWrite(restore = false) {
  return !storageProblem || storageProblem === 'failure' || (restore && storageProblem === 'recovery');
}

async function storageDigest(text) {
  const input = new TextEncoder().encode(text === null ? 'absent' : 'present:' + text);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function storageViewName(text) {
  return STORAGE_VIEW_PREFIX + await storageDigest(text);
}

function fixedDigest(rows) {
  return storageDigest(JSON.stringify(rows.map(car => ({...car, task: car.task ?? ''}))));
}

function holdStorageView(name) {
  const view = {name};
  return new Promise((ready, failed) => {
    navigator.locks.request(name, {mode: 'shared'}, () => new Promise(release => {
      view.release = release;
      storageView = view;
      ready();
    })).catch(error => {
      if (storageView === view) setStorageProblem('conflict');
      failed(error);
    });
  });
}

function releaseStorageView() {
  const view = storageView;
  storageView = null;
  view?.release();
}

function hasNewerStorageView(held, name) {
  return held.some(lock => lock.name.startsWith(STORAGE_VIEW_PREFIX) && lock.name !== name);
}

async function openStorageView() {
  if (!navigator.locks || storedText === undefined) return false;
  try {
    return await navigator.locks.request(KEY, async () => {
      const name = await storageViewName(storedText);
      const {held} = await navigator.locks.query();
      if (localStorage.getItem(KEY) !== storedText || hasNewerStorageView(held, name)) {
        setStorageProblem('conflict');
        return false;
      }
      await holdStorageView(name);
      return true;
    });
  } catch {
    if (storageProblem !== 'recovery') setStorageProblem('unsupported');
    return false;
  }
}

async function commitChange(change, {
  restore = false, preserveStoredFields = false, trackTasks = !preserveStoredFields, trackFixed = false, crewSources = []
} = {}) {
  if (writing || !canWrite(restore)) return false;
  if (!navigator.locks) {
    if (storageProblem === 'recovery') toast(storageMessages.unsupported);
    else setStorageProblem('unsupported');
    return false;
  }
  writing = true;
  try {
    if (!await storageViewReady) {
      if (storageProblem === 'recovery') toast(storageMessages.unsupported);
      return false;
    }
    return await navigator.locks.request(KEY, async () => {
      // A tab's storage cache can lag behind a write even after this lock is granted.
      // Check the browser's shared snapshot locks as well as the raw stored value.
      const {held} = await navigator.locks.query();
      if (!canWrite(restore)) return false;
      const view = storageView;
      const writer = held.find(lock => lock.name === KEY);
      if (!view || !held.some(lock => lock.name === view.name && lock.clientId === writer?.clientId) ||
          hasNewerStorageView(held, view.name) || localStorage.getItem(KEY) !== storedText) {
        setStorageProblem('conflict');
        return false;
      }
      // Checked-only actions preserve even unmigrated fields in legacy records.
      const original = preserveStoredFields && storedText !== null ? JSON.parse(storedText) : clone(state);
      const beforeTasks = !restore && trackTasks ? taskEntries(original) : null;
      const beforeFixed = trackFixed ? JSON.stringify(original.base) : null;
      const storedTasks = original.taskCatalogue;
      const crewBefore = [...new Set(crewSources)].map(source => [source, crewSnapshot(original, source)]);
      const draft = await change(original);
      if (draft === null) return false;
      if (trackFixed && JSON.stringify(draft.base) !== beforeFixed) {
        draft.fixedUndo = {rows: JSON.parse(beforeFixed), expected: await fixedDigest(draft.base)};
      }
      if (beforeTasks && draft.taskCatalogue === storedTasks &&
          !TaskCatalogue.sameNames(beforeTasks, taskEntries(draft))) {
        draft.taskCatalogue = TaskCatalogue.collect(beforeTasks, taskRows(draft), TASK_STATUS);
      }
      if (crewBefore.length) {
        const at = Date.now();
        const assignments = crewBefore.flatMap(([source, before]) =>
          CrewDirectory.assignments(before, crewSnapshot(draft, source), at));
        if (assignments.length) {
          const allowed = crewNameValidator(draft);
          const entries = CrewDirectory.learn(draft.crewDirectory ?? [], assignments, allowed);
          if (JSON.stringify(entries) !== JSON.stringify(draft.crewDirectory ?? [])) draft.crewDirectory = entries;
        }
      }
      const nextText = JSON.stringify(draft);
      const nextState = preserveStoredFields ? migrate(draft) : draft;
      const changed = nextText !== storedText;
      localStorage.setItem(KEY, nextText);
      storedText = nextText;
      state = nextState;
      reviewUndo = null;
      try {
        if (changed) {
          await holdStorageView(await storageViewName(nextText));
          view.release();
          // Only passive snapshot locks are revoked. The dispatch write lock remains held.
          await navigator.locks.request(view.name, {steal: true}, () => {});
        }
        setStorageProblem('');
      } catch {
        releaseStorageView();
        setStorageProblem('unsupported');
      }
      return true;
    });
  } catch {
    if (storageProblem === 'recovery') {
      restoreFailed = true;
      showStorageStatus();
    } else {
      setStorageProblem('failure');
    }
    return false;
  } finally {
    writing = false;
  }
}

window.addEventListener('storage', event => {
  if (event.key !== KEY && event.key !== null) return;
  if (storedText === undefined) return;
  try {
    if (event.storageArea !== localStorage) return;
    if (localStorage.getItem(KEY) !== storedText) {
      setStorageProblem('conflict');
    } else if (reviewUndo && event.newValue !== storedText) {
      // An intervening write still invalidates undo if storage returns to the same value.
      reviewUndo = null;
      renderBatchControls();
    }
  } catch {
    if (canWrite()) setStorageProblem('failure');
  }
});
function validDate(d){return typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d+'T00:00:00Z'))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d&&d>='1900-01-01'&&d<='9999-12-31'}
// Keep the version-5 date/rows slot for saved data. The optional empty-set
// marker distinguishes no records from a saved day that has zero vehicles.
function hasPrimaryRecord(data) {
  return data.noDateRecords !== true || data.rows.length > 0 || Object.keys(data.history).length > 0;
}

function recordRows(data, date) {
  if (data.date === date && hasPrimaryRecord(data)) return data.rows;
  return Object.prototype.hasOwnProperty.call(data.history, date) ? data.history[date] : undefined;
}

function recordDates(data) {
  const dates = new Set(Object.keys(data.history));
  if (hasPrimaryRecord(data)) dates.add(data.date);
  return [...dates].sort().reverse();
}

function activeRows() {
  return recordRows(state, selectedDate) ?? dayRows(state.base, selectedDate);
}

function crewSnapshot(data, source) {
  const fixed = source === 'fixed';
  const rows = fixed ? data.base : recordRows(data, source) ?? dayRows(data.base, source);
  return CrewDirectory.snapshot(rows, fixed);
}

function crewNameValidator(data = state) {
  const tasks = new Set(taskEntries(data).map(task => task.name));
  return name => CrewDirectory.validName(name, STATUS, tasks);
}

function putRecord(draft, date, rows) {
  if (draft.date === date || !hasPrimaryRecord(draft)) {
    draft.date = date;
    draft.rows = rows;
  } else {
    draft.history[date] = rows;
  }
  delete draft.noDateRecords;
  return draft;
}

async function changeRecord(date, update, {
  todayOnly = false, existingOnly = false, trackFixed = false, preserveStoredFields = false, trackTasks = true, learnCrew = false
} = {}) {
  const requireToday = followingToday || todayOnly;
  let dayChanged = false;
  const saved = await commitChange(draft => {
    if (requireToday && date !== dateNow()) {
      dayChanged = true;
      return null;
    }
    const savedRows = recordRows(draft, date);
    if (existingOnly && !savedRows) return null;
    const rows = update(savedRows ?? dayRows(draft.base, date), draft);
    return rows === null ? null : putRecord(draft, date, rows);
  }, {trackFixed, preserveStoredFields, trackTasks,
    crewSources: learnCrew ? (trackFixed ? [date, 'fixed'] : [date]) : []});
  if (dayChanged) {
    refreshDate();
    toast('日期已跨日，請確認作業日期後再操作。');
  }
  return saved;
}

function clearCopyFallback(fallback = $('copyFallback')) {
  fallback.hidden = true;
  fallback.value = '';
  if (fallback.id === 'copyFallback') $('copyFallbackLabel').hidden = true;
}

function clearDrafts({all = false} = {}) {
  if (!$('editor').open || !editingFixed || all) {
    if ($('editor').open) $('editor').close();
    editing = null;
  }
  if ($('reviewDialog').open && (all || reviewRequest?.target === 'daily')) $('reviewDialog').close();
  if ($('fixedApplyDialog').open && (all || dailyRosterRequest)) $('fixedApplyDialog').close();
  if ($('copyDialog').open) $('copyDialog').close();
  if (all || importTarget === 'daily') {
    clearImportPreview();
    $('source').value = '';
  }
  importDrafts.daily = '';
  if (all) importDrafts.fixed = '';
  clearCopyFallback();
  previewDate = '';
}

function showDate(date) {
  if (date !== selectedDate) {
    clearDrafts();
    selectedDate = date;
  }
  render();
}

function chooseDate(date) {
  if (writing || !validDate(date)) {
    if (!writing) toast('請輸入有效日期');
    renderDateControls();
    return;
  }
  if (date !== selectedDate && hasCrewDraft() &&
      !confirm(`放棄 ${selectedDate} 尚未儲存的快速編組，切換到 ${date}？`)) {
    renderDateControls();
    return;
  }
  setFollowingDate(date);
  showDate(date);
}

function setFollowingDate(date) {
  followingToday = date === dateNow();
  preferences.pinnedDate = followingToday ? null : date;
  savePreferences('pinnedDate');
}

function rollover(today = dateNow()) {
  if (!followingToday || selectedDate === today || writing) return false;
  if (hasCrewDraft()) {
    $('batchError').textContent = `已跨日。草稿仍保留在 ${selectedDate}，確認後可儲存至原日期。`;
    return false;
  }
  showDate(today);
  return true;
}

function guardDay() {
  if (!followingToday || selectedDate === dateNow()) return false;
  rollover();
  toast('日期已跨日，請確認作業日期後再操作。');
  return true;
}

let pendingImport=null,editing=null,editingFixed=false,toastTimer;
function toast(s){if($('editor').open){$('editorMessage').textContent=s;return}$('toast').textContent=s;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{$('toast').hidden=true},3200)}
function normal(car) {
  return car.status === '正常派車';
}

function groups(rows) {
  return DispatchReport.ordered(rows.map(car => unitName(car.unit)), [
    ...ORDER, ...unitCatalogue().filter(entry => entry.active).map(entry => entry.name)
  ]);
}

const UI_KEY = 'dispatch-mobile-v92-ui';
const REPORT_UI_KEY = 'dispatch-report-ui';
const REPORT_PREFERENCE_FIELDS = ['reportDetails', 'vehicleCatalogue', 'reportFormat', 'reportPresets'];
const settingsDefaults = {theme: 'system', fontSize: 'normal', reportDetails: 'compact', pinnedDate: null};
const operationDefaults = {
  density: 'standard', quickBar: true, autoHide: false, collapsedUnits: [], keepFilters: false,
  statMode: 'all', statTask: '', lastCopy: 'full', dispatchFilters: null
};
const filterFields = {query: 'search', unit: 'unit', code: 'typeFilter', task: 'taskFilter', status: 'statusFilter', checked: 'checkFilter'};
const emptyFilters = {quick: 'all', query: '', unit: '', code: '', task: '', status: '', checked: ''};

function savedPreferences(key) {
  const saved = JSON.parse(localStorage.getItem(key));
  return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
}

function loadPreferences(key) {
  try {
    return savedPreferences(key);
  } catch {
    return {};
  }
}

const preferences = {...settingsDefaults, ...operationDefaults, ...loadPreferences(UI_KEY), ...loadPreferences(REPORT_UI_KEY)};
const pinnedDate = validDate(preferences.pinnedDate) ? preferences.pinnedDate : null;
let followingToday = pinnedDate === null;
let selectedDate = pinnedDate ?? dateNow();
let lastRenderedToday = '';
let selectedView = 'overview';
let previewDate = '';
const collapsedUnits = new Set(Array.isArray(preferences.collapsedUnits) ? preferences.collapsedUnits : []);
const savedFilters = preferences.dispatchFilters;
let dispatchFilter = {...emptyFilters};
if (savedFilters?.day === dateNow() || preferences.keepFilters) {
  for (const key of Object.keys(emptyFilters)) {
    if (typeof savedFilters?.[key] === 'string') dispatchFilter[key] = savedFilters[key];
  }
}
const checkedDates = new Set();
let deleteRequest = null;
let reviewRequest = null;
let reviewUndo = null;

function savePreferences(...fields) {
  try {
    for (const key of [UI_KEY, REPORT_UI_KEY]) {
      const changes = fields.filter(field => REPORT_PREFERENCE_FIELDS.includes(field) === (key === REPORT_UI_KEY));
      if (!changes.length) continue;
      const changed = Object.fromEntries(changes.map(field => [field, preferences[field]]));
      localStorage.setItem(key, JSON.stringify({...loadPreferences(key), ...changed}));
    }
    return true;
  } catch {
    // Keep the current display settings for this session.
    return false;
  }
}

const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');

function renderDisplay() {
  const theme = $('theme');
  const font = $('fontSize');
  const reportDetails = $('reportDetails');
  theme.value = preferences.theme;
  font.value = preferences.fontSize;
  reportDetails.value = preferences.reportDetails;
  if (!theme.value) theme.value = settingsDefaults.theme;
  if (!font.value) font.value = settingsDefaults.fontSize;
  if (!reportDetails.value) {
    preferences.reportDetails = settingsDefaults.reportDetails;
    reportDetails.value = preferences.reportDetails;
  }
  document.documentElement.dataset.theme = theme.value === 'system'
    ? (systemTheme.matches ? 'dark' : 'light') : theme.value;
  document.documentElement.dataset.font = font.value;
  const compact = preferences.density === 'compact';
  $('dispatch').dataset.density = compact ? 'compact' : 'standard';
  $('dispatchDensity').value = $('dispatch').dataset.density;
  $('densityToggle').setAttribute('aria-pressed', compact);
  $('dispatchAutoHide').checked = $('autoHideSetting').checked = Boolean(preferences.autoHide);
  $('quickBarSetting').checked = Boolean(preferences.quickBar);
  $('keepFiltersSetting').checked = Boolean(preferences.keepFilters);
  renderDock();
}

function bindDisplay() {
  $('theme').onchange = $('fontSize').onchange = () => {
    preferences.theme = $('theme').value;
    preferences.fontSize = $('fontSize').value;
    renderDisplay();
    savePreferences('theme', 'fontSize');
  };
  $('reportDetails').onchange = () => {
    preferences.reportDetails = $('reportDetails').value;
    savePreferences('reportDetails');
    refreshReportFormat();
  };
  if (systemTheme.addEventListener) systemTheme.addEventListener('change', renderDisplay);
  else systemTheme.addListener(renderDisplay);
  const setting = (field, value) => {
    preferences[field] = value;
    savePreferences(field);
    renderDisplay();
    if (field === 'autoHide') renderList();
  };
  $('dispatchDensity').onchange = () => setting('density', $('dispatchDensity').value);
  $('densityToggle').onclick = () => setting('density', preferences.density === 'compact' ? 'standard' : 'compact');
  $('dispatchAutoHide').onchange = $('autoHideSetting').onchange = event => setting('autoHide', event.target.checked);
  $('quickBarSetting').onchange = () => setting('quickBar', $('quickBarSetting').checked);
  $('keepFiltersSetting').onchange = () => setting('keepFilters', $('keepFiltersSetting').checked);
  $('resetOperationSettings').onclick = () => {
    if (!confirm('恢復預設顯示、篩選及報表格式？派車資料與自訂名單會保留。')) return;
    for (const key of ['theme', 'fontSize', 'reportDetails', 'pinnedDate']) preferences[key] = settingsDefaults[key];
    Object.assign(preferences, operationDefaults, {reportFormat: DispatchReport.format(), ignoredAudit: []});
    collapsedUnits.clear();
    resetFilters();
    savePreferences(...Object.keys(operationDefaults), 'theme', 'fontSize', 'reportDetails', 'reportFormat', 'ignoredAudit');
    renderDisplay();
    chooseDate(dateNow());
  };
  renderDisplay();
}

function showPage(view) {
  if (view === selectedView) return;
  document.getElementById(selectedView).hidden = true;
  document.getElementById(view).hidden = false;
  const active = $('navigation').querySelector('[aria-current]');
  active.removeAttribute('aria-current');
  $('navigation').querySelector('[data-view="' + view + '"]').setAttribute('aria-current', 'page');
  selectedView = view;
  renderDock();
  if (view === 'dispatch') selectImportTarget('daily');
  if (view === 'settings') updateNotificationState();
  render();
  window.scrollTo(0, 0);
}

function dateLabel(date, today = dateNow()) {
  return date === today ? '今天' : date < today ? '過去日期' : '未來日期';
}

function counts(rows) {
  const required = rows.filter(normal);
  return {total: rows.length, required: required.length, done: required.filter(c => c.checked).length};
}

function vehicleCatalogue(date = selectedDate) {
  return VehicleTypes.atDate(preferences.vehicleCatalogue, date);
}

function typeInfo(car, catalog = vehicleCatalogue()) {
  return VehicleTypes.describe(car, catalog);
}

function usedTypes(rows, catalog = vehicleCatalogue()) {
  const types = new Map(catalog);
  for (const car of rows) {
    const {code, name} = typeInfo(car, catalog);
    if (!types.has(code)) types.set(code, name);
  }
  return types;
}

function typeBreakdown(rows, catalog = vehicleCatalogue()) {
  return [...DispatchReport.countTypes(rows, car => typeInfo(car, catalog), [...catalog.keys()])];
}

function typeChips(rows, catalog) {
  return typeBreakdown(rows, catalog).map(([name, {count}]) => `<span class="badge">${esc(name)} ${count}</span>`).join('');
}

function typeOptions(types) {
  return [...types].map(([code, name]) => `<option value="${esc(code)}">${esc(name)}</option>`).join('');
}

function setEditorTypes(override, keepSelection = false) {
  const field = $('eType');
  const choice = keepSelection ? field.value : override?.code ?? '';
  const id = idNorm($('eId').value);
  const catalog = vehicleCatalogue(editingFixed ? dateNow() : selectedDate);
  const types = usedTypes(editorRows(), catalog);
  const automatic = valid(id) && !excluded(id) ? typeInfo({id}, catalog) : null;
  if (automatic && !types.has(automatic.code)) types.set(automatic.code, automatic.name);
  if (override && !types.has(override.code)) types.set(override.code, override.name);
  field.innerHTML = `<option value="">自動辨識${automatic ? '・' + esc(automatic.name) : ''}</option>` + typeOptions(types);
  field.value = types.has(choice) ? choice : '';
}

function chart(target, items, details = new Map()) {
  const max = Math.max(1, ...items.map(([, count]) => count));
  $(target).innerHTML = items.map(([label, count]) =>
    `<div class="chart-row"><div class="row between"><span>${esc(label)}</span><b>${count} 輛</b></div><progress value="${count}" max="${max}" aria-label="${esc(label)}：${count} 輛"></progress>${details.has(label) ? `<small>${esc(details.get(label))}</small>` : ''}</div>`
  ).join('');
}

function renderTaskFilters(rows) {
  const tasks = [...taskGroups(rows)].filter(([, cars]) => cars.length).map(([name]) => name);
  $('taskFilter').replaceChildren(new Option('全部任務', ''), new Option('未指定任務', taskValue('')),
    new Option('已指定任務', 'assigned'), ...tasks.map(name => new Option(name, taskValue(name))));
  $('statTask').replaceChildren(new Option('請選擇任務', ''), ...tasks.map(name => new Option(name)));
  $('statTask').value = tasks.includes(preferences.statTask) ? preferences.statTask : '';
  $('statMode').value = preferences.statMode;
  if (!$('statMode').value) $('statMode').value = 'all';
  $('statTaskLabel').hidden = $('statMode').value !== 'task';
}

function statisticScope(rows) {
  const mode = $('statMode').value;
  const task = $('statTask').value;
  const match = {
    all: filters.all, normal, done: filters.done, pending: filters.pending,
    other: car => car.status === '另有任務', notDispatched: car => car.status === '不派',
    disabled: car => car.status === DISABLED_STATUS,
    task: car => Boolean(task) && car.task === task
  }[mode];
  const label = mode === 'all' ? '' : mode === 'task'
    ? '指定任務・' + (task || '尚未選擇') : $('statMode').selectedOptions[0]?.textContent;
  return {rows: rows.filter(match ?? filters.all), label};
}

function statisticsModel(rows) {
  const catalog = vehicleCatalogue();
  return DispatchReport.statistics(rows, {
    units: groups(rows), unitOf: car => unitName(car.unit), getType: car => typeInfo(car, catalog),
    catalogOrder: [...catalog.keys()]
  });
}

function renderStats(daily = activeRows()) {
  const {rows} = statisticScope(daily);
  const model = statisticsModel(rows);
  const types = [...model.types.keys()];
  const cells = values => types.map(t => `<td>${values.get(t)?.count ?? 0}</td>`).join('');
  const units = model.groups.map(({unit, total, types}) =>
    `<tr><th scope="row">${esc(unit || '未填排組')}</th>${cells(types)}<td>${total}</td></tr>`);
  $('stats').innerHTML = `<table><thead><tr><th scope="col">排組</th>${types.map(t => `<th scope="col">${esc(t)}</th>`).join('')}<th scope="col">合計</th></tr></thead><tbody>${units.join('')}</tbody><tfoot><tr><th scope="row">合計</th>${cells(model.types)}<td>${model.total}</td></tr></tfoot></table>`;
  chart('typeChart', [...model.types].map(([name, {count}]) => [name, count]));
  const tasks = [...taskGroups(rows), ['', rows.filter(car => !car.task)]]
    .filter(([, cars]) => cars.length).map(([label, cars]) => [label || '未指定任務', cars]);
  const detail = cars => typeBreakdown(cars).map(([name, {count}]) => `${name} ${count}`).join('、');
  chart('taskStats', tasks.map(([label, cars]) => [label, cars.length]),
    new Map(tasks.map(([label, cars]) => [label, detail(cars)])));
}

function renderOverview(rows, units) {
  const {total, required, done} = counts(rows);
  const percentage = required ? Math.round(done / required * 100) : 0;
  $('completionRing').style.setProperty('--progress', percentage + '%');
  $('completionRing').setAttribute('aria-label', required ? `完成率 ${percentage}%` : '沒有應派車輛');
  $('completionValue').textContent = required ? percentage + '%' : '—';
  $('completionLabel').textContent = required ? `已派 ${done} 輛，共 ${required} 輛應派` : '目前沒有應派車輛';
  const metric = ([name, count]) => `<div class="metric"><b>${count}</b><span>${esc(name)}</span></div>`;
  const countStatus = (...statuses) => rows.filter(c => statuses.includes(c.status)).length;
  $('metrics').innerHTML = [['列管', total], ['應派', required], ['已派', done], ['未確認', required - done]].map(metric).join('');
  $('secondaryMetrics').innerHTML = [
    ['另有任務', countStatus('另有任務')], ['空車', countStatus('空車')],
    ['不派', countStatus('不派', '臨時不派')], ['待命', countStatus('待命')],
    ['維修', countStatus('故障維修')], ['停用', countStatus(DISABLED_STATUS)]
  ].map(metric).join('');
  $('overviewTypes').innerHTML = typeBreakdown(rows).map(([name, {count}]) => metric([name, count])).join('');
  $('overviewTypesPanel').hidden = !total;
  const byUnit = RosterChanges.group(rows, car => unitName(car.unit));
  $('groupProgress').innerHTML = units.map(unit => {
    const group = counts(byUnit.get(unit));
    return `<button class="unit-progress" type="button" data-unit="${esc(unit)}"><span class="row between"><strong>${esc(unit)}</strong><small>已派 ${group.done} / ${group.required}・列管 ${group.total}</small></span><progress value="${group.done}" max="${group.required || 1}" aria-label="排組派車進度"></progress></button>`;
  }).join('') || '<p class="muted">尚無排組。可匯入名單或新增車輛。</p>';

  const people = new Map();
  for (const car of rows.filter(c => normal(c) || c.status === '另有任務')) {
    for (const name of [car.captain, car.driver].map(x => x.replace(/⚠️?/g, '').trim())) {
      if (!name || name === '待確認') continue;
      if (!people.has(name)) people.set(name, []);
      people.get(name).push(car.id);
    }
  }
  const warnings = [...people].filter(([, ids]) => ids.length > 1)
    .map(([name, ids]) => `${name} 重複編組：${ids.join('、')}`);
  $('warnings').hidden = !warnings.length;
  $('warningTitle').textContent = `編組警示（${warnings.length}）`;
  $('warning').innerHTML = warnings.map(w => `<li>${esc(w)}</li>`).join('');
  const ignored = ignoredAuditKeys();
  const issues = scanIssues(rows, 'daily').filter(issue => issue.severity === 'required' || !ignored.has(issue.key));
  $('openAudit').textContent = `資料異常・必須處理 ${issues.filter(issue => issue.severity === 'required').length}・待核對 ${issues.filter(issue => issue.severity === 'review').length}`;
}

function renderDateSelection() {
  $('selectedDateCount').textContent = `已選 ${checkedDates.size} 筆`;
  $('deleteSelectedDates').disabled = !checkedDates.size || !canWrite();
}

function renderHistory() {
  const today = dateNow();
  const dates = recordDates(state);
  const deletable = new Set(dates.filter(date => date !== today));
  for (const date of checkedDates) {
    if (!deletable.has(date)) checkedDates.delete(date);
  }
  $('historySelection').hidden = deletable.size === 0;
  renderDateSelection();
  $('historyList').innerHTML = dates.map(date => {
    const current = date === selectedDate;
    const {total, done} = counts(recordRows(state, date));
    const select = deletable.has(date)
      ? `<label><input type="checkbox" data-select-date="${date}" aria-label="選取 ${date}" ${checkedDates.has(date) ? 'checked' : ''}>選取</label>`
      : '';
    const remove = deletable.has(date)
      ? `<button type="button" class="danger" data-delete-date="${date}" aria-label="刪除 ${date}">刪除</button>`
      : '';
    return `<div class="history-item">
      <button type="button" class="history-date" data-date="${date}" ${current ? 'aria-current="date"' : ''}><strong>${date}</strong> <span class="badge">${dateLabel(date, today)}${current ? '・操作中' : ''}</span><br><small>列管 ${total}・已派 ${done}</small></button>
      <div class="row history-actions">${select}<button type="button" data-preview-date="${date}" aria-expanded="${previewDate === date}">預覽</button>${remove}</div>
    </div>`;
  }).join('') || '<p class="muted">尚無已儲存的日期紀錄。</p>';
  const preview = recordRows(state, previewDate);
  $('historyText').hidden = !preview;
  showReportMode('historyReportMode', Boolean(preview));
  try {
    $('historyText').textContent = preview ? report(previewDate, preview) : '';
  } catch (error) {
    $('historyText').textContent = '報表預覽已停止。' + error.message;
  }
}

function render() {
  const rows = activeRows();
  if (lastRenderedToday && lastRenderedToday !== dateNow() && !preferences.keepFilters) {
    resetFilters({remember: true});
  }
  renderDateControls();
  if (selectedView === 'overview') renderOverview(rows, groups(rows));
  if (selectedView === 'dispatch') {
    renderDispatchOptions(rows);
    renderList(rows);
  }
  if (selectedView === 'statistics') {
    renderTaskFilters(rows);
    renderStats(rows);
  }
  if (selectedView === 'records') {
    renderHistory();
    renderSelectedReport();
  }
  if (selectedView === 'settings') {
    if ($('reportSettings').open) renderReportSettings();
    if ($('vehicleSettings').open) renderVehicleSettings();
    if ($('taskSettings').open) renderTaskSettings();
    if ($('personSettings').open) renderPeople();
    if ($('fixedSettings').open) renderFixedSettings();
    if ($('unitSettings').open) renderUnitSettings();
    if ($('auditSettings').open) renderAudit();
  }
  showStorageStatus();
}

const filters = {
  all: () => true,
  pending: c => normal(c) && !c.checked,
  done: c => normal(c) && c.checked,
  special: c => !normal(c),
  empty: c => c.status === '空車'
};

function renderDispatchOptions(rows) {
  $('unit').replaceChildren(new Option('全部排組', ''),
    ...groups(rows).map(unit => new Option(unit || '未填排組', unit)));
  const catalogue = vehicleCatalogue();
  const types = new Map(rows.map(car => typeInfo(car, catalogue)).map(({code, name}) => [code, name]));
  $('typeFilter').innerHTML = '<option value="">全部車種</option>' + typeOptions(types);
  renderTaskFilters(rows);
  for (const [key, id] of Object.entries(filterFields)) {
    const field = $(id);
    const previous = dispatchFilter[key];
    if (field.tagName === 'SELECT' && previous && ![...field.options].some(option => option.value === previous)) {
      const label = key === 'task' && previous.startsWith(TASK_OPTION_PREFIX) ? previous.slice(TASK_OPTION_PREFIX.length) : previous;
      field.add(new Option(label + '（此日無符合車輛）', previous));
    }
    field.value = previous;
  }
  for (const button of $('filters').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', button.dataset.filter === dispatchFilter.quick);
  }
}

function dispatchMatches(rows) {
  const {query, unit, code, task, status, checked, quick} = dispatchFilter;
  const catalog = vehicleCatalogue();
  const needle = query.trim().normalize('NFKC').toLowerCase();
  return rows.filter(car => {
    if ((unit && unitName(car.unit) !== unit) || (status && car.status !== status) ||
        (checked && car.checked !== (checked === 'yes')) || !(filters[quick] ?? filters.all)(car)) return false;
    if (task === 'assigned' ? !car.task : task && taskValue(car.task ?? '') !== task) return false;
    const vehicleType = typeInfo(car, catalog);
    return (!code || vehicleType.code === code) && (!needle || [car.id, car.captain, car.driver, car.task,
      car.note, car.status, unitName(car.unit), vehicleType.name, car.checked ? '已確認' : '未確認']
      .join(' ').normalize('NFKC').toLowerCase().includes(needle));
  });
}

function dispatchScope(rows = activeRows()) {
  const matching = dispatchMatches(rows);
  // Special dispatch states remain visible even when their confirmation box is checked.
  const hide = preferences.autoHide && dispatchFilter.quick !== 'done' && dispatchFilter.checked !== 'yes';
  return {matching, visible: hide ? matching.filter(car => !filters.done(car)) : matching};
}

function dispatchFilterLabel() {
  const active = Object.entries(filterFields).flatMap(([key, id]) => {
    const value = dispatchFilter[key].trim();
    if (!value) return [];
    const label = key === 'query' ? '搜尋「' + value + '」' : $(id).selectedOptions[0]?.textContent || value;
    return [label];
  });
  const quick = $('filters').querySelector('[aria-pressed="true"]');
  if (dispatchFilter.quick !== 'all' && quick) active.push(quick.textContent);
  return active.join('・');
}

function saveDispatchFilters() {
  preferences.dispatchFilters = {...dispatchFilter, day: dateNow()};
  savePreferences('dispatchFilters');
}

function resetFilters({renderNow = false, remember = false} = {}) {
  dispatchFilter = {...emptyFilters};
  renderDispatchOptions(activeRows());
  if (remember) saveDispatchFilters();
  if (renderNow) renderList();
}

function updateDispatchFilter(event) {
  const update = Object.entries(filterFields).find(([, id]) => id === event.target.id);
  if (!update) return;
  dispatchFilter[update[0]] = event.target.value;
  saveDispatchFilters();
  renderList();
}

function renderVehicle(car) {
  const id = esc(car.id);
  const unassigned = normal(car) && CrewDirectory.fields.some(key => !car[key]?.trim() || ['未指定', '待確認'].includes(car[key].trim()));
  const label = normal(car) ? (unassigned ? '尚未完成編組' : car.checked ? '已確認' : '未確認') : car.status;
  const details = [car.task && '任務：' + car.task, car.note && '備註：' + car.note];
  return `<div class="car ${car.checked ? 'done' : ''}" data-car="${id}"><label><input type="checkbox" data-check="${id}" ${car.checked ? 'checked' : ''} aria-label="確認 ${id}"><span><b>${id}</b><span class="badge ${normal(car) ? '' : 'special'}">${esc(label)}</span><small>${esc(car.captain || '未指定')}、${esc(car.driver || '未指定')}</small>${details.filter(Boolean).map(d => `<small>${esc(d)}</small>`).join('')}</span></label><button type="button" class="edit" data-edit="${id}" aria-label="修改 ${id}">修改</button></div>`;
}

function renderList(rows = activeRows()) {
  const {matching, visible} = dispatchScope(rows);
  const label = dispatchFilterLabel();
  const hidden = matching.length - visible.length;
  const total = counts(rows);
  $('filterSummary').textContent = `${label ? label + '・' : ''}顯示 ${visible.length} 輛・已派 ${total.done}/${total.required}・待確認 ${total.required - total.done}${hidden ? '・已隱藏 ' + hidden + ' 輛' : ''}`;
  $('showAllCars').hidden = !label && !preferences.autoHide;
  const byUnit = RosterChanges.group(rows, car => unitName(car.unit));
  const visibleByUnit = RosterChanges.group(visible, car => unitName(car.unit));
  const catalog = vehicleCatalogue();
  const groupList = groups(matching);
  $('list').innerHTML = groupList.map(group => {
    const full = byUnit.get(group);
    const {total, required, done} = counts(full);
    const cars = visibleByUnit.get(group) ?? [];
    return `<details class="panel unit-card" data-group="${esc(group)}" ${collapsedUnits.has(group) ? '' : 'open'}>
      <summary>${esc(group || '未填排組')}<small>已派 ${done}/${required}・列管 ${total}</small>
        <progress value="${done}" max="${required || 1}" aria-label="排組派車進度"></progress>
        <span class="chips">${typeChips(full, catalog)}</span>
      </summary>${cars.map(renderVehicle).join('') || '<p class="notice">此排組沒有符合顯示條件的車輛。</p>'}
    </details>`;
  }).join('') || '<section class="panel muted">沒有符合條件的車輛。</section>';
  $('expandUnits').disabled = ![...byUnit.keys()].some(unit => collapsedUnits.has(unit));
  $('collapseUnits').disabled = ![...byUnit.keys()].some(unit => !collapsedUnits.has(unit));
}

function saveCollapsedUnits() {
  preferences.collapsedUnits = [...collapsedUnits];
  savePreferences('collapsedUnits');
}

function renderPreservingScroll() {
  const y = window.scrollY;
  const anchor = [...$('list').querySelectorAll('[data-car]')].find(row => {
    const rect = row.getBoundingClientRect();
    return rect.height && rect.top >= 0 && rect.top < innerHeight;
  });
  const top = anchor?.getBoundingClientRect().top;
  const focused = document.activeElement?.dataset.check;
  render();
  const restored = anchor && [...$('list').querySelectorAll('[data-car]')].find(row => row.dataset.car === anchor.dataset.car);
  if (restored && restored.getBoundingClientRect().height) window.scrollBy(0, restored.getBoundingClientRect().top - top);
  else window.scrollTo(0, y);
  if (focused) $('list').querySelector(`[data-check="${CSS.escape(focused)}"]`)?.focus({preventScroll: true});
}

const batchFields = {checked: '確認勾選', captain: '車長', driver: '駕駛', task: '指定任務', note: '備註'};
const crewFields = choice => choice === 'both' ? ['captain', 'driver'] : [choice];

function restoreCrewFields(car, fixedCar, choice, tasks) {
  const next = {...car};
  const omitted = [];
  for (const key of crewFields(choice)) {
    const name = fixedCar?.[key]?.trim();
    if (!name || name === '待確認' || CrewAudit.diagnosis(name, STATUS, tasks)) omitted.push(batchFields[key]);
    else next[key] = fixedCar[key];
  }
  if (next.captain !== car.captain || next.driver !== car.driver) next.checked = false;
  return {car: next, omitted};
}

function batchRows(data, {target, date}) {
  return target === 'fixed' ? data.base : recordRows(data, date) ?? dayRows(data.base, date);
}

function renderBatchControls() {
  const disable = !canWrite() || !activeRows().length;
  for (const button of document.querySelectorAll('[data-command="batch"], [data-command="crew"]')) button.disabled = disable;
  $('createDailyRoster').disabled = !canWrite();
  $('batchFixed').disabled = !canWrite() || !state.base.length;
  $('cleanupAudit').disabled = !canWrite() || !$('auditList').querySelector('[data-clean-crew]');
  for (const button of $('auditList').querySelectorAll('[data-clean-crew]')) button.disabled = !canWrite();
  $('reviewUndo').hidden = !reviewUndo || reviewUndo.target === 'fixed';
  $('fixedBatchInfo').hidden = reviewUndo?.target !== 'fixed';
  $('undoAuditBatch').hidden = !reviewUndo || reviewUndo.target !== $('auditSource').value;
  if (reviewUndo) {
    const {label, scope, patches, clearedChecks} = reviewUndo;
    const change = clearedChecks ? `已取消 ${patches.size} 輛勾選` : `已異動 ${patches.size} 輛`;
    $(reviewUndo.target === 'fixed' ? 'fixedBatchInfo' : 'reviewUndoInfo').textContent = `${label}・${scope}・${change}`;
  }
  if ($('reviewDialog').open && !canWrite()) {
    $('batchError').textContent = storageMessages[storageProblem] ?? '';
    $('confirmReview').disabled = true;
  }
}

function requestBatch(target = 'daily', {operation = 'clear', id} = {}) {
  const dialog = $('reviewDialog');
  if (writing || dialog.open || !canWrite() || (target === 'daily' && guardDay())) return;
  const request = {target, date: selectedDate, label: target === 'fixed' ? '固定名單' : selectedDate};
  const rows = batchRows(state, request);
  if (!rows.length) return;
  request.units = groups(rows);
  request.selectedVehicles = new Set(id ? [id] : []);
  reviewRequest = request;
  const quick = operation === 'assign';
  $('reviewTitle').textContent = quick ? '快速編組' : '批次操作';
  $('batchOperationField').hidden = quick;
  $('reviewDate').textContent = target === 'fixed'
    ? '作業來源 固定名單。已儲存的日期紀錄會保留。'
    : `作業日期 ${request.date}${quick ? '' : '。固定名單會保留。'}`;
  const select = $('reviewUnit');
  select.replaceChildren(new Option('全部排組', ''),
    ...request.units.map((unit, index) => new Option(unit || '未填排組', 'unit:' + index)),
    new Option('多個指定排組', 'groups'), new Option('指定車輛', 'vehicles'));
  if (target === 'daily') select.add(new Option('目前篩選結果', 'filtered'));
  select.value = id ? 'vehicles' : '';
  for (const mode of ['crew', 'assign']) $('batchOperation').querySelector(`[value="${mode}"]`).disabled = target === 'fixed';
  $('batchOperation').value = operation;
  $('batchCrew').value = 'both';
  $('preserveCrewNotes').checked = true;
  $('batchStatus').value = '';
  $('batchTask').replaceChildren(new Option('請選擇任務', ''), new Option('清除指定任務', 'clear'),
    ...taskEntries().filter(entry => entry.active).map(({name}) => new Option(name, taskValue(name))));
  $('batchVehicleSearch').value = '';
  $('batchVehicleGroup').replaceChildren(new Option('全部排組', ''),
    ...request.units.map(unit => new Option(unit || '未填排組', 'unit:' + unit)));
  const catalog = vehicleCatalogue(target === 'fixed' ? dateNow() : request.date);
  const types = new Map(rows.map(car => typeInfo(car, catalog)).map(({code, name}) => [code, name]));
  $('batchVehicleType').innerHTML = '<option value="">全部車種</option>' + typeOptions(types);
  initCrewWorkspace(request, rows);
  for (const input of dialog.querySelectorAll('[name="clearField"]')) input.checked = input.value === 'checked';
  $('batchError').textContent = '';
  renderBatchChoices();
  showBatchPreview();
  dialog.showModal();
  dialog.querySelector('.dialog-body').scrollTop = 0;
}

function batchVehicleMatches() {
  const request = reviewRequest;
  const rows = batchRows(state, request);
  const code = $('batchVehicleType').value;
  const unit = $('batchVehicleGroup').value;
  const text = idNorm($('batchVehicleSearch').value);
  const catalog = vehicleCatalogue(request.target === 'fixed' ? dateNow() : request.date);
  return rows.filter(car => (!text || car.id.includes(text)) && (!code || typeInfo(car, catalog).code === code) &&
    (!unit || 'unit:' + unitName(car.unit) === unit));
}

function renderBatchChoices() {
  const {units, selectedVehicles} = reviewRequest;
  const value = $('reviewUnit').value;
  const byVehicle = value === 'vehicles';
  $('batchVehicleTools').hidden = !byVehicle;
  $('batchSelection').hidden = !['groups', 'vehicles'].includes(value);
  $('batchSelection').open = !$('batchSelection').hidden;
  if (byVehicle) {
    const matching = batchVehicleMatches();
    $('batchChoices').innerHTML = rosterGroups(matching).map(([unit, rows]) =>
      `<fieldset class="batch-unit"><legend>${esc(unit || '未填排組')}</legend><div class="choices">${rows.map(({id}) =>
        `<label class="choice"><input type="checkbox" data-batch-vehicle="${esc(id)}"
          ${selectedVehicles.has(id) ? 'checked' : ''}>${esc(id)}</label>`).join('')}</div></fieldset>`).join('') ||
      '<p class="notice">沒有符合條件的車輛。</p>';
    $('batchSelectedCount').textContent = `已選 ${selectedVehicles.size} 輛・符合 ${matching.length} 輛`;
    return;
  }
  $('batchChoices').innerHTML = value === 'groups' ? units.map((unit, index) =>
    `<label class="choice"><input type="checkbox" name="batchItem" value="${index}">${esc(unit || '未填排組')}</label>`).join('') : '';
}

function batchSelection(rows) {
  const {units, selectedVehicles} = reviewRequest;
  const value = $('reviewUnit').value;
  if (value === 'filtered') return dispatchScope(rows).visible;
  if (value === 'vehicles') return rows.filter(car => selectedVehicles.has(car.id));
  if (value === '') return rows;
  const selected = value === 'groups' ? [...$('batchChoices').querySelectorAll('[name="batchItem"]:checked')].map(field => Number(field.value))
    : [Number(value.slice(5))];
  const range = new Set(selected.map(index => units[index]));
  return rows.filter(car => range.has(unitName(car.unit)));
}

function crewComparison(before, after, edits) {
  const updated = RosterChanges.index(after);
  const line = (old, next, key) => `${batchFields[key]} ${old[key] || '未填'} → ${next[key] || '未填'}`;
  return `<details open><summary>編組前後・${edits.size} 輛</summary><ul>${before.filter(car => edits.has(car.id)).map(car =>
    `<li><strong>${esc(car.id)}・${esc(unitName(car.unit))}</strong><br>
      ${CrewDirectory.fields.map(key => esc(line(car, updated.get(car.id), key))).join('<br>')}</li>`).join('')}</ul></details>`;
}

function showBatchPreview() {
  const request = reviewRequest;
  if (!request) return;
  const operation = $('batchOperation').value;
  const assigning = operation === 'assign';
  const crewProposal = assigning ? request.crewPreview : null;
  const crewIssues = crewProposal?.issues ?? [];
  $('batchFields').hidden = operation !== 'clear';
  $('batchCrewFields').hidden = operation !== 'crew';
  $('batchMoveNotes').hidden = operation !== 'clean';
  $('batchStatusField').hidden = operation !== 'status';
  $('batchTaskField').hidden = operation !== 'task';
  $('reviewUnitLabel').hidden = assigning;
  $('batchSelection').hidden = assigning || !['groups', 'vehicles'].includes($('reviewUnit').value);
  $('quickCrewPanel').hidden = !assigning;
  $('crewPastePane').hidden = $('crewMode').value !== 'paste';
  $('crewTablePane').hidden = !$('crewPastePane').hidden;
  $('ignoreCrewIssuesLabel').hidden = !crewIssues.length;
  $('reviseCrew').hidden = !crewIssues.length;
  if (assigning && !crewProposal) {
    request.plan = null;
    $('reviewCount').textContent = '輸入或修改後，請先預覽異動。';
    $('batchDiff').textContent = '';
    $('confirmReview').disabled = true;
    return;
  }
  const saved = storedText === null ? state : JSON.parse(storedText);
  const rows = batchRows(saved, request);
  const selected = assigning ? rows.filter(car => crewProposal.edits.has(car.id)) : batchSelection(rows);
  const targets = new Set(selected.map(car => car.id));
  const fields = [...$('batchFields').querySelectorAll('input:checked')].map(input => input.value);
  const status = operation === 'normal' ? STATUS[0] : $('batchStatus').value;
  const pickedTask = $('batchTask').value;
  const task = pickedTask.startsWith(TASK_OPTION_PREFIX) ? pickedTask.slice(TASK_OPTION_PREFIX.length) : '';
  const takesStatus = operation === 'status' || operation === 'normal';
  const recheck = takesStatus || operation === 'task' || assigning;
  const tasks = new Set(taskEntries().map(({name}) => name));
  const crew = operation === 'crew' ? RosterChanges.index(dayRows(saved.base, request.date)) : null;
  const omissions = [];
  const next = rows.map(car => {
    if (!targets.has(car.id)) return car;
    if (operation === 'clear') {
      return {...car, ...Object.fromEntries(fields.filter(key => car[key]).map(key => [key, key === 'checked' ? false : '']))};
    }
    if (takesStatus) return status && car.status !== status ? {...car, status, checked: false} : car;
    if (operation === 'task') return pickedTask && (car.task ?? '') !== task ? {...car, task, checked: false} : car;
    if (assigning) return {...car, ...crewProposal.edits.get(car.id), checked: false};
    if (operation === 'clean') {
      const result = CrewAudit.clean(car, {statuses: STATUS, tasks, includeRules: request.target === 'fixed',
        moveNotes: $('preserveCrewNotes').checked});
      if (result.unresolved.length) omissions.push(`${car.id}・${result.unresolved.join('、')}需手動核對`);
      return result.car;
    }
    const result = restoreCrewFields(car, crew.get(car.id), $('batchCrew').value, tasks);
    if (result.omitted.length) omissions.push(`${car.id}・固定名單缺少可套用的${result.omitted.join('、')}`);
    return result.car;
  });
  const patches = RosterChanges.patches(rows, next);
  const renewed = next.filter(car => !car.checked && patches.get(car.id)?.some(
    ([key]) => CrewDirectory.fields.includes(key))).length;
  const clearedChecks = operation === 'clear' && fields.length === 1 && fields[0] === 'checked';
  const scope = assigning ? '快速編組' : $('reviewUnit').selectedOptions[0]?.textContent ?? '';
  const allowed = !crewIssues.length || $('ignoreCrewIssues').checked;
  request.plan = {patches, clearedChecks, scope, revision: storedText, operation, allowed};
  $('reviewCount').textContent = clearedChecks
    ? patches.size ? `將取消 ${patches.size} 輛勾選。` : '此範圍沒有已勾選的車輛。'
    : `選取 ${selected.length} 輛，將異動 ${patches.size} 輛。${operation === 'crew' ? `人員異動後須重新核對 ${renewed} 輛。`
      : recheck ? `異動後須重新核對 ${patches.size} 輛。` : ''}`;
  const heading = operation === 'clear' ? fields.map(field => batchFields[field]).join('、') || '未選取欄位'
    : takesStatus && status ? '派遣狀態・' + status
    : operation === 'task' && pickedTask ? '指定任務・' + (task || '清除')
    : $('batchOperation').selectedOptions[0].textContent;
  const warnings = (title, items) => items.length ? `<details class="warning"><summary>${title}・${items.length} 項</summary>
    <ul>${items.map(line => '<li>' + esc(line) + '</li>').join('')}</ul></details>` : '';
  $('batchDiff').innerHTML = `<p class="notice">${esc(scope)}・${esc(heading)}</p>` +
    rosterDiffMarkup(RosterChanges.difference(rows, next, unitName), request.label, {omitPeople: assigning}) +
    (assigning && patches.size ? crewComparison(rows, next, patches) : '') +
    warnings('略過的待核對欄位', omissions) + warnings('異常項目', crewIssues);
  $('confirmReview').disabled = !patches.size || !allowed || !canWrite();
}

async function confirmReview() {
  const dialog = $('reviewDialog');
  const request = reviewRequest;
  if (!dialog.open || !request || writing || !canWrite()) return;
  const plan = request.plan;
  if (!plan?.patches.size || !plan.allowed) return;
  const assigning = plan.operation === 'assign';
  const today = dateNow();
  const lateCrewSave = assigning && followingToday && request.date !== today;
  if (lateCrewSave && !confirm(`已跨日。將這次編組儲存到原作業日期 ${request.date}？`)) return;
  if (!lateCrewSave && request.target === 'daily' && guardDay()) return;
  $('confirmReview').disabled = true;
  let stale = false;
  let crossedDate = false;
  let previousFixedUndo;
  const saved = await commitChange(draft => {
    if (!dialog.open || reviewRequest !== request) return null;
    if (request.plan !== plan) {
      stale = true;
      return null;
    }
    if (request.target === 'daily' && (request.date !== selectedDate ||
        (followingToday && (lateCrewSave ? today !== dateNow() : request.date !== dateNow())))) {
      crossedDate = true;
      return null;
    }
    const next = storedText === plan.revision && RosterChanges.applyPatches(batchRows(draft, request), plan.patches);
    if (!next || !validRows(next)) {
      stale = true;
      return null;
    }
    if (request.target === 'fixed') {
      previousFixedUndo = draft.fixedUndo;
      draft.base = next;
      return draft;
    }
    return putRecord(draft, request.date, next);
  }, {preserveStoredFields: true, trackFixed: request.target === 'fixed',
    crewSources: ['crew', 'clean', 'assign'].includes(plan.operation) ? [request.target === 'fixed' ? 'fixed' : request.date] : [],
    trackTasks: [...plan.patches.values()].some(fields => fields.some(([key]) => key === 'task'))});
  if (stale && dialog.open && reviewRequest === request) {
    showBatchPreview();
    $('batchError').textContent = '資料已異動，請核對新的差異後再次確認。';
    return;
  }
  if (assigning && !saved && dialog.open && reviewRequest === request) {
    showBatchPreview();
    $('batchError').textContent = crossedDate
      ? `已跨日。草稿仍保留在 ${request.date}，請重新確認。`
      : storageMessages[storageProblem] ?? '尚未儲存，請重新核對編組。';
    return;
  }
  if (dialog.open && reviewRequest === request) dialog.close();
  if (saved) {
    if (canWrite()) reviewUndo = {...request, ...plan, revision: storedText, previousFixedUndo};
    renderPreservingScroll();
    const undo = selectedView === 'settings' && $('auditSettings').open ? 'undoAuditBatch'
      : request.target === 'fixed' ? 'undoFixed' : 'undoReview';
    $(undo).focus({preventScroll: true});
    if (assigning) toast(`已儲存 ${request.date} 的 ${plan.patches.size} 輛編組`);
  } else if (crossedDate) {
    refreshDate();
    toast('日期已跨日，請確認作業日期後再操作。');
  }
}

async function undoReview() {
  const receipt = reviewUndo;
  if (!receipt) return;
  const saved = await commitChange(draft => {
    if (reviewUndo !== receipt || storedText !== receipt.revision) return null;
    const next = RosterChanges.applyPatches(batchRows(draft, receipt), receipt.patches, true);
    if (!next) return null;
    if (receipt.target === 'daily') return putRecord(draft, receipt.date, next);
    draft.base = next;
    if (receipt.previousFixedUndo) draft.fixedUndo = receipt.previousFixedUndo;
    else delete draft.fixedUndo;
    return draft;
  }, {preserveStoredFields: true});
  if (saved) {
    renderPreservingScroll();
    toast(`已撤銷 ${receipt.label}・${receipt.scope} 的 ${receipt.patches.size} 輛異動`);
  }
}

function auditRows(rows, target) {
  if (storageProblem !== 'recovery') return rows;
  // A parseable but invalid backup can still be inspected without treating it as live data.
  try {
    const data = JSON.parse(storedText);
    const raw = target === 'fixed' ? data?.base : data?.date === selectedDate ? data.rows : data?.history?.[selectedDate];
    if (!Array.isArray(raw)) return [];
    return raw.map(car => {
      const fields = ['id', 'unit', 'captain', 'driver', 'status', 'task'];
      const known = Object.fromEntries(fields.map(key => [key, typeof car?.[key] === 'string' ? car[key] : '']));
      if (typeof car?.rule?.mon === 'string' && typeof car.rule.week === 'string') known.rule = car.rule;
      if (VehicleTypes.validOverride(car?.vehicleType)) known.vehicleType = car.vehicleType;
      return known;
    });
  } catch {
    return [];
  }
}

function scanIssues(rows, target) {
  const fixed = target === 'fixed';
  const scope = fixed ? '固定名單' : selectedDate;
  let reportError;
  if (!fixed && !['recovery', 'unreadable'].includes(storageProblem)) {
    try {
      report(selectedDate, rows);
    } catch (error) {
      reportError = error.message;
    }
  }
  const catalog = vehicleCatalogue(fixed ? dateNow() : selectedDate);
  return CrewAudit.inspect(auditRows(rows, target), {
    statuses: STATUS, tasks: new Set(taskEntries().map(({name}) => name)), type: car => typeInfo(car, catalog),
    unit: unitName, valid, excluded,
    taskValid: name => TaskCatalogue.canName(name) && !TaskCatalogue.reserved(name, TASK_STATUS),
    reportError, fixed
  }).map(issue => ({...issue, key: JSON.stringify([scope, issue.kind, issue.id, issue.detail])}));
}

let auditFindings = [];
const ignoredAuditKeys = () => new Set(Array.isArray(preferences.ignoredAudit) ? preferences.ignoredAudit : []);

function renderAudit() {
  const target = $('auditSource').value;
  const rows = target === 'fixed' ? state.base : activeRows();
  const ignored = ignoredAuditKeys();
  const scope = target === 'fixed' ? '固定名單' : selectedDate;
  const list = $('auditList');
  const expanded = new Set(list.dataset.scope === scope
    ? [...list.querySelectorAll('details[open]')].map(section => section.dataset.section) : ['required']);
  list.dataset.scope = scope;
  auditFindings = scanIssues(rows, target);
  const visible = auditFindings.filter(issue => issue.severity === 'required' || !ignored.has(issue.key) || $('revealAudit').checked);
  const labels = {required: '必須處理', review: '建議核對', info: '資訊提示'};
  const severities = Object.keys(labels);
  const readOnly = ['recovery', 'unreadable'].includes(storageProblem);
  $('auditCount').textContent = `${scope}${readOnly ? '・安全復原模式，僅供檢查' : ''}・${severities.map(
    key => labels[key] + ' ' + visible.filter(issue => issue.severity === key).length).join('・')}`;
  list.innerHTML = severities.map(severity => {
    const matching = visible.filter(issue => issue.severity === severity);
    if (!matching.length) return '';
    const categories = RosterChanges.group(matching, issue => issue.kind);
    return `<details data-section="${severity}" ${expanded.has(severity) ? 'open' : ''}><summary>${labels[severity]}・${matching.length} 項</summary>${
      [...categories].map(([kind, issues]) => {
        const key = `${severity}:${kind}`;
        return `<details data-section="${esc(key)}" ${expanded.has(key) ? 'open' : ''}><summary>${esc(kind)}・${issues.length} 項</summary>${issues.map(issue => {
          const index = auditFindings.indexOf(issue);
          return `<div class="audit-entry catalog-entry"><p>${esc([issue.id, issue.detail].filter(Boolean).join('・'))}</p><div class="row">
            ${issue.id && !readOnly ? `<button type="button" data-locate-audit="${index}">定位車輛</button>` : ''}
            ${issue.cleanable ? `<button type="button" data-clean-crew="${index}">清理預覽</button>` : ''}
            ${severity !== 'required' ? `<button type="button" data-ignore-audit="${index}">${ignored.has(issue.key) ? '恢復提示' : '稍後處理'}</button>` : ''}
          </div></div>`;
        }).join('')}</details>`;
      }).join('')}</details>`;
  }).join('');
  renderBatchControls();
}

function locateVehicle(id, target) {
  if (target === 'fixed') {
    $('fixedSettings').open = true;
    renderFixedSettings();
    const button = $('fixedList').querySelector(`[data-edit-fixed="${CSS.escape(id)}"]`);
    if (button) button.closest('details').open = true;
    button?.focus();
    return;
  }
  const car = activeRows().find(row => row.id === id);
  if (!car) return;
  if (preferences.autoHide) {
    preferences.autoHide = false;
    savePreferences('autoHide');
    renderDisplay();
  }
  resetFilters({remember: true});
  collapsedUnits.delete(unitName(car.unit));
  saveCollapsedUnits();
  showPage('dispatch');
  $('list').querySelector(`[data-edit="${CSS.escape(id)}"]`)?.focus();
}

function bindAudit() {
  $('openAudit').onclick = () => {
    $('auditSource').value = 'daily';
    showPage('settings');
    $('safetySettings').open = true;
    if ($('auditSettings').open) renderAudit();
    else $('auditSettings').open = true;
    $('auditSettings').querySelector('summary').focus();
  };
  $('auditSettings').ontoggle = () => { if ($('auditSettings').open) renderAudit(); };
  $('scanAudit').onclick = $('auditSource').onchange = $('revealAudit').onchange = renderAudit;
  $('cleanupAudit').onclick = () => requestBatch($('auditSource').value, {operation: 'clean'});
  $('auditList').onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    const {locateAudit, cleanCrew, ignoreAudit} = button.dataset;
    const issue = auditFindings[Number(locateAudit ?? cleanCrew ?? ignoreAudit)];
    if (!issue) return;
    const target = $('auditSource').value;
    if (locateAudit !== undefined) locateVehicle(issue.id, target);
    if (cleanCrew !== undefined) requestBatch(target, {operation: 'clean', id: issue.id});
    if (ignoreAudit !== undefined && issue.severity !== 'required') {
      const ignored = ignoredAuditKeys();
      if (!ignored.delete(issue.key)) ignored.add(issue.key);
      preferences.ignoredAudit = [...ignored];
      savePreferences('ignoredAudit');
      renderAudit();
    }
  };
}

function canDeleteDates(data, dates, today) {
  return dates.length > 0 && dates.every(date => date !== today && recordRows(data, date) !== undefined);
}

function removeDateRecords(draft, dates, today) {
  delete draft.noDateRecords;
  for (const date of dates) {
    delete draft.history[date];
    if (draft.updateByDate && typeof draft.updateByDate === 'object') delete draft.updateByDate[date];
    if (draft.lastUpdate?.date === date) delete draft.lastUpdate;
  }
  if (dates.includes(draft.date)) {
    const remaining = Object.keys(draft.history).sort().pop();
    draft.date = remaining ?? today;
    draft.rows = remaining ? draft.history[remaining] : [];
    if (remaining) {
      delete draft.history[remaining];
    } else {
      draft.noDateRecords = true;
    }
  }
  return draft;
}

function requestDateDeletion(dates) {
  if (writing || !canWrite() || $('deleteDatesDialog').open) return;
  if (!canDeleteDates(state, dates, dateNow())) {
    renderHistory();
    toast('今日紀錄不能刪除，請重新核對所選日期。');
    return;
  }
  deleteRequest = dates.slice().sort().reverse();
  $('deleteDatesList').replaceChildren(...deleteRequest.map(date => {
    const item = document.createElement('li');
    item.textContent = date;
    return item;
  }));
  $('deleteDatesStep').textContent = '第 1 次確認。請核對將刪除的日期。';
  $('deleteDatesList').scrollTop = 0;
  $('reviewDeleteDates').hidden = false;
  $('confirmDeleteDates').hidden = true;
  $('confirmDeleteDates').disabled = false;
  $('deleteDatesDialog').showModal();
}

async function confirmDateDeletion() {
  const dialog = $('deleteDatesDialog');
  const request = deleteRequest;
  if (!dialog.open || !request || $('confirmDeleteDates').hidden || writing) return;
  $('confirmDeleteDates').disabled = true;
  let datesChanged = false;
  const saved = await commitChange(draft => {
    if (!dialog.open || deleteRequest !== request) return null;
    const today = dateNow();
    // A future date can become today while the user confirms or waits for the lock.
    if (!canDeleteDates(draft, request, today)) {
      datesChanged = true;
      return null;
    }
    return removeDateRecords(draft, request, today);
  });
  if (deleteRequest === request) dialog.close();
  if (saved) {
    if (request.includes(selectedDate)) clearDrafts();
    if (request.includes(previewDate)) previewDate = '';
    render();
    $('historyTitle').focus();
    toast(`已刪除 ${request.length} 筆日期紀錄`);
  } else if (datesChanged) {
    refreshDate();
    renderHistory();
    toast('日期已有變動。今日紀錄不能刪除，請重新選取。');
  }
}

function savedVehicles() {
  return recordDates(state).flatMap(date => recordRows(state, date));
}

function reportChoiceRows() {
  return [...activeRows(), ...state.base, ...savedVehicles()];
}

function unitCatalogue() {
  if (!Array.isArray(preferences.unitCatalogue)) return [];
  return preferences.unitCatalogue.filter(entry => entry && typeof entry.name === 'string' &&
    !ORDER.includes(entry.name) && typeof entry.active === 'boolean');
}

function unitsForSettings() {
  const stored = new Map(unitCatalogue().map(entry => [entry.name, entry]));
  for (const row of reportChoiceRows()) {
    const name = unitName(row.unit);
    if (name && name !== UNCONFIRMED_UNIT && !ORDER.includes(name) && !stored.has(name)) stored.set(name, {name, active: true});
  }
  return [...stored.values()];
}

function renderUnitSettings() {
  const entries = unitsForSettings();
  $('unitEntries').innerHTML = `<p class="notice">預設排組・${ORDER.join('、')}</p>` + entries.map((entry, index) =>
    `<div class="catalog-entry row between"><span>${esc(entry.name)}${entry.active ? '' : '・已停用'}</span><div class="row">
      <button type="button" data-unit-index="${index}" data-unit-action="up" ${index ? '' : 'disabled'}>提前</button>
      <button type="button" data-unit-index="${index}" data-unit-action="down" ${index === entries.length - 1 ? 'disabled' : ''}>延後</button>
      <button type="button" data-unit-index="${index}" data-unit-action="active">${entry.active ? '停用' : '重新啟用'}</button>
    </div></div>`).join('');
}

function bindUnitSettings() {
  const save = entries => {
    preferences.unitCatalogue = entries;
    $('unitMessage').textContent = savePreferences('unitCatalogue') ? '已更新排組選項。' : '本機設定儲存失敗，變更只供這次使用。';
    renderUnitSettings();
  };
  $('unitSettings').ontoggle = () => { if ($('unitSettings').open) renderUnitSettings(); };
  $('unitForm').onsubmit = event => {
    event.preventDefault();
    const field = $('unitName');
    const name = unitName(field.value.trim());
    const entries = unitsForSettings();
    if (!name || name === UNCONFIRMED_UNIT || ORDER.includes(name) || entries.some(item => item.name === name)) {
      $('unitMessage').textContent = '請輸入新的排組名稱。';
      return;
    }
    save([...entries, {name, active: true}]);
    field.value = '';
  };
  $('unitEntries').onclick = event => {
    const clicked = event.target.closest('[data-unit-index]');
    if (!clicked) return;
    const entries = unitsForSettings();
    const entry = entries[Number(clicked.dataset.unitIndex)];
    if (!entry) return;
    if (clicked.dataset.unitAction === 'active') {
      save(entries.map(item => item === entry ? {...item, active: !item.active} : item));
      return;
    }
    const moved = moveItem(entries, entry, clicked.dataset.unitAction === 'up' ? -1 : 1);
    if (moved) save(moved);
  };
}

function persistCatalogue(catalogue) {
  preferences.vehicleCatalogue = {...preferences.vehicleCatalogue, [dateNow()]: {entries: [...catalogue]}};
  const saved = savePreferences('vehicleCatalogue');
  $('catalogMessage').textContent = saved ? '已更新本機車種對照。' : '本機設定儲存失敗，車種變更僅供這次使用。';
  $('catalogMessage').hidden = false;
  clearCopyFallback();
  render();
}

function renderVehicleSettings() {
  const today = dateNow();
  const catalogue = vehicleCatalogue(today);
  const archived = recordDates(state).filter(date => date !== today).flatMap(date => recordRows(state, date));
  const uses = [state.base, recordRows(state, today) ?? [], archived].map(rows => {
    const counts = new Map();
    for (const car of rows) {
      const code = typeInfo(car, catalogue).code;
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return counts;
  });
  $('catalogEntries').innerHTML = [...usedTypes(reportChoiceRows(), catalogue)].map(([code, name]) => {
    const editable = catalogue.has(code);
    const prefix = '軍' + code;
    const buttons = editable ? [['edit', '修改'], ['before', '提前'], ['after', '延後'], ['remove', '移除']]
      .map(([action, label]) => `<button type="button" data-code="${code}" data-catalog-action="${action}" aria-label="${esc(label + ' ' + prefix)}">${label}</button>`).join('') : '';
    return `<div class="catalog-entry stack"><div><strong>${prefix}・${esc(name)}</strong>
      <small>固定 ${uses[0].get(code) ?? 0}・今日 ${uses[1].get(code) ?? 0}・其他日期 ${uses[2].get(code) ?? 0}</small>
      </div>${buttons ? `<div class="row">${buttons}</div>` : ''}</div>`;
  }).join('');
}

function moveItem(items, item, offset) {
  const position = items.indexOf(item);
  const target = position + offset;
  if (position < 0 || target < 0 || target >= items.length) return null;
  const moved = [...items];
  [moved[position], moved[target]] = [moved[target], moved[position]];
  return moved;
}

function bindVehicleSettings() {
  const code = $('catalogCode'), name = $('catalogName');
  const stopEditing = () => {
    $('catalogForm').reset();
    code.readOnly = false;
    $('cancelCatalog').hidden = true;
    $('saveCatalog').textContent = '新增車種';
  };
  $('vehicleSettings').ontoggle = () => {
    if ($('vehicleSettings').open) renderVehicleSettings();
  if ($('taskSettings').open) renderTaskSettings();
  };
  $('catalogForm').onsubmit = event => {
    event.preventDefault();
    const prefix = VehicleTypes.normalizeCode(code.value);
    const label = name.value.trim();
    const catalogue = vehicleCatalogue(dateNow());
    if (!VehicleTypes.validCode(prefix) || !VehicleTypes.validName(label) ||
        (!code.readOnly && catalogue.has(prefix)) ||
        [...catalogue].some(([key, value]) => key !== prefix && value === label)) {
      $('catalogMessage').textContent = '請使用未重複的前綴及名稱。軍9維持排除。';
      $('catalogMessage').hidden = false;
      return;
    }
    catalogue.set(prefix, label);
    stopEditing();
    persistCatalogue(catalogue);
  };
  $('cancelCatalog').onclick = stopEditing;
  $('resetCatalog').onclick = () => {
    stopEditing();
    persistCatalogue(new Map(VehicleTypes.defaults));
  };
  $('catalogEntries').onclick = event => {
    const button = event.target.closest('[data-catalog-action]');
    if (!button) return;
    const {code: prefix, catalogAction} = button.dataset;
    const catalogue = vehicleCatalogue(dateNow());
    if (catalogAction === 'edit') {
      code.value = '軍' + prefix;
      code.readOnly = true;
      name.value = catalogue.get(prefix);
      $('cancelCatalog').hidden = false;
      $('saveCatalog').textContent = '儲存車種名稱';
      name.focus();
    } else if (catalogAction === 'remove') {
      if (!confirm(`移除軍${prefix}的車種對照？車輛及原有紀錄會保留。`)) return;
      catalogue.delete(prefix);
      stopEditing();
      persistCatalogue(catalogue);
    } else {
      const keys = moveItem([...catalogue.keys()], prefix, catalogAction === 'before' ? -1 : 1);
      if (keys) {
        persistCatalogue(new Map(keys.map(key => [key, catalogue.get(key)])));
        $('catalogEntries').querySelector(`[data-code="${prefix}"][data-catalog-action="${catalogAction}"]`)?.focus();
      }
    }
  };
}

function renderTaskSettings() {
  const today = dateNow();
  const usage = [state.base, recordRows(state, today) ?? [],
    recordDates(state).filter(date => date !== today).flatMap(date => recordRows(state, date))]
    .map(rows => {
      const counts = new Map();
      for (const {task} of rows) {
        if (!task) continue;
        const key = TaskCatalogue.key(task);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return counts;
    });
  const entries = taskEntries();
  $('taskEntries').innerHTML = entries.map(({name, active}, index) => {
    const key = TaskCatalogue.key(name);
    const toggle = active ? '停用' : '重新啟用';
    const button = (action, label, disabled = false) =>
      `<button type="button" data-task-action="${action}" data-index="${index}" aria-label="${esc(label + '任務 ' + name)}" ${disabled ? 'disabled' : ''}>${label}</button>`;
    return `<div class="catalog-entry stack"><div><strong>${esc(name)}</strong> ${active ? '' : '<span class="badge">已停用</span>'}
      <small>固定 ${usage[0].get(key) ?? 0}・今日 ${usage[1].get(key) ?? 0}・其他日期 ${usage[2].get(key) ?? 0}</small>
      </div><div class="row">${button('rename', '修改')}${button('before', '提前', !index)}
      ${button('after', '延後', index === entries.length - 1)}${button('toggle', toggle, TaskCatalogue.reserved(name, TASK_STATUS))}</div></div>`;
  }).join('');
}

function bindTaskSettings() {
  const field = $('taskName');
  const message = $('taskMessage');
  let editingName = '';
  const say = text => {
    message.textContent = text;
    message.hidden = false;
  };
  const cancel = () => {
    editingName = '';
    field.value = '';
    $('cancelTask').hidden = true;
    $('saveTask').textContent = '新增任務';
  };
  const save = async update => {
    if (!canWrite()) return false;
    if (!await commitChange(draft => {
      const entries = update(taskEntries(draft));
      if (!entries) return null;
      draft.taskCatalogue = entries;
      return draft;
    }, {preserveStoredFields: true})) return false;
    clearCopyFallback();
    render();
    say('已儲存常用任務');
    return true;
  };
  $('taskSettings').ontoggle = () => {
    if ($('taskSettings').open) renderTaskSettings();
  };
  $('cancelTask').onclick = cancel;
  $('taskForm').onsubmit = async event => {
    event.preventDefault();
    const name = TaskCatalogue.normalize(field.value);
    if (!TaskCatalogue.canName(name)) return say('請填任務名稱');
    if (TaskCatalogue.reserved(name, TASK_STATUS)) return say('任務名稱與派遣狀態或保留選項相同');
    if (name === editingName) {
      cancel();
      return;
    }
    const key = TaskCatalogue.key(name);
    const previousName = editingName;
    if (await save(entries => {
      if (entries.some(entry => entry.name !== previousName && TaskCatalogue.key(entry.name) === key)) {
        say('已有同名任務。若已停用，可在清單重新啟用。');
        return null;
      }
      const index = entries.findIndex(entry => entry.name === previousName);
      if (index < 0) return [...entries, {name, active: true}];
      const old = entries[index];
      // Retain the old name for records and prevent historical discovery from re-enabling it.
      const renamed = {name, active: old.active || TaskCatalogue.reserved(old.name, TASK_STATUS)};
      const previous = TaskCatalogue.key(old.name) === key ? [] : [{...old, active: false}];
      entries.splice(index, 1, renamed, ...previous);
      return entries;
    })) cancel();
  };
  $('taskEntries').onclick = event => {
    const button = event.target.closest('[data-task-action]');
    if (!button) return;
    const entry = taskEntries()[Number(button.dataset.index)];
    const action = button.dataset.taskAction;
    if (action === 'rename') {
      editingName = entry.name;
      field.value = entry.name;
      $('saveTask').textContent = '儲存新名稱';
      $('cancelTask').hidden = false;
      field.focus();
      return;
    }
    save(entries => {
      if (action === 'toggle') {
        return entries.map(item => item.name === entry.name ? {...item, active: !item.active} : item);
      }
      const names = moveItem(entries.map(item => item.name), entry.name, action === 'before' ? -1 : 1);
      const byName = new Map(entries.map(item => [item.name, item]));
      return names?.map(name => byName.get(name));
    });
  };
  $('resetTasks').onclick = async () => {
    if (!confirm('恢復預設任務選項？自訂選項會停用，仍可重新啟用。')) return;
    if (await save(TaskCatalogue.reset)) cancel();
  };
}

function showReportMode(id, visible) {
  const label = $(id);
  label.hidden = !visible || !preferences.reportFormat?.showMode;
  label.textContent = '報表模式：' + $('reportDetails').selectedOptions[0].textContent;
}

function reportRankOptions(rows, types) {
  return {
    typeOrder: types,
    taskOrder: new Map([...taskGroups(rows).keys()].map(task => [task, task])),
    unitOrder: new Map(groups(rows).map(unit => [unit, unit]))
  };
}

function reportTypes(rows) {
  const catalog = new Map([...vehicleCatalogue(dateNow()), ...vehicleCatalogue()]);
  return usedTypes(rows, catalog);
}

function renderReportSettings() {
  const options = DispatchReport.format(preferences.reportFormat);
  for (const field of $('reportFormats').querySelectorAll('[data-format]')) {
    const value = options[field.dataset.format];
    if (field.type === 'checkbox') field.checked = value;
    else field.value = value;
  }
  const rows = reportChoiceRows();
  const types = reportTypes(rows);
  for (const [key, list] of Object.entries(reportRankOptions(rows, types))) {
    const field = $('reportOrders').querySelector(`[data-rank="${key}"]`);
    const selected = field.value;
    const priority = key === 'unitOrder' ? options[key].map(unitName) : options[key];
    const ordered = DispatchReport.ordered([...list.keys()], priority);
    field.innerHTML = typeOptions(new Map(ordered.map(item => [item, list.get(item)])));
    if (list.has(selected)) field.value = selected;
  }
  for (const target of $('reportFormats').querySelectorAll('[data-type-list]')) {
    const key = target.dataset.typeList;
    const list = options[key];
    const checkbox = (code, name, active) => `<label class="choice"><input type="checkbox" data-types="${key}" value="${code}" ${active ? 'checked' : ''}>${esc(name)}</label>`;
    target.innerHTML = checkbox('*', '全部車種', list === 'all') +
      [...types].map(([code, name]) => checkbox(code, name, list === 'all' || list.includes(code))).join('');
  }
  showReportMode('settingsReportMode', true);
  try {
    $('formatPreview').textContent = report(selectedDate, activeRows(), {preview: !recordRows(state, selectedDate)});
  } catch (error) {
    $('formatPreview').textContent = '報表預覽已停止。' + error.message;
  }
}

function refreshReportFormat() {
  clearCopyFallback();
  renderHistory();
  if ($('reportSettings').open) renderReportSettings();
}

const NOTICE_KEY = 'dispatch-update-notice';
const updateHistory = $('settings').querySelector('.changelog');
const currentRelease = updateHistory.querySelector('p');
const currentVersion = currentRelease.querySelector('strong').textContent;
let releaseNotice = {};

function readReleaseNotice() {
  try {
    return {...releaseNotice, ...JSON.parse(localStorage.getItem(NOTICE_KEY))};
  } catch {
    return releaseNotice;
  }
}

function writeReleaseNotice(value) {
  releaseNotice = value;
  try {
    localStorage.setItem(NOTICE_KEY, JSON.stringify(value));
  } catch {
    // A browser that denies local preference writes can still show this notice.
  }
  updateNotificationState();
}

function updateNotificationState() {
  const notice = readReleaseNotice();
  const read = Boolean(notice[currentVersion]?.read);
  $('updateUnread').hidden = read;
  if (read) $('updateAnnouncement').hidden = true;
}

function bindReleaseNotifications() {
  const announce = () => {
    const notice = readReleaseNotice();
    if (notice[currentVersion]) return;
    $('announcementTitle').textContent = currentRelease.textContent;
    const notes = currentRelease.nextElementSibling;
    if (notes?.matches('ul.update-notes')) {
      $('announcementNotes').replaceChildren(...[...notes.children].map(item => item.cloneNode(true)));
    }
    $('announcementNotes').hidden = !$('announcementNotes').children.length;
    $('updateAnnouncement').hidden = false;
    writeReleaseNotice({...notice, [currentVersion]: {read: false}});
  };
  const markRead = () => writeReleaseNotice({...readReleaseNotice(), [currentVersion]: {read: true}});
  $('dismissAnnouncement').onclick = markRead;
  $('openUpdateCenter').onclick = () => {
    showPage('settings');
    $('updateSettings').open = true;
    updateHistory.open = true;
    markRead();
    updateHistory.querySelector('summary').focus();
  };
  updateHistory.ontoggle = () => {
    if (updateHistory.open) markRead();
  };
  window.addEventListener('storage', event => {
    if (event.key === NOTICE_KEY) updateNotificationState();
  });
  updateNotificationState();
  if (navigator.locks) navigator.locks.request(NOTICE_KEY, announce).catch(announce);
  else announce();
}

function bindReportSettings() {
  const preset = $('reportPresets');
  const presets = () => Array.isArray(preferences.reportPresets) ? preferences.reportPresets : [];
  function syncPresets(selected = preset.value) {
    preset.innerHTML = '<option value="">選擇常用格式</option>' +
      presets().map(item => `<option>${esc(item.name)}</option>`).join('');
    preset.value = presets().some(item => item.name === selected) ? selected : '';
    $('loadPreset').disabled = $('deletePreset').disabled = !preset.value;
  }
  function setOptions(options, ...fields) {
    preferences.reportFormat = options;
    savePreferences('reportFormat', ...fields);
    refreshReportFormat();
  }
  $('reportSettings').ontoggle = () => {
    if (!$('reportSettings').open) return;
    syncPresets();
    renderReportSettings();
  };
  $('reportFormats').onchange = event => {
    const field = event.target;
    const options = DispatchReport.format(preferences.reportFormat);
    const key = field.dataset.format ?? field.dataset.types;
    if (!key) return;
    if (field.dataset.format) {
      options[key] = field.type === 'checkbox' ? field.checked : field.value;
    } else {
      const codes = [...reportTypes(reportChoiceRows()).keys()];
      const previous = options[key] === 'all' ? codes : options[key];
      const code = field.value;
      options[key] = code === '*' ? (field.checked ? 'all' : codes)
        : field.checked ? [...previous, code] : previous.filter(item => item !== code);
    }
    const value = field.value;
    setOptions(options);
    if (field.dataset.types) $('reportFormats').querySelector(`[data-types="${key}"][value="${value}"]`)?.focus();
  };
  $('reportOrders').onclick = event => {
    const button = event.target.closest('[data-move]');
    if (!button) return;
    const key = button.dataset.move;
    const field = $('reportOrders').querySelector(`[data-rank="${key}"]`);
    const arrangement = moveItem([...field.options].map(option => option.value), field.value, Number(button.dataset.step));
    if (arrangement) setOptions({...DispatchReport.format(preferences.reportFormat), [key]: arrangement});
  };
  $('presetForm').onsubmit = event => {
    event.preventDefault();
    const name = $('presetName').value.trim();
    if (!name) return;
    const items = presets();
    if (items.some(item => item.name === name) && !confirm(`覆寫常用格式「${name}」？`)) return;
    preferences.reportPresets = [...items.filter(item => item.name !== name), {
      name, options: DispatchReport.format(preferences.reportFormat), mode: preferences.reportDetails
    }];
    savePreferences('reportPresets');
    syncPresets(name);
    $('presetName').value = '';
  };
  preset.onchange = () => syncPresets();
  $('loadPreset').onclick = () => {
    const item = presets().find(item => item.name === preset.value);
    if (!item) return;
    preferences.reportDetails = $('reportDetails').value = item.mode;
    setOptions(DispatchReport.format(item.options), 'reportDetails');
  };
  $('deletePreset').onclick = () => {
    preferences.reportPresets = presets().filter(item => item.name !== preset.value);
    savePreferences('reportPresets');
    syncPresets();
  };
  $('resetFormat').onclick = () => {
    preferences.reportDetails = $('reportDetails').value = settingsDefaults.reportDetails;
    setOptions(DispatchReport.format(), 'reportDetails');
  };
}

function bindInterface() {
  $('navigation').onclick = event => {
    const button = event.target.closest('[data-view]');
    if (button) showPage(button.dataset.view);
  };
  $('overview').onclick = event => {
    const unit = event.target.closest('[data-unit]');
    if (unit) {
      dispatchFilter = {...emptyFilters, unit: unit.dataset.unit};
      saveDispatchFilters();
      collapsedUnits.delete(unit.dataset.unit);
      saveCollapsedUnits();
      showPage('dispatch');
      return;
    }
    const quick = event.target.closest('[data-quick]')?.dataset.quick;
    if (quick === 'export') openCopyMenu();
    if (quick === 'new') {
      resetFilters({remember: true});
      showPage('dispatch');
      edit(null);
    }
    if (quick === 'import') openDailyImporter();
  };
  $('historyList').onclick = event => {
    const button = event.target.closest('button');
    if (button?.dataset.date) chooseDate(button.dataset.date);
    if (button?.dataset.deleteDate) requestDateDeletion([button.dataset.deleteDate]);
    if (button?.dataset.previewDate) {
      const date = button.dataset.previewDate;
      previewDate = previewDate === date ? '' : date;
      renderHistory();
      $('historyList').querySelector(`[data-preview-date="${date}"]`).focus();
    }
  };
  $('historyList').onchange = event => {
    const input = event.target;
    const date = input.dataset.selectDate;
    if (!date) return;
    if (input.checked) checkedDates.add(date);
    else checkedDates.delete(date);
    renderDateSelection();
  };
  $('deleteSelectedDates').onclick = () => requestDateDeletion([...checkedDates]);
  $('reviewDeleteDates').onclick = () => {
    $('deleteDatesStep').textContent = '第 2 次確認。刪除後只能透過備份還原。';
    $('reviewDeleteDates').hidden = true;
    $('confirmDeleteDates').hidden = false;
    $('cancelDeleteDates').focus();
  };
  $('confirmDeleteDates').onclick = confirmDateDeletion;
  $('deleteDatesDialog').onclose = () => {
    if (!$('deleteDatesDialog').open) deleteRequest = null;
  };
  $('reviewDialog').onchange = event => {
    if (event.target.matches('[data-person-field]')) return;
    const id = event.target.id;
    if (id === 'batchOperation' && ['status', 'task'].includes(event.target.value)) {
      reviewRequest.selectedVehicles.clear();
      $('reviewUnit').value = 'vehicles';
      renderBatchChoices();
    }
    if (id === 'batchOperation' && event.target.value === 'assign' && $('crewMode').value === 'table') renderCrewTable();
    if (['reviewUnit', 'batchVehicleType', 'batchVehicleGroup'].includes(id)) renderBatchChoices();
    const vehicle = event.target.dataset.batchVehicle;
    if (vehicle) {
      const selected = reviewRequest.selectedVehicles;
      if (event.target.checked) selected.add(vehicle);
      else selected.delete(vehicle);
      $('batchSelectedCount').textContent = `已選 ${selected.size} 輛・符合 ${batchVehicleMatches().length} 輛`;
    }
    showBatchPreview();
  };
  $('batchStatus').replaceChildren(new Option('請選擇狀態', ''), ...STATUS.map(status => new Option(status)));
  $('batchVehicleSearch').oninput = renderBatchChoices;
  $('selectBatchVehicles').onclick = () => {
    for (const car of batchVehicleMatches()) reviewRequest.selectedVehicles.add(car.id);
    renderBatchChoices();
    showBatchPreview();
  };
  $('clearBatchVehicles').onclick = () => {
    reviewRequest.selectedVehicles.clear();
    renderBatchChoices();
    showBatchPreview();
  };
  $('confirmReview').onclick = confirmReview;
  $('undoReview').onclick = $('undoAuditBatch').onclick = undoReview;
  $('batchFixed').onclick = () => requestBatch('fixed');
  $('selectAllCrewFields').onclick = () => {
    for (const field of $('batchFields').querySelectorAll('input')) field.checked = crewFields('both').includes(field.value);
    showBatchPreview();
  };
  const discardCrew = event => {
    if (hasCrewDraft() && !confirm(`放棄 ${selectedDate} 尚未儲存的快速編組？`)) event.preventDefault();
  };
  $('reviewDialog').addEventListener('submit', event => event.preventDefault());
  $('cancelReview').onclick = event => {
    discardCrew(event);
    if (!event.defaultPrevented) $('reviewDialog').close();
  };
  $('reviewDialog').addEventListener('cancel', discardCrew);
  $('reviewDialog').onclose = () => {
    if (!$('reviewDialog').open) {
      reviewRequest = null;
      hidePersonSuggestions();
    }
  };
  $('copyDialog').onclose = () => { if (!$('copyDialog').open) clearCopyFallback(); };
  $('statusFilter').append(...STATUS.map(status => new Option(status)));
  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.dataset.copyAction) copyReportAction(button.dataset.copyAction);
    if (button.hasAttribute('data-export-report')) exportReport();
    const command = {
      batch: () => requestBatch(), copy: openCopyMenu, new: () => edit(null), filter: openQuickFilter,
      daily: () => openRosterPlan(true), crew: () => requestBatch('daily', {operation: 'assign'})
    }[button.dataset.command];
    if (command) command();
  });
  $('filterPanel').onchange = updateDispatchFilter;
  $('search').oninput = updateDispatchFilter;
  $('filters').onclick = event => {
    const button = event.target.closest('[data-filter]');
    if (!button) return;
    dispatchFilter.quick = button.dataset.filter;
    for (const item of $('filters').querySelectorAll('button')) item.setAttribute('aria-pressed', item === button);
    saveDispatchFilters();
    renderList();
  };
  $('clearFilters').onclick = () => resetFilters({renderNow: true, remember: true});
  $('showAllCars').onclick = () => {
    preferences.autoHide = false;
    savePreferences('autoHide');
    renderDisplay();
    resetFilters({renderNow: true, remember: true});
  };
  $('expandUnits').onclick = () => setAllGroups(true);
  $('collapseUnits').onclick = () => setAllGroups(false);
  $('statMode').onchange = $('statTask').onchange = () => {
    preferences.statMode = $('statMode').value;
    preferences.statTask = $('statTask').value;
    savePreferences('statMode', 'statTask');
    $('statTaskLabel').hidden = preferences.statMode !== 'task';
    renderStats();
  };
  bindViewport();
}

let keyboardVisible = false;

function renderDock() {
  const onDispatch = selectedView === 'dispatch';
  $('dispatchShortcuts').hidden = !onDispatch || !preferences.quickBar || keyboardVisible;
  $('inlineShortcuts').hidden = !onDispatch || Boolean(preferences.quickBar);
  document.documentElement.style.setProperty('--dock-height', $('bottomDock').offsetHeight + 'px');
}

function bindViewport() {
  const viewport = window.visualViewport;
  let lastHeight = window.innerHeight;
  let width = window.innerWidth;
  const resize = () => {
    if (width !== innerWidth) lastHeight = innerHeight;
    width = innerWidth;
    const focus = document.activeElement;
    const input = focus?.matches('textarea, input:not([type="checkbox"]):not([type="file"])');
    if (!input) lastHeight = innerHeight;
    const height = viewport?.height ?? innerHeight;
    keyboardVisible = Boolean(input && Math.max(lastHeight, innerHeight) - height > 100);
    const root = document.documentElement;
    root.style.setProperty('--editor-height', height + 'px');
    root.style.setProperty('--dialog-offset', Math.max(0, innerHeight - height - (viewport?.offsetTop ?? 0)) + 'px');
    if (keyboardVisible) keepCrewFieldVisible(focus);
    renderDock();
  };
  viewport?.addEventListener('resize', resize);
  viewport?.addEventListener('scroll', resize);
  window.addEventListener('resize', resize);
  document.addEventListener('focusin', resize);
  document.addEventListener('focusout', () => requestAnimationFrame(resize));
  if (typeof ResizeObserver === 'function') new ResizeObserver(renderDock).observe($('bottomDock'));
  resize();
}

function openQuickFilter() {
  $('filterPanel').open = true;
  $('filterPanel').querySelector('summary').focus();
  $('filterPanel').scrollIntoView({block: 'start'});
}

function setAllGroups(open) {
  for (const unit of groups(activeRows())) {
    if (open) collapsedUnits.delete(unit);
    else collapsedUnits.add(unit);
  }
  saveCollapsedUnits();
  renderList();
}

async function changeCheck(id, checked) {
  if (guardDay() || !canWrite()) {
    renderList();
    return;
  }
  await changeRecord(selectedDate, rows => {
    const car = rows.find(item => item.id === id);
    if (!car || car.checked === checked) return null;
    car.checked = checked;
    return rows;
  }, {preserveStoredFields: true, trackTasks: false});
  renderPreservingScroll();
}
function editorRows() {
  return editingFixed ? state.base : activeRows();
}

let stagedFixed = null;
let editorToken;
let editorSource;
let editorInputDefaults;

function loadEditorFields(car) {
  const values = {
    eId: car.id, eUnit: unitName(car.unit), eStatus: car.status,
    eCaptain: car.captain, eDriver: car.driver, eTask: car.note
  };
  for (const [key, value] of Object.entries(values)) $(key).value = value;
  editorSource = car;
  editorInputDefaults = Object.fromEntries(Object.keys(values).map(key => [key, $(key).value]));
  setEditorTypes(car.vehicleType);
  renderEditorTasks(car.task ?? '');
}

function editorValue(id, field) {
  const value = $(id).value;
  return value === editorInputDefaults[id] ? editorSource[field] : value.trim();
}

function edit(id, target = 'daily') {
  if (!canWrite() || (target === 'daily' && guardDay())) return;
  editingFixed = target === 'fixed';
  editing = id;
  stagedFixed = null;
  editorToken = {};
  $('editorMessage').textContent = '';
  $('editorDiff').textContent = '';
  const unavailable = new Set(unitCatalogue().filter(entry => !entry.active).map(entry => entry.name));
  const units = new Set([...ORDER, ...groups(activeRows()), ...groups(state.base), ...unitCatalogue().map(entry => entry.name)]);
  $('unitOptions').replaceChildren(...[...units].filter(unit => unit && !unavailable.has(unit)).map(unit => new Option(unit, unit)));
  const car = editorRows().find(c => c.id === id) ||
    {id: '', unit: (!editingFixed && $('unit').value) || '保', status: '正常派車', captain: '', driver: '', note: ''};
  $('editTitle').textContent = (id ? '修改 ' + id : '新增車輛') + '｜' + (editingFixed ? '固定名單' : selectedDate);
  loadEditorFields(car);
  $('eFixed').checked = false;
  $('eFixed').disabled = !editingFixed && selectedDate !== dateNow();
  $('eFixedLabel').textContent = editingFixed ? '同步更新今日這輛車' : '同步更新固定名單（隔日仍保留）';
  $('eEditHint').textContent = editingFixed
    ? '先儲存到固定名單。同步今日時，此車的今日欄位會按固定名單更新。'
    : '異動後需重新確認。';
  $('deleteCar').hidden = !id;
  const canRestore = !editingFixed && Boolean(id) && state.base.some(c => c.id === id);
  $('restoreCar').hidden = !canRestore || !recordRows(state, selectedDate);
  $('restoreCrew').hidden = $('editorCrewFields').hidden = editingFixed || !id;
  $('editorCrew').value = 'both';
  $('editor').showModal();
  $('editor').querySelector('.dialog-body').scrollTop = 0;
}

function sameCarDetails(old, car, includeChecks = false) {
  return old && !RosterChanges.hasChanges(RosterChanges.difference([old],
    [includeChecks ? car : {...car, checked: old.checked}], unitName));
}

const merge = RosterChanges.merge;
$('eTaskChoice').onchange = () => {
  $('eTaskCustom').hidden = $('eTaskChoice').value !== 'custom';
};
$('eStatus').replaceChildren(...STATUS.map(status => new Option(status)));
$('list').onchange = event => {
  if (event.target.dataset.check) changeCheck(event.target.dataset.check, event.target.checked);
};
$('list').onclick = event => {
  const summary = event.target.closest('summary');
  if (summary) {
    event.preventDefault();
    const group = summary.parentElement;
    group.open = !group.open;
    if (group.open) collapsedUnits.delete(group.dataset.group);
    else collapsedUnits.add(group.dataset.group);
    saveCollapsedUnits();
    const displayed = [...$('list').querySelectorAll('details')];
    $('expandUnits').disabled = displayed.every(item => item.open);
    $('collapseUnits').disabled = displayed.every(item => !item.open);
    return;
  }
  const button = event.target.closest('[data-edit]');
  if (button) edit(button.dataset.edit);
};
$('closeEditor').onclick = () => $('editor').close();
$('editor').onclick = event => {
  const field = event.target.closest('[data-clear-editor]')?.dataset.clearEditor;
  if (field === 'eTaskChoice') renderEditorTasks('');
  else if (field) $(field).value = '';
};
$('clearCrew').onclick = () => { $('eCaptain').value = $('eDriver').value = ''; };
$('restoreCrew').onclick = () => {
  const fixedCar = dayRows(state.base, selectedDate).find(car => car.id === idNorm($('eId').value));
  const old = editorRows().find(car => car.id === editing);
  if (!old) return;
  const draft = {...old, captain: editorValue('eCaptain', 'captain'), driver: editorValue('eDriver', 'driver')};
  const {car, omitted} = restoreCrewFields(draft, fixedCar, $('editorCrew').value,
    new Set(taskEntries().map(({name}) => name)));
  $('eCaptain').value = car.captain;
  $('eDriver').value = car.driver;
  $('editorDiff').innerHTML = rosterDiffMarkup(RosterChanges.difference([old], [car], unitName),
    `固定人員 → ${selectedDate}`);
  if (omitted.length) toast(`固定名單缺少可套用的${omitted.join('、')}，已保留原值。`);
};
$('editForm').onsubmit = async event => {
  event.preventDefault();
  if (!canWrite() || (!editingFixed && guardDay())) return;
  const id = idNorm($('eId').value);
  const date = selectedDate;
  const rows = editorRows();
  const fixedEdit = $('eFixed').checked;
  if (!valid(id) || excluded(id)) {
    toast('車號格式錯誤，或為已排除的軍9');
    return;
  }
  if (rows.some(c => c.id === id && id !== editing) ||
      (!editingFixed && fixedEdit && state.base.some(c => c.id === id && id !== editing))) {
    toast('車號已存在');
    return;
  }
  const old = rows.find(c => c.id === editing);
  const token = editorToken;
  const choice = $('eTaskChoice').value;
  let task = choice.startsWith(TASK_OPTION_PREFIX) ? choice.slice(TASK_OPTION_PREFIX.length) : '';
  if (choice === 'custom') {
    const name = TaskCatalogue.normalize($('eTaskCustom').value);
    const entry = taskEntries().find(item => TaskCatalogue.key(item.name) === TaskCatalogue.key(name));
    if (!TaskCatalogue.canName(name)) return toast('請填自訂任務');
    if (TaskCatalogue.reserved(name, TASK_STATUS)) return toast('任務名稱與派遣狀態或保留選項相同');
    if (entry && !entry.active) return toast('此任務已停用，請先在設定重新啟用');
    task = entry?.name ?? name;
  }
  const unit = unitName($('eUnit').value.trim());
  const car = {
    ...(stagedFixed ?? old),
    id, unit: old && unitName(old.unit) === unit ? old.unit : unit, status: $('eStatus').value,
    captain: editorValue('eCaptain', 'captain'), driver: editorValue('eDriver', 'driver'),
    task,
    note: editorValue('eTask', 'note'), checked: false
  };
  if (!car.unit) return toast('請填排組');
  const tasks = new Set([...taskEntries().map(({name}) => name), task].filter(Boolean));
  for (const [field, label] of [['captain', '車長'], ['driver', '駕駛']]) {
    if (car[field] !== (stagedFixed ?? old)?.[field] && CrewAudit.diagnosis(car[field], STATUS, tasks)) {
      return toast(`${label}欄位含日期、附註或殘缺括弧。請核對姓名，並將附註填入備註。`);
    }
  }
  const typeCode = $('eType').value;
  if (typeCode) {
    car.vehicleType = old?.vehicleType?.code === typeCode
      ? old.vehicleType : {code: typeCode, name: $('eType').selectedOptions[0].textContent};
  } else delete car.vehicleType;
  const editingId = editing;
  const replaceCar = (cars, replacement) => editingId && editingId !== replacement.id
    ? cars.map(item => item.id === editingId ? replacement : item) : merge(cars, [replacement]);
  if (editingFixed) {
    const updated = {...old, ...car};
    if (old?.captain !== car.captain) delete updated.rule;
    if (!car.vehicleType) delete updated.vehicleType;
    if (!await changeFixedRoster(base => $('editor').open && editorToken === token ? replaceCar(base, updated) : null,
      {sync: fixedEdit})) return;
    finishFixedEdit();
    return;
  }
  const oldBase = state.base.find(item => item.id === editingId);
  const baseCar = fixedEdit ? {...car, unit: oldBase && unitName(oldBase.unit) === unit ? oldBase.unit : unit} : null;
  if (baseCar?.rule && old?.captain !== car.captain) delete baseCar.rule;
  if (sameCarDetails(old, car, Boolean(stagedFixed)) && (!baseCar || sameCarDetails(oldBase, baseCar))) {
    $('editor').close();
    return;
  }
  const edits = old && !stagedFixed ? RosterChanges.patches([old], [{...car, id: old.id}]) : null;
  if (!await changeRecord(date, (daily, draft) => {
    if (!$('editor').open || editorToken !== token) return null;
    const updated = edits ? RosterChanges.applyPatches(daily, edits) : daily;
    if (!updated) return null;
    if (baseCar) draft.base = merge(draft.base.filter(c => c.id !== editingId), [baseCar]);
    if (!old) return [...daily, car];
    return updated.map(row => row.id === editingId ? (edits ? {...row, id} : car) : row);
  }, {todayOnly: fixedEdit, trackFixed: fixedEdit, preserveStoredFields: true, learnCrew: true})) return;
  $('editor').close();
  renderPreservingScroll();
  toast('已儲存異動');
};

$('restoreCar').onclick = () => {
  if (guardDay() || !canWrite()) return;
  const id = editing;
  const date = selectedDate;
  const baseCar = dayRows(state.base, date).find(c => c.id === id);
  const before = editorRows().find(c => c.id === id);
  if (!baseCar || !before) return;
  stagedFixed = baseCar;
  loadEditorFields(baseCar);
  const diff = RosterChanges.difference([before], [baseCar], unitName);
  $('editorDiff').innerHTML = rosterDiffMarkup(diff, `固定編組 → ${date}`);
  $('eFixed').checked = false;
  $('editorDiff').scrollIntoView({block: 'nearest'});
  toast('請核對固定編組的差異後儲存。');
};

$('deleteCar').onclick = async () => {
  if (!canWrite() || (!editingFixed && guardDay())) return;
  const permanent = $('eFixed').checked;
  const id = editing;
  if (editingFixed) {
    const today = dateNow();
    if (!confirm(permanent ? `從固定名單及 ${today} 的紀錄移除 ${id}？` : `從固定名單移除 ${id}？`)) return;
    if (await changeFixedRoster(base => base.filter(car => car.id !== id), {sync: permanent, today})) finishFixedEdit();
    return;
  }
  const date = selectedDate;
  if (!confirm(permanent ? `從固定名單及 ${date} 刪除？` : `只從 ${date} 刪除？`)) return;
  if (!await changeRecord(date, (daily, draft) => {
    if (permanent) draft.base = draft.base.filter(c => c.id !== id);
    return daily.filter(c => c.id !== id);
  }, {todayOnly: permanent, trackFixed: permanent, preserveStoredFields: permanent})) return;
  $('editor').close();
  render();
};
$('eId').oninput = () => setEditorTypes(editorRows().find(car => car.id === editing)?.vehicleType, true);

function rosterGroups(rows) {
  const byUnit = RosterChanges.group(rows, car => unitName(car.unit));
  return groups(rows).map(unit => [unit, byUnit.get(unit)]);
}

function rosterVehicleText(car) {
  const crew = car.captain || car.driver ? (car.captain ?? '') + '、' + (car.driver ?? '') : '';
  const status = car.status === undefined ? '（派遣狀態待核對）' :
    normal(car) && car.unit !== '空車' ? '' : `（${car.status}）`;
  const mark = car.checked === undefined ? '' : car.checked ? '☑' : '☐';
  return [
    mark, car.id, crew + status, car.task && '任務：' + car.task, car.note && '備註：' + car.note
  ].filter(Boolean).join(' ');
}

function rosterText(rows) {
  const sections = rosterGroups(rows).map(([unit, cars]) =>
    ['排組：' + unit, ...cars.map(car => rosterVehicleText(car))].join('\n'));
  const rules = rows.filter(car => car.rule).map(car =>
    `註：${car.id} 星期一車長派${car.rule.mon}、二～五派${car.rule.week}`);
  if (rules.length) sections.push(rules.join('\n'));
  return sections.join('\n\n');
}

let importTarget = 'daily';
const importDrafts = {daily: '', fixed: ''};
let importStatusChoices = new Map();
let importModeChosen = false;
let importingFragment = false;
let restoringFixedFile = false;

function setImportModes(parsed = pendingImport) {
  const field = $('importMode');
  const mergingOnly = vehicleImportSelected() || (parsed && (parsed.fragment || parsed.rows.some(car => car.unit === UNCONFIRMED_UNIT)));
  const previous = field.value;
  const replace = importTarget === 'fixed' ? 'replace' : 'today';
  const options = importTarget === 'fixed'
    ? ['合併固定名單', '完整更換固定名單']
    : ['合併至所選日期', '完整更換所選日期名單'];
  field.replaceChildren(new Option(options[0], 'merge'), new Option(options[1], replace));
  field.options[1].disabled = Boolean(mergingOnly);
  const defaultMode = parsed?.snapshot || parsed?.declared || parsed?.complete;
  field.value = mergingOnly ? 'merge' : importModeChosen ? previous :
    importTarget === 'daily' && defaultMode ? replace : 'merge';
  if (!field.value) field.value = 'merge';
}

function selectImportTarget(target) {
  if (target === importTarget) return;
  importDrafts[importTarget] = $('source').value;
  importTarget = target;
  const slot = $(target === 'fixed' ? 'fixedImportSlot' : 'dailyImportSlot');
  slot.append($('importPanel'));
  $('importPanel').querySelector('summary').textContent = target === 'fixed' ? '匯入固定名單' : '匯入名單';
  $('importSyncChoice').hidden = target !== 'fixed';
  $('importSyncToday').checked = false;
  $('source').value = importDrafts[target];
  importDrafts[target] = '';
  restoringFixedFile = false;
  importModeChosen = false;
  updateImportKind();
}

function clearImportPreview() {
  $('preview').hidden = true;
  $('apply').disabled = true;
  pendingImport = null;
  importStatusChoices = new Map();
}

function vehicleImportSelected() {
  return importTarget === 'daily' && $('importKind').value === 'vehicles';
}

function updateImportKind() {
  const pure = vehicleImportSelected();
  $('importKindField').hidden = importTarget !== 'daily';
  $('parseFragment').hidden = pure;
  $('source').placeholder = pure ? '排組：測試組\n軍1-00000' : '保 - 中戰1\n軍3-00000 範例車長、範例駕駛';
  clearImportPreview();
  setImportModes();
}

function importTargetRows(vehicleOnly = pendingImport?.vehicleOnly) {
  if (importTarget === 'fixed') return state.base;
  return vehicleOnly ? recordRows(state, selectedDate) ?? [] : activeRows();
}

function vehicleImportHeading(line) {
  const summary = DispatchReport.groupHeading(line)?.name;
  const recorded = rosterUnitHeading(line, false, null) ??
    (activeRows().some(car => unitName(car.unit) === line) || /^\p{Script=Han}$/u.test(line) ? line : null);
  const unit = summary ?? recorded;
  return unit && unit !== UNCONFIRMED_UNIT && !REPORT_TITLE.test(line) && !VEHICLE_ID.test(unit) ? unit : '';
}

function openDailyImporter() {
  showPage('dispatch');
  selectImportTarget('daily');
  $('importPanel').open = true;
  $('importPanel').scrollIntoView({block: 'start'});
}

function showImportPreview(choices = {}, initial = false) {
  if (initial) {
    importStatusChoices = new Map();
    $('onlyImportProblems').checked = true;
    $('importCheckPolicy').value = 'keep';
    $('importFieldPolicy').value = 'keep';
    $('importWarning').open = false;
    $('importVehicles').open = false;
  }
  let parsed = vehicleImportSelected()
    ? RosterInput.readVehicles($('source').value, {normalizeId: idNorm, excluded, heading: vehicleImportHeading, alias: unitName})
    : parse($('source').value, choices, importingFragment, importTargetRows(false));
  if (parsed.fixedSnapshot && importTarget !== 'fixed') {
    parsed = rejectedRoster('這是固定名單檔，請在設定的固定名單管理中還原。');
  } else if (restoringFixedFile && !parsed.fixedSnapshot && !parsed.blocked) {
    parsed = rejectedRoster('檔案缺少固定名單標記。文字名單可使用貼上辨識。');
  }
  pendingImport = parsed;
  if (restoringFixedFile && parsed.fixedSnapshot) {
    $('importMode').value = 'replace';
    importModeChosen = true;
  }
  setImportModes();
  $('importCategories').hidden = !parsed.ambiguous?.length;
  $('importCategories').innerHTML = (parsed.ambiguous ?? []).map(({index, name, count, options}) =>
    `<label>第 ${index + 1} 個分類・${esc(name)}${count === null ? '' : `（${count} 輛）`}
      <select data-category="${index}"><option value="">請確認分類</option>${typeOptions(new Map(options))}</select>
    </label>`).join('');
  for (const field of $('importCategories').querySelectorAll('select')) field.value = choices[field.dataset.category] ?? '';
  $('importCheckPolicy').parentElement.hidden = importTarget === 'fixed' || parsed.vehicleOnly || !parsed.rows.length;
  $('importFieldPolicy').parentElement.hidden = parsed.snapshot || parsed.vehicleOnly || !parsed.rows.length;
  $('importStatusReview').hidden = !parsed.needsStatuses || parsed.awaitingCategory;
  $('preview').hidden = false;
  updateImportAction();
}

function rowsWithMissingStatus() {
  return pendingImport?.rows.filter(car => car.status === undefined) ?? [];
}

function importChoices() {
  return {
    statuses: new Map(importStatusChoices),
    check: importTarget === 'fixed' ? 'fixed' : $('importCheckPolicy').value,
    fields: $('importFieldPolicy').value,
    mode: $('importMode').value
  };
}

function chosenStatus(car, previous, choices) {
  const choice = choices.get(car.id);
  if (car.status !== undefined) return car.status;
  if (!choice || choice === 'keep') return previous?.status;
  return STATUS.includes(choice) ? choice : undefined;
}

function fillPlainRows(rows, existing, {check, fields: policy}, date = null) {
  const before = RosterChanges.index(existing);
  return rows.map(fields => {
    const previous = before.get(fields.id);
    const unit = unitName(fields.unit);
    const car = {captain: '', driver: '', note: '', task: '', checked: false, ...previous, ...fields,
      unit: previous && (unitName(previous.unit) === unit || unit === UNCONFIRMED_UNIT) ? previous.unit : unit};
    if (policy === 'clear') {
      for (const field of ['captain', 'driver', 'task']) if (fields[field] === undefined) car[field] = '';
    }
    if (check === 'reset' || check === 'fixed') car.checked = false;
    if (date && fields.rule) car.captain = dayRows([car], date)[0].captain;
    return car;
  });
}

function planImport(parsed, choices, existing, date = null, base = state.base) {
  const previous = RosterChanges.index(existing);
  if (parsed.vehicleOnly) {
    const types = RosterChanges.index(base);
    const incoming = parsed.rows.map(car => {
      const old = previous.get(car.id);
      if (old) return unitName(old.unit) === car.unit ? old : {...old, unit: car.unit};
      const vehicleType = types.get(car.id)?.vehicleType;
      return RosterInput.emptyCrew(vehicleType ? {...car, vehicleType} : car, STATUS[0]);
    });
    const rows = merge(existing, incoming);
    return {rows, incoming, missing: [], issue: '', diff: RosterChanges.difference(existing, rows, unitName)};
  }
  const resolved = parsed.rows.map(car => ({...car, status: chosenStatus(car, previous.get(car.id), choices.statuses)}));
  const missing = resolved.filter(car => !car.status);
  const issue = missing.length ? `還有 ${missing.length} 輛需要核對派遣狀態。`
    : parsed.declared ? DispatchReport.totalsIssue(resolved, parsed.declared, parsed.pending) : '';
  const incoming = parsed.snapshot
    ? resolved.map(car => ({...car, checked: choices.check === 'keep' ? car.checked : false}))
    : fillPlainRows(resolved, existing, choices, date);
  const onlyMerge = parsed.fragment || parsed.rows.some(car => car.unit === UNCONFIRMED_UNIT);
  const rows = choices.mode === 'merge' || onlyMerge ? merge(existing, incoming) : incoming;
  return {rows, incoming, missing, issue, diff: RosterChanges.difference(existing, rows, unitName)};
}

function renderImportStatuses(plan, existing) {
  if ($('importStatusReview').hidden) return;
  const previous = RosterChanges.index(existing);
  const needed = rowsWithMissingStatus();
  const byCategory = pendingImport.categories ?? new Map();
  const groupOf = car => unitName(car.unit);
  const scopes = new Map([['all', '全部未指定狀態']]);
  for (const unit of groups(needed)) scopes.set('unit:' + unit, '排組・' + unit);
  for (const car of needed) {
    const name = byCategory.get(car.id);
    if (name) scopes.set('category:' + name, '分類・' + name);
  }
  const scope = $('importBatchScope');
  const activeScope = scope.value;
  scope.innerHTML = typeOptions(scopes);
  if (scopes.has(activeScope)) scope.value = activeScope;
  const missing = new Set(plan.missing.map(car => car.id));
  const showAll = !$('onlyImportProblems').checked || Boolean(plan.issue && !missing.size);
  const scopeMatch = car => scope.value === 'all' || scope.value === 'unit:' + groupOf(car) ||
    scope.value === 'category:' + byCategory.get(car.id);
  const visible = needed.filter(car => (showAll && scopeMatch(car)) || missing.has(car.id));
  $('importStatuses').innerHTML = visible.map(car => {
    const original = previous.get(car.id);
    const options = new Map([...(original ? [['keep', '沿用本機・' + original.status]] : []), ...STATUS.map(status => [status, status])]);
    return `<label>${esc(car.id)}${car.task ? '・' + esc(car.task) : ''}<select data-vehicle="${esc(car.id)}">
      <option value="">請指定派遣狀態</option>${typeOptions(options)}
    </select></label>`;
  }).join('');
  for (const field of $('importStatuses').querySelectorAll('select')) {
    field.value = importStatusChoices.get(field.dataset.vehicle) ?? (previous.has(field.dataset.vehicle) ? 'keep' : '');
  }
  $('keepImportStatuses').disabled = !needed.some(car => previous.has(car.id));
  $('normalNewImportStatuses').hidden = false;
  $('applyImportBatch').disabled = !needed.some(scopeMatch);
  $('importStatusWarning').hidden = false;
  $('importStatusWarning').textContent = plan.issue ||
    `已處理 ${needed.length} 輛未標示狀態的車輛。現有車輛預設沿用本機狀態。`;
}

function rosterDiffMarkup(diff, source = '', {omitPeople = false} = {}) {
  const valueText = value => {
    if (value === true) return '已勾選';
    if (value === false) return '未勾選';
    if (value?.mon !== undefined) return `週一 ${value.mon}、週二至週五 ${value.week}`;
    if (value?.code !== undefined) return `軍${value.code} ${value.name}`;
    return typeof value === 'object' ? JSON.stringify(value) : value === '' || value === undefined ? '空白' : String(value);
  };
  const section = (title, lines, open = false) => lines.length
    ? `<details ${open ? 'open' : ''}><summary>${title} ${lines.length} 輛</summary><ul>${lines.map(text => '<li>' + esc(text) + '</li>').join('')}</ul></details>`
    : '';
  const changes = (group) => diff.changed.filter(({updates}) => updates[group]).map(({id, updates}) =>
    id + '・' + updates[group].map(({label, before, after}) =>
      `${label} ${valueText(before)} → ${valueText(after)}`).join('、'));
  const ids = rows => rows.map(car => car.id);
  return `<div class="roster-diff">
    ${source ? `<p class="notice">資料來源・${esc(source)}</p>` : ''}
    <p><strong>原有 ${diff.original} 輛 → 更新後 ${diff.final} 輛</strong></p>
    <p class="notice">新增 ${diff.added.length}・移除 ${diff.removed.length}・修改 ${diff.changed.length}・未變更 ${diff.unchanged.length}</p>
    ${section('新增車輛', ids(diff.added))}
    ${section('移除車輛', ids(diff.removed), true)}
    ${omitPeople ? '' : section('人員異動', changes('people'))}
    ${section('排組異動', changes('units'))}
    ${section('任務異動', changes('tasks'))}
    ${section('派遣狀態異動', changes('statuses'))}
    ${section('其他欄位異動', changes('other'))}
  </div>`;
}

function renderImportResult(parsed, plan) {
  const unresolvedUnits = parsed.rows.filter(car => car.unit === UNCONFIRMED_UNIT).map(car => car.id);
  const reservedTasks = [...new Set(parsed.rows.map(car => car.task)
    .filter(task => task && TaskCatalogue.reserved(task, TASK_STATUS)))];
  const missingPeople = parsed.vehicleOnly ? [] : plan.incoming.filter(car => normal(car) && (!car.captain || !car.driver));
  const duplicates = new Set(), issueIds = new Set([...unresolvedUnits, ...plan.missing.map(car => car.id)]);
  for (const issue of parsed.issues) {
    const match = issue.match(VEHICLE_ID);
    if (match) {
      const id = idNorm(match[0]);
      issueIds.add(id);
      if (/重複(?:車號|出現)/u.test(issue)) duplicates.add(id);
    }
  }
  for (const car of missingPeople) issueIds.add(car.id);
  const review = parsed.awaitingCategory ? '請選擇分類用途後再套用。' : '';
  const warnings = [
    parsed.blocked ? '無法套用，請修正名單後重新辨識。' : '',
    review,
    unresolvedUnits.length ? `${unresolvedUnits.length} 輛排組待確認，請核對明細。` : '',
    reservedTasks.length ? `任務「${reservedTasks.join('、')}」與保留選項同名，常用選項維持停用。` : '',
    ...parsed.issues,
    ...missingPeople.map(car => `${car.id} 缺少${[!car.captain && '車長', !car.driver && '駕駛'].filter(Boolean).join('及')}。`)
  ].filter(Boolean);
  $('importWarning').hidden = !warnings.length;
  $('importWarningSummary').textContent = `辨識提示（${warnings.length}）`;
  $('importWarningList').innerHTML = warnings.map(issue => '<li>' + esc(issue) + '</li>').join('');
  $('parseResult').innerHTML = `<p><strong>辨識 ${parsed.rows.length} 輛｜排除軍9 ${parsed.ignored.length} 輛</strong></p>
    <div class="chips">${rosterGroups(parsed.rows).map(([unit, cars]) => `<span class="badge">${esc(unit)}：${cars.length} 輛</span>`).join('')}</div>
    <p class="notice">新增 ${plan.diff.added.length} 輛・異動 ${plan.diff.changed.length} 輛・待確認 ${issueIds.size} 輛・重複車號 ${duplicates.size} 輛・缺必要人員 ${missingPeople.length} 輛</p>`;
  $('importVehicles').hidden = !parsed.rows.length;
  $('importVehicleList').innerHTML = plan.incoming.map(car => `<div class="catalog-entry" data-review-id="${esc(car.id)}" tabindex="-1">
    <strong>${esc(car.id)}</strong>・${esc(unitName(car.unit))}・${esc(car.status || '派遣狀態待核對')}
    <small>${esc([car.captain, car.driver].filter(Boolean).join('、'))}${car.task ? '・任務 ' + esc(car.task) : ''}</small>
  </div>`).join('');
  const jump = $('importIssueVehicle');
  const selected = jump.value;
  jump.replaceChildren(...[...issueIds].map(id => new Option(id, id)));
  if (issueIds.has(selected)) jump.value = selected;
  $('importIssueJump').hidden = !issueIds.size;
  $('importDiff').innerHTML = (parsed.rows.length || parsed.fixedSnapshot) && !parsed.blocked && !parsed.awaitingCategory
    ? rosterDiffMarkup(plan.diff, importTarget === 'fixed' ? '固定名單' : selectedDate) : '';
}

let importPreviewRevision;

function updateImportAction() {
  if (!pendingImport) return;
  const parsed = pendingImport;
  const base = importTargetRows();
  const plan = planImport(parsed, importChoices(), base, importTarget === 'fixed' ? null : selectedDate);
  const note = $('importScopeNotice');
  const message = parsed.vehicleOnly ? '純車輛名單會合併至所選日期。既有車輛只調整排組，新車輛以空白人員與未勾選建立。'
    : parsed.fragment
    ? '已辨識為報表片段，只能合併。原報表總計可作參考，未貼上的車輛會保留。'
    : parsed.rows.some(car => car.unit === UNCONFIRMED_UNIT) ? '仍有排組待確認，這次只能合併。' : '';
  const sync = importTarget === 'fixed' && $('importSyncToday').checked
    ? `同步今日（${dateNow()}）時，只更新本次新增、異動或移除的固定車輛。` : '';
  const unchanged = parsed.rows.length && !parsed.blocked && !parsed.awaitingCategory && !plan.issue &&
    !RosterChanges.hasChanges(plan.diff) ? '與現有資料相同，無需儲存。' : '';
  note.textContent = [message, sync, unchanged].filter(Boolean).join(' ');
  note.hidden = !note.textContent;
  renderImportStatuses(plan, base);
  renderImportResult(parsed, plan);
  importPreviewRevision = storedText;
  const canClear = importTarget === 'fixed' && $('importMode').value === 'replace' && parsed.fixedSnapshot;
  $('apply').disabled = !canWrite() || (!parsed.rows.length && !canClear) ||
    parsed.blocked || parsed.awaitingCategory || Boolean(plan.issue) || !RosterChanges.hasChanges(plan.diff);
}

function setBatchStatus(status, scope = 'all') {
  const target = RosterChanges.index(importTargetRows());
  for (const car of rowsWithMissingStatus()) {
    const category = pendingImport.categories?.get(car.id);
    const match = scope === 'all' || scope === 'unit:' + unitName(car.unit) || scope === 'category:' + category;
    if (match && (status !== 'keep' || target.has(car.id))) importStatusChoices.set(car.id, status);
  }
  updateImportAction();
}

function bindImport() {
  updateImportKind();
  $('importKind').onchange = updateImportKind;
  $('sample').onclick = () => {
    $('source').value = vehicleImportSelected() ? rosterGroups(state.base).map(([unit, rows]) =>
      ['排組：' + unit, ...rows.map(car => car.id)].join('\n')).join('\n\n') : rosterText(state.base);
    restoringFixedFile = false;
    clearImportPreview();
  };
  $('source').oninput = () => {
    restoringFixedFile = false;
    clearImportPreview();
  };
  const begin = force => {
    importingFragment = force;
    showImportPreview({}, true);
  };
  $('parse').onclick = () => begin(false);
  $('parseFragment').onclick = () => begin(true);
  $('importCheckPolicy').onchange = $('importFieldPolicy').onchange = $('importSyncToday').onchange = updateImportAction;
  $('onlyImportProblems').onchange = $('importBatchScope').onchange = updateImportAction;
  $('importMode').onchange = () => {
    importModeChosen = true;
    updateImportAction();
  };
  $('importStatuses').onchange = event => {
    const {vehicle} = event.target.dataset;
    if (!vehicle) return;
    importStatusChoices.set(vehicle, event.target.value);
    updateImportAction();
    const next = [...$('importStatuses').querySelectorAll('select')];
    (next.find(field => field.dataset.vehicle === vehicle) ?? next[0])?.focus();
  };
  $('keepImportStatuses').onclick = () => setBatchStatus('keep');
  $('normalNewImportStatuses').onclick = () => setBatchStatus('正常派車');
  $('importBatchStatus').replaceChildren(...STATUS.map(status => new Option(status, status)));
  $('applyImportBatch').onclick = () => setBatchStatus($('importBatchStatus').value, $('importBatchScope').value);
  $('importCategories').onchange = event => {
    const choices = Object.fromEntries([...$('importCategories').querySelectorAll('select')]
      .map(field => [field.dataset.category, field.value]));
    showImportPreview(choices);
    $('importCategories').querySelector(`[data-category="${event.target.dataset.category}"]`)?.focus();
  };
  $('jumpImportIssue').onclick = () => {
    const id = $('importIssueVehicle').value;
    const row = [...$('importVehicleList').children].find(item => item.dataset.reviewId === id);
    if (row) {
      $('importVehicles').open = true;
      row.focus();
    } else {
      $('importWarning').open = true;
      const source = $('source');
      const match = [...source.value.matchAll(new RegExp(VEHICLE_ID.source, 'gu'))].find(item => idNorm(item[0]) === id);
      if (match) {
        source.focus();
        source.setSelectionRange(match.index, match.index + match[0].length);
      } else $('importWarningSummary').focus();
    }
  };
  $('apply').onclick = applyImport;
}

function removalMessage(rows) {
  return rows.length ? `\n將移除 ${rows.length} 輛：${rows.map(car => car.id).join('、')}` : '';
}

async function applyImport() {
  if (!canWrite() || !pendingImport || $('apply').disabled || (importTarget === 'daily' && guardDay())) return;
  const parsed = pendingImport;
  const target = importTarget;
  const choices = importChoices();
  const date = selectedDate;
  const sync = target === 'fixed' && $('importSyncToday').checked;
  const today = dateNow();
  const revision = importPreviewRevision;
  const signature = choices => JSON.stringify({...choices, statuses: [...choices.statuses]});
  const check = (existing, forDate = null, base = state.base) => {
    if (storedText !== revision || pendingImport !== parsed || importTarget !== target ||
        signature(importChoices()) !== signature(choices) || (target === 'fixed' && $('importSyncToday').checked !== sync)) {
      updateImportAction();
      toast('資料已異動，請核對新預覽再套用。');
      return null;
    }
    const plan = planImport(parsed, choices, existing, forDate, base);
    if (plan.issue || !validRows(plan.rows)) {
      toast(plan.issue || '辨識資料有誤，請重新核對。');
      return null;
    }
    return RosterChanges.hasChanges(plan.diff) ? plan.rows : null;
  };
  const plan = planImport(parsed, choices, importTargetRows(), target === 'fixed' ? null : date);
  const label = target === 'fixed' ? '固定名單' : date + ' 的日期名單';
  const action = choices.mode === 'merge' ? '合併至' : '完整更換';
  const scope = sync ? `\n將同步 ${today} 的固定名單異動。` : '';
  const missing = parsed.snapshot || parsed.vehicleOnly ? '' : choices.fields === 'clear'
    ? '\n這批車輛未填的人員與任務會清空。' : '\n這批車輛未填的人員與任務會沿用本機資料。';
  if (!confirm(`${action}${label}？${removalMessage(plan.diff.removed)}${scope}${missing}`)) return;
  const saved = target === 'fixed' ? await changeFixedRoster(check, {sync, today})
    : await changeRecord(date, (existing, draft) => check(parsed.vehicleOnly ? recordRows(draft, date) ?? [] : existing, date, draft.base),
      {preserveStoredFields: true, learnCrew: !parsed.vehicleOnly});
  if (!saved) return;
  clearCopyFallback();
  if (target === 'fixed') clearCopyFallback($('fixedCopyFallback'));
  clearImportPreview();
  $('source').value = '';
  importDrafts[target] = '';
  $('importPanel').open = false;
  restoringFixedFile = false;
  importModeChosen = false;
  setImportModes();
  render();
  toast('已套用名單');
}

async function changeFixedRoster(update, {sync = false, today = dateNow()} = {}) {
  return commitChange(draft => {
    if (sync && today !== dateNow()) {
      toast('日期已跨日，請重新核對同步日期。');
      return null;
    }
    const current = draft.base;
    const next = update(current);
    if (next === null) return null;
    if (JSON.stringify(next) === JSON.stringify(current)) {
      toast('固定名單沒有異動。');
      return null;
    }
    const diff = RosterChanges.difference(current, next, unitName);
    draft.base = next;
    if (sync && RosterChanges.hasChanges(diff)) {
      const daily = recordRows(draft, today) ?? dayRows(current, today);
      putRecord(draft, today, RosterChanges.sync(daily, dayRows(next, today), diff));
    }
    return draft;
  }, {preserveStoredFields: true, trackTasks: true, trackFixed: true, crewSources: sync ? ['fixed', today] : ['fixed']});
}

function finishFixedEdit() {
  $('editor').close();
  clearCopyFallback($('fixedCopyFallback'));
  render();
  toast('已儲存固定名單');
}

function renderFixedSettings() {
  $('fixedCount').textContent = `固定名單 ${state.base.length} 輛`;
  const catalog = vehicleCatalogue(dateNow());
  $('fixedList').innerHTML = rosterGroups(state.base).map(([unit, rows]) =>
    `<details class="unit-card"><summary>${esc(unit || '未填排組')}・${rows.length} 輛<span class="chips">${typeChips(rows, catalog)}</span></summary>${rows.map(car =>
      `<div class="car"><div><strong>${esc(car.id)}</strong>・${esc(typeInfo(car, catalog).name)}
        <small>${esc([car.status, car.task, [car.captain, car.driver].filter(Boolean).join('、')].filter(Boolean).join('・'))}</small>
      </div><button type="button" data-edit-fixed="${esc(car.id)}" aria-label="修改固定車輛 ${esc(car.id)}">修改</button></div>`
    ).join('')}</details>`).join('');
  $('undoFixed').disabled = !state.fixedUndo || !canWrite();
}

function fixedRosterText() {
  if (storedText === undefined || storageProblem === 'recovery') return null;
  return encodeRosterReport('固定名單\n' + rosterText(state.base), state.base, FIXED_VERSION_LINE);
}

function openFixedImporter() {
  selectImportTarget('fixed');
  $('importPanel').open = true;
  $('importPanel').scrollIntoView({block: 'start'});
}

let dailyRosterRequest = false;
let fixedDateRevision;
let rosterPlanToken;

function rosterPlanSelection() {
  return {
    date: $('fixedDate').value,
    action: dailyRosterRequest ? $('dailyRosterMode').value : 'fixed',
    mode: dailyRosterRequest ? 'replace' : $('fixedDateMode').value,
    source: $('blankRosterSource').value,
    status: $('blankRosterStatus').value,
    daily: dailyRosterRequest
  };
}

function blankRosterSources(data, date) {
  const previous = offsetDate(date, -1);
  return new Map([
    ['current', {label: '所選日期現有名單', rows: recordRows(data, date) ?? []}],
    ['fixed', {label: '固定名單', rows: data.base}],
    ['previous', {label: `前一日（${previous}）`, rows: recordRows(data, previous) ?? []}]
  ]);
}

function fixedDatePlan(draft, {date, action, mode, source, status, daily}) {
  const existing = recordRows(draft, date);
  const current = existing ?? [];
  const sources = blankRosterSources(draft, date);
  let next, label, notice;
  if (action === 'blank') {
    const chosen = sources.get(source);
    if (!chosen?.rows.length) return {available: false, notice: '來源沒有車輛，可先貼上純車輛名單。'};
    next = chosen.rows.map(car => RosterInput.emptyCrew(car, status === 'keep' ? car.status : STATUS[0]));
    label = chosen.label;
    notice = status === 'keep' ? '保留來源派遣狀態。人員、任務、備註及勾選會清空。'
      : '全部設定為正常派車。人員、任務、備註及勾選會清空。';
  } else if (action === 'previous') {
    const previous = sources.get('previous');
    if (!previous.rows.length) return {available: false, notice: previous.label + '沒有已儲存的車輛名單。'};
    next = fixed(previous.rows);
    label = previous.label;
    notice = '保留前一日編組及派遣欄位，重新核對勾選。';
  } else {
    next = dayRows(draft.base, date);
    if (daily && !next.length) return {available: false, notice: '固定名單沒有車輛，可先貼上純車輛名單。'};
    label = '固定名單';
    notice = '套用作業日的固定人員規則，重新核對勾選。';
  }
  const rows = mode === 'merge' ? merge(current, next) : next;
  return {
    available: true, rows, diff: RosterChanges.difference(current, rows, unitName),
    source: `${label} → ${date}`, saved: existing !== undefined, notice
  };
}

function renderFixedDatePlan() {
  const options = rosterPlanSelection();
  const plan = validDate(options.date) ? fixedDatePlan(state, options) : null;
  $('blankRosterOptions').hidden = options.action !== 'blank';
  $('confirmApplyFixed').disabled = !plan?.available || !canWrite() || !RosterChanges.hasChanges(plan.diff);
  const replace = plan?.saved && options.daily ? '此日期已有紀錄，請先核對下方差異。' : '';
  $('fixedDateNotice').textContent = [plan?.notice, replace].filter(Boolean).join(' ');
  $('fixedDateDiff').innerHTML = plan?.available ? rosterDiffMarkup(plan.diff, plan.source) : '';
  fixedDateRevision = storedText;
}

function openRosterPlan(daily = false) {
  if (writing || $('fixedApplyDialog').open || !canWrite() || (daily && guardDay())) return;
  rosterPlanToken = {};
  dailyRosterRequest = daily;
  $('fixedApplyTitle').textContent = daily ? '建立每日名單' : '套用固定名單至指定日期';
  $('fixedDate').value = selectedDate;
  $('fixedDate').readOnly = daily;
  $('fixedDateModeField').hidden = daily;
  $('dailyRosterOptions').hidden = !daily;
  $('fixedDateMode').value = 'merge';
  $('dailyRosterMode').value = 'blank';
  $('blankRosterStatus').value = 'normal';
  const sources = [...blankRosterSources(state, selectedDate)];
  $('blankRosterSource').replaceChildren(...sources.map(([key, {label, rows}]) => {
    const option = new Option(label, key);
    option.disabled = !rows.length;
    return option;
  }));
  $('blankRosterSource').value = sources.find(([, item]) => item.rows.length)?.[0] ?? '';
  renderFixedDatePlan();
  $('fixedApplyDialog').showModal();
}

async function applyRosterPlan() {
  const options = rosterPlanSelection();
  const {date, daily, action} = options;
  const token = rosterPlanToken;
  if (!validDate(date) || !canWrite() || $('confirmApplyFixed').disabled || (daily && guardDay())) return;
  const plan = fixedDatePlan(state, options);
  const revision = fixedDateRevision;
  if (!plan.available || !RosterChanges.hasChanges(plan.diff)) return;
  const title = daily ? $('dailyRosterMode').selectedOptions[0].textContent : '套用固定名單';
  if ((!daily || plan.saved) &&
      !confirm(`${title}至 ${date}？\n${plan.notice}${removalMessage(plan.diff.removed)}`)) return;
  let late = false;
  if (!await commitChange(draft => {
    if (!$('fixedApplyDialog').open || token !== rosterPlanToken || JSON.stringify(options) !== JSON.stringify(rosterPlanSelection())) {
      return null;
    }
    if (daily && (date !== selectedDate || (followingToday && date !== dateNow()))) {
      late = true;
      return null;
    }
    if (revision !== storedText) {
      renderFixedDatePlan();
      $('fixedDateNotice').textContent = '資料已異動，請核對新預覽再套用。';
      return null;
    }
    const next = fixedDatePlan(draft, options);
    return next.available && RosterChanges.hasChanges(next.diff) ? putRecord(draft, date, next.rows) : null;
  }, {preserveStoredFields: true, crewSources: action === 'blank' ? [] : [date]})) {
    if (late) refreshDate();
    return;
  }
  $('fixedApplyDialog').close();
  clearCopyFallback();
  render();
  toast(daily ? `已建立 ${date} 每日名單` : `已套用固定名單至 ${date}`);
}

function bindFixedSettings() {
  $('fixedSettings').ontoggle = () => {
    if ($('fixedSettings').open) renderFixedSettings();
  };
  $('addFixed').onclick = () => edit(null, 'fixed');
  $('fixedList').onclick = event => {
    const row = event.target.closest('[data-edit-fixed]');
    if (row) edit(row.dataset.editFixed, 'fixed');
  };
  $('openFixedImport').onclick = openFixedImporter;
  $('copyFixed').onclick = () => {
    const text = fixedRosterText();
    if (text !== null) copyText(text, $('fixedCopyFallback'));
  };
  $('exportFixed').onclick = () => {
    const text = fixedRosterText();
    if (text !== null) download(`固定名單-${dateNow()}.txt`, '\ufeff' + text, 'text/plain;charset=utf-8');
  };
  $('restoreFixed').onclick = () => $('fixedFile').click();
  $('fixedFile').onchange = async event => {
    const input = event.target;
    try {
      const file = input.files[0];
      if (!file) return;
      const text = await file.text();
      $('fixedSettings').open = true;
      showPage('settings');
      openFixedImporter();
      $('source').value = text;
      $('importSyncToday').checked = false;
      restoringFixedFile = true;
      importingFragment = false;
      showImportPreview({}, true);
    } catch {
      toast('無法讀取固定名單檔。');
    } finally {
      input.value = '';
    }
  };
  $('applyFixed').onclick = () => openRosterPlan();
  $('fixedDate').oninput = $('fixedDateMode').onchange = renderFixedDatePlan;
  $('dailyRosterOptions').onchange = renderFixedDatePlan;
  $('confirmApplyFixed').onclick = applyRosterPlan;
  $('openVehicleImport').onclick = () => {
    $('fixedApplyDialog').close();
    openDailyImporter();
    $('importKind').value = 'vehicles';
    updateImportKind();
    $('source').focus();
  };
  $('undoFixed').onclick = async () => {
    if (!state.fixedUndo || !canWrite() || !confirm('還原上一次固定名單修改？已儲存的日期紀錄會保留。')) return;
    if (reviewUndo?.target === 'fixed') return undoReview();
    if (!await commitChange(async draft => {
      const entry = draft.fixedUndo;
      if (!entry || await fixedDigest(draft.base) !== entry.expected) {
        toast('固定名單已有其他異動，請重新核對。');
        return null;
      }
      draft.base = entry.rows;
      delete draft.fixedUndo;
      return draft;
    }, {preserveStoredFields: true, trackTasks: true})) return;
    clearCopyFallback($('fixedCopyFallback'));
    render();
    toast('已還原上一次固定名單');
  };
}

function report(date, rows, {pending = false, mode = preferences.reportDetails, archive = false, preview = false, scopeLabel} = {}) {
  if (!validRows(rows)) throw new Error('來源車號重複或車輛資料無效，請人工核對。');
  const catalog = vehicleCatalogue(date);
  const options = DispatchReport.format(archive ? undefined : preferences.reportFormat);
  options.unitOrder = options.unitOrder.map(unitName);
  const displayRows = rows.map(car => car.unit === unitName(car.unit) ? car : {...car, unit: unitName(car.unit)});
  return DispatchReport.write(date, displayRows, {
    pending, preview, scopeLabel, mode, options,
    normalizeId: idNorm, statuses: STATUS, tasks: [...taskGroups(rows).keys()], units: groups(rows),
    getType: car => typeInfo(car, catalog), catalogOrder: [...catalog.keys()]
  });
}

async function copyText(text, fallback = $('copyFallback')) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const shared = fallback.id === 'copyFallback';
    if (shared && !$('copyDialog').open) openCopyMenu();
    if (shared) $('copyFallbackLabel').hidden = false;
    fallback.hidden = false;
    fallback.value = text;
    fallback.focus();
    fallback.select();
    try {
      if (!document.execCommand('copy')) throw new Error('clipboard unavailable');
    } catch {
      if (!shared) toast('請長按文字自行複製');
      return false;
    }
  }
  clearCopyFallback(fallback);
  if (fallback.id === 'copyFallback' && $('copyDialog').open) $('copyDialog').close();
  toast('已複製');
  return true;
}
function download(name,text,mime){const a=document.createElement('a'),url=URL.createObjectURL(new Blob([text],{type:mime}));a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}

function selectedReport(options, rows = activeRows()) {
  return report(selectedDate, rows, {...options, preview: !recordRows(state, selectedDate)});
}

function reportAvailable() {
  return !guardDay() && storedText !== undefined && storageProblem !== 'recovery';
}

const copyActions = new Map([
  ['full', ['派車確認表', 'copy']],
  ['stats', ['各排組車輛統計', 'copyGroupStats']],
  ['pending', ['複製未確認名單', 'copyPending']],
  ['notDispatched', ['複製不派名單', 'copyNotDispatched']],
  ['tasks', ['複製任務分類摘要', 'copyTaskSummary']],
  ['filtered', ['複製目前篩選結果', 'copyFiltered']]
]);

function openCopyMenu() {
  if (!reportAvailable() || $('copyDialog').open) return;
  renderDispatchOptions(activeRows());
  clearCopyFallback();
  $('copyMessage').textContent = '';
  $('copyDate').textContent = `作業日期 ${selectedDate}`;
  const [full, stats, ...more] = copyActions;
  const last = preferences.lastCopy;
  const pinned = more.findIndex(([key]) => key === last);
  if (pinned > 0) more.unshift(...more.splice(pinned, 1));
  const buttons = entries => entries.map(([key, [label, id]]) =>
    `<button type="button" id="${id}" data-copy-action="${key}">${label}</button>`).join('');
  $('copyOptions').innerHTML = buttons([full, stats]);
  $('copyOtherActions').innerHTML = buttons(more) + '<button type="button" data-export-report>匯出文字檔</button>';
  $('copyMore').open = false;
  $('copyDialog').showModal();
}

function renderSelectedReport() {
  if (!$('selectedReportPanel').open) return;
  try {
    $('selectedReportPreview').textContent = selectedReport();
  } catch (error) {
    $('selectedReportPreview').textContent = '報表預覽已停止。' + error.message;
  }
}

function textForCopy(action, rows) {
  if (action === 'stats') {
    const {rows: scope, label} = statisticScope(rows);
    return DispatchReport.writeStatistics(selectedDate, statisticsModel(scope), label);
  }
  if (action === 'tasks') {
    const options = DispatchReport.format(preferences.reportFormat);
    options.unitOrder = options.unitOrder.map(unitName);
    const tasks = taskGroups(rows);
    const names = DispatchReport.ordered([...tasks.keys()], options.taskOrder);
    return DispatchReport.writeTaskSummary(selectedDate, names
      .filter(task => tasks.get(task).length)
      .map(task => ({task, model: statisticsModel(tasks.get(task))})), options);
  }
  if (action === 'pending') return selectedReport({pending: true}, rows);
  if (action === 'notDispatched') return selectedReport({scopeLabel: '不派車輛'}, rows.filter(car => car.status === '不派'));
  if (action === 'filtered') {
    const {matching, visible} = dispatchScope(rows);
    const label = [dispatchFilterLabel(), matching.length !== visible.length && '隱藏已確認正常派車'].filter(Boolean).join('・');
    return selectedReport({scopeLabel: label || '目前未套用篩選，包含全部車輛'}, visible);
  }
  return selectedReport({}, rows);
}

async function copyReportAction(action) {
  if (!reportAvailable() || !copyActions.has(action)) return;
  $('copyMessage').textContent = '';
  clearCopyFallback();
  try {
    const rows = activeRows();
    if (!validRows(rows)) throw new Error('來源車號重複或車輛資料無效，請人工核對。');
    const text = textForCopy(action, rows);
    if (await copyText(text)) {
      preferences.lastCopy = action;
      savePreferences('lastCopy');
    }
  } catch (error) {
    const message = '報表輸出已停止。' + error.message;
    if ($('copyDialog').open) $('copyMessage').textContent = message;
    else toast(message);
  }
}

function exportReport(full = false) {
  if (!reportAvailable()) return;
  try {
    const rows = activeRows();
    const text = selectedReport(full ? {mode: 'full', archive: true} : undefined, rows);
    const content = full ? encodeRosterReport(text, rows) : text;
    const name = full ? '派車完整資料' : '派車';
    download(`${name}-${selectedDate}.txt`, '\ufeff' + content, 'text/plain;charset=utf-8');
  } catch (error) {
    clearCopyFallback();
    const message = '報表輸出已停止。' + error.message;
    if ($('copyDialog').open) $('copyMessage').textContent = message;
    else toast(message);
  }
}

$('selectedReportPanel').ontoggle = renderSelectedReport;
$('export').onclick = () => exportReport();
$('exportFull').onclick = () => exportReport(true);
$('backup').onclick = () => {
  if (storedText === undefined || storageProblem === 'recovery') return;
  download('派車備份-' + selectedDate + '.json', JSON.stringify(state, null, 2), 'application/json');
};
$('restore').onclick = $('recoverStorage').onclick = () => $('backupFile').click();
$('reloadStorage').onclick = () => location.reload();
$('downloadRaw').onclick = () => {
  if (storageProblem === 'recovery') download('派車原始資料.txt', storedText, 'text/plain;charset=utf-8');
};
$('backupFile').onchange = async event => {
  const input = event.target;
  try {
    const file = input.files[0];
    if (!file || !canWrite(true)) return;
    const restored = JSON.parse(await file.text());
    if (!validState(restored)) throw new Error('備份格式不符');
    const recovering = storageProblem === 'recovery';
    if (!confirm(recovering
      ? '以備份取代異常資料？如需保留異常內容，請先取消並下載原始資料。'
      : '以備份取代現有資料？')) return;
    if (!await commitChange(before => {
      if (restored.taskCatalogue === undefined) {
        const previous = taskEntries(before);
        const combined = TaskCatalogue.collect(previous, taskRows(restored), TASK_STATUS);
        if (before.taskCatalogue || !TaskCatalogue.sameNames(combined, taskEntries(restored))) {
          restored.taskCatalogue = combined;
        }
      }
      if (restored.crewDirectory === undefined && before.crewDirectory !== undefined) {
        restored.crewDirectory = before.crewDirectory;
      }
      return migrate(restored);
    }, {restore: true})) return;
    clearDrafts({all: true});
    checkedDates.clear();
    chooseDate(dateNow());
    toast('已還原備份');
  } catch (error) {
    toast('無法還原：' + error.message);
  } finally {
    input.value = '';
  }
};
$('reset').onclick = async () => {
  if (guardDay() || !canWrite()) return;
  const date = selectedDate;
  if (!recordRows(state, date)) return;
  if (!confirm(`只清除 ${date} 的全部勾選及異動，恢復固定編組？其他日期不受影響。`)) return;
  if (await changeRecord(date, (_rows, draft) => dayRows(draft.base, date), {existingOnly: true})) render();
};
setInterval(refreshDate, 1000);
function taskRows(data) {
  return [...data.base, ...data.rows, ...Object.values(data.history).flat()];
}

function taskEntries(data = state) {
  if (data === state && taskCache?.data === data) return taskCache.entries;
  const entries = TaskCatalogue.collect(data.taskCatalogue ?? TaskCatalogue.defaultEntries(), taskRows(data), TASK_STATUS);
  if (data === state) taskCache = {data, entries};
  return entries;
}

let taskCache;

function taskGroups(rows) {
  return TaskCatalogue.group(rows, taskEntries());
}

function taskValue(name) {
  return TASK_OPTION_PREFIX + name;
}

function renderEditorTasks(current) {
  const field = $('eTaskChoice');
  const active = taskEntries().filter(entry => entry.active);
  field.replaceChildren(new Option('無指定任務', ''),
    ...active.map(({name}) => new Option(name, taskValue(name))));
  if (current && !active.some(({name}) => name === current)) {
    field.add(new Option(current + '（原任務）', taskValue(current)));
  }
  field.add(new Option('＋ 自訂任務', 'custom'));
  field.value = current ? taskValue(current) : '';
  $('eTaskCustom').value = '';
  $('eTaskCustom').hidden = true;
}
function renderDateControls() {
  const date = selectedDate;
  lastRenderedToday = dateNow();
  const today = date === lastRenderedToday;
  const saved = recordRows(state, date) !== undefined;
  $('date').textContent = date + ' 週' + '日一二三四五六'[dow(date)];
  $('workDate').value = date;
  $('dateHint').textContent = dateLabel(date, lastRenderedToday);
  $('recordStatus').hidden = saved;
  $('reset').disabled = !saved;
  $('goToday').disabled = today && followingToday;
}

function refreshDate() {
  const today = dateNow();
  if (!rollover(today) && lastRenderedToday !== today) render();
}

function offsetDate(date, delta) {
  const result = new Date(date + 'T00:00:00Z');
  result.setUTCDate(result.getUTCDate() + delta);
  return result.toISOString().slice(0, 10);
}

function adjacentDate(delta) {
  chooseDate(offsetDate(selectedDate, delta));
}
$('workDate').onchange = () => chooseDate($('workDate').value);
$('prevDate').onclick = () => adjacentDate(-1);
$('nextDate').onclick = () => adjacentDate(1);
$('goToday').onclick = () => chooseDate(dateNow());
bindDisplay();
bindInterface();
bindCrewWorkspace();
bindPersonSuggestions();
bindPeople();
bindAudit();
bindImport();
bindFixedSettings();
bindUnitSettings();
bindVehicleSettings();
bindTaskSettings();
bindReportSettings();
bindReleaseNotifications();
render();
refreshDate();
const storageViewReady = openStorageView();

SheetsBridgeUI.bind({
  snapshot:()=>({date:selectedDate,revision:storedText,rows:clone(activeRows())}),
  units:()=>[...new Set([...ORDER,...groups(activeRows()),...unitCatalogue().filter(x=>x.active).map(x=>x.name)])].filter(x=>x&&x!==UNCONFIRMED_UNIT),
  canChange:()=>{try{return !writing&&canWrite()&&(!followingToday||selectedDate===dateNow())&&storedText!==undefined&&localStorage.getItem(KEY)===storedText;}catch{return false;}},
  apply:async (snapshot,next)=>{
    if(!validRows(next)||snapshot.date!==selectedDate||guardDay())return false;
    const saved=await changeRecord(snapshot.date,(rows)=>{
      if(snapshot.date!==selectedDate||storedText!==snapshot.revision||JSON.stringify(rows)!==JSON.stringify(snapshot.rows))return null;
      return next;
    },{learnCrew:true});
    if(saved)renderPreservingScroll();
    return saved;
  }
});

// Update only static application assets; records are not transmitted.
let reg=null, updating=false, waitingWorker=null;
const versionMsg=s=>{$('versionStatus').textContent=s};
function safeToUpdate() {
  const editingSettings = selectedView === 'settings' && ['taskName', 'personNameInput', 'unitName', 'catalogCode', 'catalogName', 'presetName']
    .some(id => $(id).value.trim() && $(id).getClientRects().length);
  return !writing && !editingSettings && !document.querySelector('dialog[open]') &&
    !pendingImport && !$('source').value.trim() && !Object.values(importDrafts).some(text => text.trim()) && !document.hidden;
}
let reloadPending = false;
function applyWaiting() {
  if (!safeToUpdate()) return;
  if (reloadPending) {
    location.reload();
    return;
  }
  if (!waitingWorker || updating) return;
  updating = true;
  versionMsg('正在更新程式，保留本機資料…');
  waitingWorker.postMessage({type: 'ACTIVATE'});
}
function offerWorker(w){if(!w)return;waitingWorker=w;versionMsg('新版本已下載，編輯完成後自動更新。');applyWaiting();}
async function checkVersion(manual=false){if(!reg){if(manual)versionMsg('自動更新需使用 HTTPS 網站及支援 Service Worker 的瀏覽器。');return;}try{await reg.update();if(reg.waiting&&navigator.serviceWorker.controller)offerWorker(reg.waiting);else if(manual&&!updating)versionMsg('已檢查更新；如有新版將自動套用。');}catch(e){if(manual)versionMsg('目前無法連線檢查，仍可使用本機資料。');}}
$('checkVersion').onclick=()=>checkVersion(true);
if('serviceWorker' in navigator&&window.isSecureContext){let hadController=!!navigator.serviceWorker.controller;navigator.serviceWorker.addEventListener('controllerchange',()=>{if(hadController||updating){reloadPending=true;applyWaiting();}else{hadController=true;versionMsg('V10.5｜離線程式已啟用');}});navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(r=>{reg=r;if(r.waiting&&navigator.serviceWorker.controller)offerWorker(r.waiting);r.addEventListener('updatefound',()=>{const w=r.installing;if(w)w.addEventListener('statechange',()=>{if(w.state==='installed'&&navigator.serviceWorker.controller)offerWorker(w);});});checkVersion();}).catch(()=>versionMsg('V10.5｜離線快取未啟用，請使用 HTTPS 網站'));setInterval(()=>checkVersion(),900000);setInterval(applyWaiting,1500);}else versionMsg('V10.5｜目前環境不支援自動更新');

window.addEventListener('focus', () => {
  refreshDate();
  checkVersion();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  refreshDate();
  checkVersion();
  applyWaiting();
});
