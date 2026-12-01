'use strict';

const RosterChanges = (() => {
  const index = rows => new Map(rows.map(car => [car.id, car]));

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
    const fields = {
      people: [['captain', '車長'], ['driver', '駕駛']],
      units: [['unit', '排組']],
      tasks: [['task', '任務']],
      statuses: [['status', '派遣狀態']]
    };
    const displayed = new Set(['id', ...Object.values(fields).flat().map(([key]) => key)]);
    for (const car of after) {
      const old = previous.get(car.id);
      if (!old) continue;
      const updates = {};
      const value = (row, key) => key === 'unit' ? unitName(row[key]) : (row[key] ?? (key === 'checked' ? false : ''));
      for (const [group, columns] of Object.entries(fields)) {
        const edits = columns.filter(([key]) => value(old, key) !== value(car, key))
          .map(([key, label]) => ({label, before: value(old, key), after: value(car, key)}));
        if (edits.length) updates[group] = edits;
      }
      if ([...new Set([...Object.keys(old), ...Object.keys(car)])].some(key => !displayed.has(key) &&
          JSON.stringify(value(old, key)) !== JSON.stringify(value(car, key)))) updates.other = true;
      if (Object.keys(updates).length) changed.push({id: car.id, updates});
      else unchanged.push(car);
    }
    return {original: before.length, final: after.length, added, removed, changed, unchanged};
  }

  function sync(current, datedRows, change) {
    const touched = new Set([...change.added, ...change.changed].map(car => car.id));
    const removed = new Set(change.removed.map(car => car.id));
    return merge(current.filter(car => !removed.has(car.id)), datedRows.filter(car => touched.has(car.id)));
  }

  return {index, merge, difference, sync};
})();
