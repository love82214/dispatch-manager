'use strict';

const VehicleTypes = (() => {
  const additions = [['7', '油罐車'], ['K', '消防車']];
  const previousDefaults = [
    ['1', '輕戰'], ['3', '中戰'], ['2', '悍馬'], ['8', '野救'],
    ['D', '小貨車'], ['E', '吊桿車'], ['H', '救護車'], ['G', '摩托車']
  ];
  const defaults = Object.freeze([...previousDefaults, ...additions]);
  const legacy = new Map(previousDefaults.slice(0, 4));

  const codeOf = id => id.match(/^軍([A-Z0-9]+)-/u)?.[1] ?? '';
  const normalizeCode = value => value.normalize('NFKC').trim().toUpperCase().replace(/^軍/u, '');
  const validCode = code => typeof code === 'string' && /^[A-Z0-9]+$/u.test(code) && code !== '9';
  const validName = name => typeof name === 'string' && name.trim() === name && name.length > 0 && !/[\r\n]/u.test(name);
  const legacyName = car => legacy.get(codeOf(car.id)) ?? '軍' + codeOf(car.id);
  const validOverride = choice => choice && validCode(choice.code) && validName(choice.name);

  function validEntries(entries) {
    return Array.isArray(entries) && entries.every(entry =>
      Array.isArray(entry) && entry.length === 2 && validCode(entry[0]) && validName(entry[1])) &&
      new Set(entries.map(([code]) => code)).size === entries.length;
  }

  function atDate(revisions, date) {
    const dates = Object.keys(revisions ?? {}).filter(key => /^\d{4}-\d{2}-\d{2}$/u.test(key) && key <= date).sort().reverse();
    for (const key of dates) {
      const revision = revisions[key];
      if (validEntries(revision?.entries)) return new Map(revision.entries);
      if (validEntries(revision)) {
        // Earlier snapshots lack the new built-ins. Existing assignments win by prefix.
        const catalogue = new Map(revision);
        for (const [code, name] of additions) if (!catalogue.has(code)) catalogue.set(code, name);
        return catalogue;
      }
    }
    return new Map(defaults);
  }

  function describe(car, catalog) {
    const override = car.vehicleType;
    const code = override?.code ?? codeOf(car.id);
    return {code, name: catalog.get(code) ?? override?.name ?? '軍' + code};
  }

  return {defaults, codeOf, normalizeCode, validCode, validName, legacyName, validOverride, atDate, describe};
})();
