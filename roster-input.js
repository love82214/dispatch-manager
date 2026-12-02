'use strict';

const RosterInput = (() => {
  const vehicleLine = /^((?:軍\s*)?[A-Za-z0-9Ａ-Ｚａ-ｚ０-９]+\s*[-－—–−]\s*[0-9０-９]+)(?=$|[\s、，,])\s*(?:[、，,]\s*)?(.*)$/u;
  const crewLabel = /(車長|駕駛)\s*[:：]\s*/gu;
  const fieldKey = {車長: 'captain', 駕駛: 'driver'};

  function readVehicle(line, normalizeId) {
    // Normalize the identifier, while retaining the original spelling and brackets of each name.
    const match = line.match(vehicleLine);
    if (!match) return null;
    const [, prefix, details] = match;
    const id = normalizeId(prefix);
    return {id: id.startsWith('軍') ? id : '軍' + id, details};
  }

  function lines(text) {
    return text.split(/\r\n?|\n/u).map((line, index) => ({line: line.trim().replace(/^\ufeff/u, ''), number: index + 1}))
      .filter(({line}) => line);
  }

  function readVehicles(text, {normalizeId, excluded, heading, alias}) {
    const rows = [], issues = [], ignored = [], seen = new Set();
    let unit = '';
    for (const {line, number} of lines(text)) {
      const car = readVehicle(line, normalizeId);
      if (!car) {
        unit = heading(line);
        if (!unit) issues.push(`第 ${number} 行的排組或車號格式無法辨識。`);
        continue;
      }
      if (excluded(car.id)) {
        ignored.push(car.id);
        continue;
      }
      if (seen.has(car.id)) issues.push(`第 ${number} 行重複車號：${car.id}`);
      else if (car.details || !unit) issues.push(`第 ${number} 行 ${car.id}：${!unit ? '缺少排組' : '純車輛名單只接受車號'}。`);
      else rows.push({id: car.id, unit: alias(unit)});
      seen.add(car.id);
    }
    return {rows, issues, ignored, blocked: issues.length > 0, vehicleOnly: true};
  }

  function readCrewFields(details) {
    if (!details) return null;
    const inside = CrewAudit.bracketPositions(details);
    const markers = [...details.matchAll(crewLabel)].filter(marker => !inside(marker.index));
    if (markers.length) {
      if (markers[0].index !== 0 || new Set(markers.map(marker => marker[1])).size !== markers.length) return null;
      const fields = {};
      for (const [index, marker] of markers.entries()) {
        const name = details.slice(marker.index + marker[0].length, markers[index + 1]?.index)
          .replace(/[、，,\s]+$/u, '').trim();
        if (!name || CrewAudit.splitNames(name).separated) return null;
        fields[fieldKey[marker[1]]] = name;
      }
      return fields;
    }
    const {parts} = CrewAudit.splitNames(details, {onSpaces: true});
    return parts.length === 2 && parts.every(Boolean) ? {captain: parts[0], driver: parts[1]} : null;
  }

  function readCrew(text, normalizeId) {
    const edits = new Map(), issues = [], repeated = new Set();
    for (const {line, number} of lines(text)) {
      const car = readVehicle(line, normalizeId);
      if (!car) {
        issues.push(`第 ${number} 行：車號格式無法辨識。`);
        continue;
      }
      if (edits.has(car.id)) {
        repeated.add(car.id);
        issues.push(`第 ${number} 行重複車號：${car.id}。該車各行都會略過。`);
        continue;
      }
      const fields = readCrewFields(car.details);
      if (!fields) issues.push(`第 ${number} 行 ${car.id}：請填車長及駕駛，或明確標示單一欄位。`);
      edits.set(car.id, fields);
    }
    return {edits: new Map([...edits].filter(([id, fields]) => fields && !repeated.has(id))), issues};
  }

  function crewEdits(rows, {edits, issues}, acceptable) {
    const known = RosterChanges.index(rows);
    const valid = new Map(), warnings = [...issues];
    for (const [id, fields] of edits) {
      const car = known.get(id);
      if (!car) {
        warnings.push(`${id} 不在所選日期列管名單。`);
        continue;
      }
      const changed = Object.entries(fields).map(([field, value]) => [field, CrewDirectory.normalize(value)])
        .filter(([field, value]) => value !== car[field]);
      if (changed.some(([, value]) => value && !acceptable(value))) {
        warnings.push(`${id} 的姓名或分隔格式需核對。`);
        continue;
      }
      if (changed.length) valid.set(id, Object.fromEntries(changed));
    }
    return {edits: valid, issues: warnings};
  }

  function emptyCrew(car, status) {
    const {rule, ...fields} = car;
    return {...fields, status, captain: '', driver: '', task: '', note: '', checked: false};
  }

  return {readVehicles, readCrew, crewEdits, emptyCrew};
})();
