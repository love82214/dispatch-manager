'use strict';

const CrewAudit = (() => {
  const brackets = new Map([['(', ')'], ['（', '）'], ['[', ']'], ['【', '】'], ['〔', '〕']]);
  const closes = new Set(brackets.values());
  const dateNote = /^(?:(?:只|僅|限)(?:限|有|在)?\s*(?:\d|[一二三四五六七八九十日月週星今明])|(?:週|星期|禮拜)[一二三四五六日天]|\d{1,4}(?:[./-]\d{1,2}|[月日號])|(?:今天|明天|今日|明日)(?:限定|適用|派|用|不派)|\d+\s*$)/u;
  const labelled = /^(?:任務|備註|派遣狀態|狀態)\s*[:：]/u;
  const names = [['captain', '車長'], ['driver', '駕駛']];

  function bracketPositions(text) {
    const stack = [], ranges = [];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\\') { i++; continue; }
      if (brackets.has(text[i])) stack.push(i);
      else if (brackets.get(text[stack.at(-1)]) === text[i]) ranges.push([stack.pop(), i]);
    }
    return index => ranges.some(([start, end]) => index > start && index < end);
  }

  function splitNames(text, {onSpaces = false} = {}) {
    const inside = bracketPositions(text);
    const outside = pattern => [...text.matchAll(pattern)].filter(match => !inside(match.index) &&
      (text.slice(0, match.index).match(/\\+$/u)?.[0].length ?? 0) % 2 === 0);
    const digit = character => /[0-9０-９]/u.test(character ?? '');
    const delimiters = outside(/[、，,／/]/gu).filter(match => !/[／/]/u.test(match[0]) ||
      !digit(text[match.index - 1]) || !digit(text[match.index + 1]));
    const spaces = () => outside(/\s+/gu).filter(match => !brackets.has(text[match.index + match[0].length]));
    const separators = delimiters.length ? delimiters : onSpaces ? spaces() : [];
    let start = 0;
    const parts = separators.map(({index, 0: token}) => {
      const part = text.slice(start, index);
      start = index + token.length;
      return part.trim();
    });
    parts.push(text.slice(start).trim());
    return {parts, separated: Boolean(delimiters.length)};
  }

  function diagnosis(value, statuses, tasks) {
    const text = value.trim();
    if (!text) return null;
    const stack = [];
    const annotations = [];
    let unbalanced = false;
    let unmatchedClose = -1;
    for (let index = 0; index < text.length; index++) {
      const character = text[index];
      if (brackets.has(character)) stack.push(index);
      else if (closes.has(character)) {
        if (brackets.get(text[stack.at(-1)]) === character) {
          const start = stack.pop();
          if (!stack.length) annotations.push([start, index + 1, text.slice(start + 1, index)]);
        } else {
          unbalanced = true;
          unmatchedClose = index;
        }
      }
    }
    if (stack.length) annotations.push([stack[0], text.length, text.slice(stack[0] + 1)]);
    const noteKind = raw => {
      const content = raw.trim().normalize('NFKC');
      if (dateNote.test(content)) return 'date';
      if (labelled.test(content) || statuses.includes(content) || tasks.has(content)) return 'label';
      return null;
    };
    // Keep balanced titles and name qualifiers. Only remove suffixes with a recognizable meaning.
    let end = text.length;
    const notes = [];
    let kind = null;
    for (const [start, stop, content] of annotations.slice().reverse()) {
      if (text.slice(stop, end).trim() || stop > end) break;
      const reason = noteKind(content);
      if (!reason) break;
      kind ??= reason;
      notes.unshift(text.slice(start, stop));
      end = start;
    }
    const prefix = text.slice(0, end).trimEnd();
    if (!notes.length) {
      const inline = text.match(/\s+((?:(?:只|僅|限)\s*\d|(?:任務|備註|派遣狀態|狀態)\s*[:：]).*)$/u);
      if (inline && noteKind(inline[1])) return {kind: noteKind(inline[1]), name: text.slice(0, inline.index), notes: [inline[1]]};
      const whole = noteKind(text);
      if (whole && (dateNote.test(text.normalize('NFKC')) || labelled.test(text.normalize('NFKC')) || statuses.includes(text))) {
        return {kind: whole, name: '', notes: [text]};
      }
    }
    if (kind && !unbalanced && !diagnosis(prefix, statuses, tasks)) return {kind, name: prefix, notes};
    if (unmatchedClose === text.length - 1 && !stack.length && !notes.length &&
        ![...text.slice(0, -1)].some(character => brackets.has(character) || closes.has(character))) {
      return {kind: 'bracket', name: text.slice(0, -1).trimEnd(), notes: []};
    }
    if (stack.length || unbalanced) return {kind: 'bracket'};
    if (annotations.some(([, , content]) => noteKind(content)) || tasks.has(text)) return {kind: 'label'};
    return null;
  }

  function fields(car, includeRules) {
    return [...names.map(([key, label]) => [key, label, car[key] ?? '']),
      ...(includeRules && car.rule ? [['mon', '週一車長', car.rule.mon], ['week', '週二至週五車長', car.rule.week]] : [])];
  }

  function appendNote(note, pieces) {
    const existing = (note ?? '').split('\n');
    return [...existing.filter((part, index) => part || index > 0), ...new Set(pieces.filter(piece => !existing.includes(piece)))].join('\n');
  }

  function clean(car, {statuses, tasks, includeRules = false, moveNotes = true, fallbackNote}) {
    const next = {...car};
    const notes = [], unresolved = [], changes = [];
    for (const [key, label, value] of fields(car, includeRules)) {
      const result = diagnosis(value, statuses, tasks);
      if (!result) continue;
      const rule = key === 'mon' || key === 'week';
      // An empty rule would change the effective crew on other weekdays. Review it manually.
      if (result.name === undefined || (rule && !result.name) || (!moveNotes && result.notes.length)) {
        unresolved.push(label);
        continue;
      }
      if (rule) next.rule = {...next.rule, [key]: result.name};
      else next[key] = result.name;
      changes.push({label, before: value, after: result.name});
      notes.push(...result.notes.map(note => `${label}附註：${note}`));
    }
    if (notes.length) next.note = appendNote(next.note || fallbackNote, notes);
    return {car: next, changes, unresolved};
  }

  function inspect(rows, {statuses, tasks, type, unit, valid, excluded, taskValid, reportError, fixed}) {
    const issues = [];
    const seen = new Set();
    const add = (severity, kind, car, detail, cleanable = false) =>
      issues.push({severity, kind, id: car?.id, detail, cleanable});
    for (const car of rows) {
      if (!valid(car.id) || excluded(car.id)) add('required', '車號格式', car, '車號無法辨識或屬排除範圍。');
      if (seen.has(car.id)) add('required', '重複車號', car, '同一名單出現相同車號。');
      seen.add(car.id);
      if (!unit(car.unit)?.trim() || unit(car.unit) === '待確認') add('review', '排組待確認', car, '請核對排組。');
      const {name, code} = type(car);
      if (name === '軍' + code) add('info', '車種未命名', car, '沿用軍字車種代號。');
      if (car.status === statuses[0]) {
        const missing = names.filter(([key]) => !car[key]?.trim() || car[key] === '待確認').map(([, label]) => label);
        if (missing.length) add('review', '人員未指定', car, missing.join('、') + '待確認。');
      }
      if (car.task && !taskValid(car.task)) add('review', '任務名稱', car, '任務名稱異常或與保留名稱衝突。');
      const kinds = {bracket: '人員欄位括弧', date: '人員欄位日期附註', label: '人員欄位附註'};
      for (const [key, label, value] of fields(car, fixed)) {
        const finding = diagnosis(value, statuses, tasks);
        if (finding) add('review', kinds[finding.kind], car, `${label}「${value}」`,
          finding.name !== undefined && (!['mon', 'week'].includes(key) || Boolean(finding.name)));
      }
    }
    if (reportError) add('required', '報表完整性', null, reportError);
    return issues;
  }

  return {bracketPositions, splitNames, diagnosis, clean, inspect};
})();
