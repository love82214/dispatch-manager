'use strict';

const TaskCatalogue = (() => {
  const defaults = ['營外加油', '營外裝備載運', '救護待命', '彈藥載運', '人員載運', '消防編組', '調借', '割草組'];
  const normalize = name => name.trim().normalize('NFC');
  const key = name => normalize(name).normalize('NFKC').toLowerCase();
  const canName = name => typeof name === 'string' && Boolean(name) && normalize(name) === name && !/[\r\n\u0000]/u.test(name);
  const reserved = (name, statuses) => [...statuses, '無指定任務', '自訂任務', '＋ 自訂任務'].some(label => key(label) === key(name));
  const defaultEntries = () => defaults.map(name => ({name, active: true}));

  function valid(entries, statuses) {
    return Array.isArray(entries) && entries.every(entry =>
      entry && canName(entry.name) && typeof entry.active === 'boolean' && (!entry.active || !reserved(entry.name, statuses))) &&
      new Set(entries.map(entry => key(entry.name))).size === entries.length;
  }

  function collect(entries, rows, statuses) {
    const catalogue = new Map(entries.map(entry => [key(entry.name), entry]));
    for (const {task} of rows) {
      if (!task) continue;
      const name = normalize(task);
      if (canName(name) && !catalogue.has(key(name))) {
        catalogue.set(key(name), {name, active: !reserved(name, statuses)});
      }
    }
    return [...catalogue.values()];
  }

  function sameNames(before, after) {
    if (before.length !== after.length) return false;
    const names = new Set(before.map(entry => key(entry.name)));
    return after.every(entry => names.has(key(entry.name)));
  }

  function group(rows, entries) {
    const groups = new Map(entries.filter(entry => entry.active).map(entry => [entry.name, []]));
    for (const car of rows) {
      if (!car.task) continue;
      if (!groups.has(car.task)) groups.set(car.task, []);
      groups.get(car.task).push(car);
    }
    return groups;
  }

  function reset(entries) {
    const reset = defaultEntries();
    const keys = new Set(reset.map(entry => key(entry.name)));
    return [...reset, ...entries.filter(entry => !keys.has(key(entry.name))).map(entry => ({...entry, active: false}))];
  }

  return {normalize, key, canName, reserved, defaultEntries, valid, collect, sameNames, group, reset};
})();
