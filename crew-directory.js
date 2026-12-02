'use strict';

const CrewDirectory = (() => {
  const fields = ['captain', 'driver'];
  const format = 'dispatch-crew-directory-v1';
  const recentLimit = 20;
  const placeholders = new Set(['未指定', '待確認', '未填', '未填寫', '空白', '無', '不詳', 'n/a']);
  const normalize = name => name.trim().normalize('NFC');
  const key = name => normalize(name).normalize('NFKC').replace(/\s+/gu, ' ').toLowerCase();
  const names = entry => [entry.name, ...(entry.aliases ?? [])];

  function validName(name, statuses, tasks = new Set()) {
    if (typeof name !== 'string' || name !== normalize(name)) return false;
    const inside = CrewAudit.bracketPositions(name);
    const identity = key(name).replace(/^[([【]+|[)\]】]+$/gu, '').trim();
    return /\p{L}/u.test(name) && ![...name.matchAll(/[:：]/gu)].some(mark => !inside(mark.index)) &&
      !/[\p{Cc}\p{Cf}]/u.test(name) && !placeholders.has(identity) &&
      !/^(?:軍\s*)?[a-z\d]+\s*[-－—–−]\s*\d+(?:\s|$)/iu.test(name.normalize('NFKC')) &&
      !statuses.includes(identity) && !CrewAudit.diagnosis(name, statuses, tasks);
  }

  function valid(entries, statuses, validId) {
    if (!Array.isArray(entries)) return false;
    const keys = new Set();
    for (const entry of entries) {
      if (!entry || typeof entry.active !== 'boolean' || !Array.isArray(entry.uses) || entry.uses.length > recentLimit ||
          (entry.aliases !== undefined && !Array.isArray(entry.aliases))) return false;
      const ids = new Set();
      for (const use of entry.uses) {
        if (!use || typeof use.id !== 'string' || !validId(use.id) || ids.has(use.id) ||
            !Number.isSafeInteger(use.at) || use.at < 0 || use.at > 8640000000000000) return false;
        ids.add(use.id);
      }
      for (const name of names(entry)) {
        if (!validName(name, statuses) || keys.has(key(name))) return false;
        keys.add(key(name));
      }
    }
    return true;
  }

  function lookup(entries) {
    return new Map(entries.flatMap(entry => names(entry).map(name => [key(name), entry])));
  }

  function mergeUses(uses) {
    const newest = new Map();
    for (const use of uses) {
      if (!newest.has(use.id) || newest.get(use.id).at < use.at) newest.set(use.id, use);
    }
    return [...newest.values()].sort((a, b) => b.at - a.at).slice(0, recentLimit);
  }

  function snapshot(rows, includeRules = false) {
    return new Map(rows.map(car => [car.id, [...fields.map(field => car[field]),
      ...(includeRules ? [car.rule?.mon, car.rule?.week] : [])]]));
  }

  function assignments(before, after, at) {
    return [...after].flatMap(([id, names]) => names.flatMap((name, index) =>
      name && name !== before.get(id)?.[index] ? [{name, use: {id, at}}] : []));
  }

  function learn(entries, candidates, acceptable) {
    const next = entries.map(entry => ({...entry}));
    const byName = lookup(next);
    for (const {name: raw, use} of candidates) {
      const name = normalize(raw);
      if (!acceptable(name)) continue;
      let entry = byName.get(key(name));
      if (!entry) {
        entry = {name, active: true, uses: []};
        next.push(entry);
        byName.set(key(name), entry);
      }
      if (use) entry.uses = mergeUses([...entry.uses, use]);
    }
    return next;
  }

  function combine(target, incoming) {
    const seen = new Set([key(target.name)]);
    const aliases = [...(target.aliases ?? []), ...names(incoming)].filter(name => {
      const identity = key(name);
      if (seen.has(identity)) return false;
      seen.add(identity);
      return true;
    });
    const entry = {...target, uses: mergeUses([...target.uses, ...incoming.uses])};
    if (aliases.length) entry.aliases = aliases;
    else delete entry.aliases;
    return entry;
  }

  function importEntries(existing, incoming) {
    const next = existing.map(entry => ({...entry}));
    const identities = new Map(next.flatMap((entry, index) => names(entry).map(name => [key(name), index])));
    for (const entry of incoming) {
      const hits = new Set(names(entry).map(name => identities.get(key(name))).filter(index => index !== undefined));
      if (hits.size > 1) return null;
      const index = hits.values().next().value;
      const position = index ?? next.length;
      next[position] = index === undefined ? entry : combine(next[index], entry);
      for (const name of names(next[position])) identities.set(key(name), position);
    }
    return next;
  }

  function search(entries, text, vehicle = '') {
    const query = key(text);
    const latest = entry => Math.max(0, ...entry.uses.map(use => use.at));
    const matchVehicle = entry => entry.uses.find(use => use.id === vehicle)?.at ?? -1;
    return entries.filter(entry => names(entry).some(name => key(name).includes(query)))
      .sort((a, b) => matchVehicle(b) - matchVehicle(a) || latest(b) - latest(a) || a.name.localeCompare(b.name, 'zh-Hant'));
  }

  return {fields, format, normalize, key, validName, valid, lookup, snapshot, assignments, learn, combine, importEntries, search};
})();
