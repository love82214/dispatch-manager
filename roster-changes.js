'use strict';

const RosterChanges = (() => {
  const index = rows => new Map(rows.map(car => [car.id, car]));
  const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const fields = {
    people: [['captain', '車長'], ['driver', '駕駛']],
    units: [['unit', '排組']], tasks: [['task', '任務']], statuses: [['status', '派遣狀態']],
    other: [['checked', '確認勾選'], ['note', '備註'], ['rule', '固定人員規則'], ['vehicleType', '指定車種']]
  };
  const known = new Set(['id', ...Object.values(fields).flat().map(([key]) => key)]);

  function group(rows, key) {
    const result = new Map();
    for (const car of rows) {
      const name = key(car);
      if (!result.has(name)) result.set(name, []);
      result.get(name).push(car);
    }
    return result;
  }

  function merge(current, incoming) {
    const cars = index(current);
    for (const car of incoming) cars.set(car.id, car);
    return [...cars.values()];
  }

  function difference(before, after, unitName) {
    const previous = index(before), next = index(after);
    const added = after.filter(car => !previous.has(car.id));
    const removed = before.filter(car => !next.has(car.id));
    const unchanged = [], changed = [];
    for (const car of after) {
      const old = previous.get(car.id);
      if (!old) continue;
      const updates = {};
      const value = (row, key) => key === 'unit' ? unitName(row[key]) : (row[key] ?? (key === 'checked' ? false : ''));
      const unknown = [...new Set([...Object.keys(old), ...Object.keys(car)])].filter(key => !known.has(key));
      for (const [group, columns] of Object.entries({...fields, other: [...fields.other, ...unknown.map(key => [key, key])]})) {
        const edits = columns.filter(([key]) => !equal(value(old, key), value(car, key)))
          .map(([key, label]) => ({label, before: value(old, key), after: value(car, key)}));
        if (edits.length) updates[group] = edits;
      }
      if (Object.keys(updates).length) changed.push({id: car.id, updates});
      else unchanged.push(car);
    }
    return {original: before.length, final: after.length, added, removed, changed, unchanged};
  }

  function hasChanges(diff) {
    return Boolean(diff.added.length || diff.removed.length || diff.changed.length);
  }

  function patches(before, after) {
    const old = index(before);
    return new Map(after.flatMap(car => {
      const original = old.get(car.id);
      if (!original) return [];
      const keys = [...new Set([...Object.keys(car), ...Object.keys(original)])].filter(key => !equal(car[key], original[key]));
      return keys.length ? [[car.id, keys.map(key => [key, original[key], car[key]])]] : [];
    }));
  }

  function applyPatches(rows, edits, undo = false) {
    const indexed = index(rows);
    const from = undo ? 2 : 1, to = undo ? 1 : 2;
    for (const [id, fields] of edits) {
      const car = indexed.get(id);
      if (!car || fields.some(field => !equal(car[field[0]], field[from]))) return null;
    }
    return rows.map(car => {
      if (!edits.has(car.id)) return car;
      const next = {...car};
      for (const field of edits.get(car.id)) {
        if (field[to] === undefined) delete next[field[0]];
        else next[field[0]] = field[to];
      }
      return next;
    });
  }

  function sync(current, datedRows, change) {
    const touched = new Set([...change.added, ...change.changed].map(car => car.id));
    const removed = new Set(change.removed.map(car => car.id));
    return merge(current.filter(car => !removed.has(car.id)), datedRows.filter(car => touched.has(car.id)));
  }

  return {index, group, merge, difference, hasChanges, patches, applyPatches, sync};
})();
