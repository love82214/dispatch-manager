'use strict';

let editingPerson = '';
let mergingPerson = '';
let personImportPlan;
let suggestedInput;
let suggestionPanel;
let suggestedPeople = [];

const personDate = new Intl.DateTimeFormat('zh-TW', {timeZone: 'Asia/Taipei'});
const directory = () => state.crewDirectory ?? [];

function renderPeople() {
  const entries = CrewDirectory.search(directory(), $('personSearch').value);
  $('personEntries').innerHTML = entries.map(entry => {
    const identity = esc(CrewDirectory.key(entry.name));
    const byDate = [...entry.uses].sort((a, b) => b.at - a.at);
    const useText = byDate.length ? `最近使用 ${personDate.format(byDate[0].at)}` : '尚無使用紀錄';
    return `<details class="catalog-entry"><summary>${esc(entry.name)}${entry.active ? '' : '・已停用'}</summary>
      <p class="notice">${esc(useText)}</p>
      ${byDate.length ? '<ul>' + byDate.map(use => `<li>${esc(use.id)}・${esc(personDate.format(use.at))}</li>`).join('') + '</ul>' : ''}
      ${entry.aliases?.length ? `<p class="notice">曾用姓名・${esc(entry.aliases.join('、'))}</p>` : ''}
      <div class="row">
        <button type="button" data-person-key="${identity}" data-person-action="edit">修改姓名</button>
        <button type="button" data-person-key="${identity}" data-person-action="toggle">${entry.active ? '停用' : '重新啟用'}</button>
        <button type="button" data-person-key="${identity}" data-person-action="merge" ${directory().length < 2 ? 'disabled' : ''}>合併姓名</button>
      </div>
    </details>`;
  }).join('') || '<p class="notice">沒有符合條件的人員。</p>';
}

async function changePeople(change) {
  return commitChange(draft => {
    const before = draft.crewDirectory ?? [];
    const after = change(before);
    if (!after || JSON.stringify(before) === JSON.stringify(after)) return null;
    draft.crewDirectory = after;
    return draft;
  }, {preserveStoredFields: true});
}

function cancelPersonEdit() {
  editingPerson = '';
  $('personNameInput').value = '';
  $('savePerson').textContent = '新增姓名';
  $('cancelPerson').hidden = true;
}

function showPersonMerge(source) {
  mergingPerson = CrewDirectory.key(source.name);
  $('personMergeMessage').textContent = `將「${source.name}」合併至所選姓名，派車紀錄中的文字會保留。`;
  const targets = directory().filter(entry => entry !== source);
  $('personMergeTarget').replaceChildren(...targets.map(entry => new Option(
    entry.name + (entry.active ? '' : '（已停用）'), CrewDirectory.key(entry.name))));
  $('personMerge').hidden = false;
  $('personMerge').open = true;
  $('personMergeTarget').focus();
}

function previewPeople(next, source) {
  if (!next) {
    $('personMessage').textContent = '檔案中的姓名指向多個已有項目，請先核對或合併後再匯入。';
    return;
  }
  const old = CrewDirectory.lookup(directory());
  const changed = next.filter(entry => JSON.stringify(old.get(CrewDirectory.key(entry.name))) !== JSON.stringify(entry));
  const added = changed.filter(entry => !old.has(CrewDirectory.key(entry.name))).length;
  personImportPlan = {next, revision: storedText};
  $('personImportSummary').textContent = `${source}・新增 ${added} 筆，更新 ${changed.length - added} 筆。`;
  $('personImportDetails').hidden = !changed.length;
  $('personImportDetails').open = false;
  $('personImportList').replaceChildren(...changed.map(entry => {
    const item = document.createElement('li');
    item.textContent = entry.name;
    return item;
  }));
  $('confirmPersonImport').disabled = !changed.length || !canWrite();
  $('personImportDialog').showModal();
}

function bindPeople() {
  const say = message => { $('personMessage').textContent = message; };
  $('personSettings').ontoggle = () => { if ($('personSettings').open) renderPeople(); };
  $('personSearch').oninput = renderPeople;
  $('cancelPerson').onclick = cancelPersonEdit;
  $('personForm').onsubmit = async event => {
    event.preventDefault();
    if (!canWrite()) return;
    const name = CrewDirectory.normalize($('personNameInput').value);
    if (!crewNameValidator()(name)) return say('請輸入可辨識的姓名。');
    const identity = CrewDirectory.key(name);
    const editing = editingPerson;
    if (await changePeople(entries => {
      const aliases = CrewDirectory.lookup(entries);
      const original = editing && aliases.get(editing);
      const duplicate = aliases.get(identity);
      if (duplicate && duplicate !== original) {
        say('已有同名或曾用姓名。可在字庫中核對、重新啟用或合併。');
        return null;
      }
      if (editing && !original) return null;
      return original ? entries.map(entry => entry === original ? CrewDirectory.combine({...entry, name}, entry) : entry)
        : [...entries, {name, active: true, uses: []}];
    })) {
      cancelPersonEdit();
      renderPeople();
      say('已儲存姓名。');
    }
  };
  $('personEntries').onclick = async event => {
    const button = event.target.closest('[data-person-action]');
    if (!button || !canWrite()) return;
    const {personKey, personAction} = button.dataset;
    const entry = CrewDirectory.lookup(directory()).get(personKey);
    if (!entry) return;
    if (personAction === 'edit') {
      editingPerson = personKey;
      $('personNameInput').value = entry.name;
      $('savePerson').textContent = '儲存姓名';
      $('cancelPerson').hidden = false;
      $('personNameInput').focus();
    } else if (personAction === 'merge') {
      showPersonMerge(entry);
    } else if (await changePeople(entries => entries.map(item => CrewDirectory.key(item.name) === personKey
      ? {...item, active: !item.active} : item))) {
      renderPeople();
      say(entry.active ? '已停用姓名。' : '已重新啟用姓名。');
    }
  };
  $('confirmPersonMerge').onclick = async () => {
    const lookup = CrewDirectory.lookup(directory());
    const source = lookup.get(mergingPerson), target = lookup.get($('personMergeTarget').value);
    if (!source || !target || source === target || !canWrite()) return;
    if (!confirm(`合併「${source.name}」至「${target.name}」？派車紀錄會保留原姓名。`)) return;
    if (await changePeople(entries => {
      const identities = CrewDirectory.lookup(entries);
      const old = identities.get(CrewDirectory.key(source.name)), keep = identities.get(CrewDirectory.key(target.name));
      return old && keep && old !== keep ? entries.filter(item => item !== old)
        .map(item => item === keep ? CrewDirectory.combine(item, old) : item) : null;
    })) {
      $('personMerge').hidden = true;
      cancelPersonEdit();
      renderPeople();
      say('已合併姓名及使用紀錄。');
    }
  };
  $('collectPeople').onclick = () => {
    if (!canWrite()) return;
    const fixed = [...crewSnapshot(state, 'fixed').values()].flat().filter(Boolean).map(name => ({name}));
    const dated = recordDates(state).flatMap(date => CrewDirectory.assignments(new Map(), crewSnapshot(state, date),
      Date.parse(date + 'T00:00:00+08:00')));
    previewPeople(CrewDirectory.learn(directory(), [...fixed, ...dated], crewNameValidator()), '固定名單與日期紀錄');
  };
  $('exportPeople').onclick = () => {
    if (storedText === undefined || storageProblem === 'recovery') return;
    download('人員字庫-' + dateNow() + '.json',
      JSON.stringify({format: CrewDirectory.format, entries: directory()}, null, 2), 'application/json');
  };
  $('importPeople').onclick = () => { if (canWrite()) $('peopleFile').click(); };
  $('peopleFile').onchange = async event => {
    const input = event.target;
    try {
      const file = input.files[0];
      if (!file || !canWrite()) return;
      const data = JSON.parse(await file.text());
      if (data?.format !== CrewDirectory.format ||
          !CrewDirectory.valid(data.entries, STATUS, id => valid(id) && !excluded(id))) {
        return say('人員字庫檔案格式不符。');
      }
      previewPeople(CrewDirectory.importEntries(directory(), data.entries), '本機字庫檔案');
    } catch {
      say('無法讀取人員字庫檔案。');
    } finally {
      input.value = '';
    }
  };
  $('confirmPersonImport').onclick = async () => {
    const plan = personImportPlan;
    if (!plan || !$('personImportDialog').open || !canWrite()) return;
    if (await changePeople(() => $('personImportDialog').open && plan === personImportPlan &&
      plan.revision === storedText ? plan.next : null)) {
      $('personImportDialog').close();
      renderPeople();
      say('已匯入人員字庫。');
    } else if ($('personImportDialog').open) {
      $('personImportSummary').textContent = storageMessages[storageProblem] ?? '資料已異動，請重新預覽。';
    }
  };
  $('personImportDialog').onclose = () => { if (!$('personImportDialog').open) personImportPlan = null; };
}

function hidePersonSuggestions() {
  if (suggestionPanel) suggestionPanel.hidden = true;
  suggestedInput = null;
  suggestedPeople = [];
}

function keepCrewFieldVisible(input) {
  const body = input.closest('dialog[open] .dialog-body');
  if (!body) return;
  const area = body.getBoundingClientRect();
  const field = input.getBoundingClientRect();
  const panel = input === suggestedInput && !suggestionPanel.hidden ? suggestionPanel.getBoundingClientRect() : field;
  const limit = Math.min(panel.bottom, field.top + area.height - 8);
  if (limit > area.bottom - 4) body.scrollTop += limit - area.bottom + 4;
  else if (field.top < area.top) body.scrollTop += field.top - area.top - 4;
}

function showPersonSuggestions(input) {
  hidePersonSuggestions();
  const id = input.closest('[data-crew-id]')?.dataset.crewId || idNorm($('eId').value);
  suggestedPeople = CrewDirectory.search(directory().filter(entry => entry.active), input.value, id).slice(0, 6);
  if (!suggestedPeople.length) return;
  const wrapper = input.closest('.input-action');
  suggestionPanel = wrapper.querySelector('.person-suggestions');
  if (!suggestionPanel) {
    suggestionPanel = document.createElement('div');
    suggestionPanel.className = 'person-suggestions';
    suggestionPanel.setAttribute('role', 'group');
    suggestionPanel.setAttribute('aria-label', '人員建議');
    wrapper.append(suggestionPanel);
  }
  suggestedInput = input;
  suggestionPanel.innerHTML = suggestedPeople.map((entry, index) =>
    `<button type="button" data-person-choice="${index}">${esc(entry.name)}${entry.uses.some(use => use.id === id)
      ? '<small>此車曾用</small>' : ''}</button>`).join('');
  suggestionPanel.hidden = false;
  keepCrewFieldVisible(input);
}

function bindPersonSuggestions() {
  document.addEventListener('focusin', event => {
    if (event.target.matches('[data-person-field]')) showPersonSuggestions(event.target);
    else if (!event.target.closest('.person-suggestions')) hidePersonSuggestions();
  });
  document.addEventListener('input', event => {
    if (event.target.matches('[data-person-field]') && event.target === document.activeElement) showPersonSuggestions(event.target);
  });
  document.addEventListener('mousedown', event => {
    if (event.target.closest('[data-person-choice]')) event.preventDefault();
  });
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-person-choice]');
    if (!button || !suggestedInput) return;
    const selected = suggestedPeople[Number(button.dataset.personChoice)];
    if (!selected) return;
    const input = suggestedInput;
    input.value = selected.name;
    input.focus();
    input.dispatchEvent(new Event('input', {bubbles: true}));
    hidePersonSuggestions();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && suggestedInput && !suggestionPanel?.hidden) {
      event.preventDefault();
      hidePersonSuggestions();
    }
  });
}

function hasCrewDraft() {
  return $('reviewDialog').open && Boolean(reviewRequest &&
    ($('crewText').value.trim() || reviewRequest.crewInput.size));
}

function initCrewWorkspace(request, rows) {
  request.crewBaseline = RosterChanges.index(rows);
  request.crewInput = new Map();
  request.crewPreview = null;
  $('crewMode').value = 'paste';
  $('crewText').value = '';
  $('crewTable').textContent = '';
  $('crewTableUnit').replaceChildren(new Option('全部排組', ''),
    ...request.units.map(unit => new Option(unit || '未填排組', 'unit:' + unit)));
  $('ignoreCrewIssues').checked = false;
}

function renderCrewTable() {
  const request = reviewRequest;
  if (!request) return;
  hidePersonSuggestions();
  const unit = $('crewTableUnit').value;
  const rows = rosterGroups([...request.crewBaseline.values()].filter(car =>
    !unit || unit === 'unit:' + unitName(car.unit))).flatMap(([, cars]) => cars);
  const cell = (car, field) => {
    const name = request.crewInput.get(car.id)?.[field] ?? car[field];
    const label = batchFields[field];
    return `<td><label class="sr-only" for="crew-${field}-${esc(car.id)}">${label} ${esc(car.id)}</label>
      <div class="input-action">
        <input id="crew-${field}-${esc(car.id)}" value="${esc(name)}" data-person-field="${field}" autocomplete="off" placeholder="未填">
        <button type="button" data-clear-person="${field}" aria-label="清除${label} ${esc(car.id)}">×</button>
      </div></td>`;
  };
  $('crewTable').innerHTML = rows.map(car => `<tr data-crew-id="${esc(car.id)}">
    <th scope="row">${esc(car.id)}<small>${esc(unitName(car.unit))}${normal(car) && CrewDirectory.fields.some(field =>
      !(request.crewInput.get(car.id)?.[field] ?? car[field])?.trim()) ? '・人員未填' : ''}</small></th>
    ${CrewDirectory.fields.map(field => cell(car, field)).join('')}
  </tr>`).join('');
}

function invalidateCrewPreview() {
  if (!reviewRequest) return;
  reviewRequest.crewPreview = null;
  $('ignoreCrewIssues').checked = false;
  showBatchPreview();
}

function previewCrewInput() {
  const request = reviewRequest;
  if (!request) return;
  const rows = batchRows(state, request);
  const source = $('crewMode').value === 'paste'
    ? RosterInput.readCrew($('crewText').value, idNorm)
    : {edits: request.crewInput, issues: []};
  request.crewPreview = RosterInput.crewEdits(rows, source, crewNameValidator());
  $('ignoreCrewIssues').checked = false;
  showBatchPreview();
  $('reviewCount').scrollIntoView({block: 'nearest'});
}

function bindCrewWorkspace() {
  $('crewMode').onchange = () => {
    if ($('crewMode').value === 'table') renderCrewTable();
    invalidateCrewPreview();
  };
  $('crewText').oninput = invalidateCrewPreview;
  $('crewTableUnit').onchange = renderCrewTable;
  $('crewTable').oninput = event => {
    const field = event.target.dataset.personField;
    const row = event.target.closest('[data-crew-id]');
    if (!field || !row || !reviewRequest) return;
    const {crewId: id} = row.dataset;
    const original = reviewRequest.crewBaseline.get(id);
    if (!original) return;
    const edits = {...reviewRequest.crewInput.get(id)};
    if (event.target.value === original[field]) delete edits[field];
    else edits[field] = event.target.value;
    if (Object.keys(edits).length) reviewRequest.crewInput.set(id, edits);
    else reviewRequest.crewInput.delete(id);
    const missing = normal(original) && CrewDirectory.fields.some(key => !(edits[key] ?? original[key])?.trim());
    row.querySelector('th small').textContent = unitName(original.unit) + (missing ? '・人員未填' : '');
    invalidateCrewPreview();
  };
  $('crewTable').onclick = event => {
    const field = event.target.closest('[data-clear-person]')?.dataset.clearPerson;
    if (!field) return;
    const input = event.target.closest('tr').querySelector(`[data-person-field="${field}"]`);
    input.value = '';
    input.dispatchEvent(new Event('input', {bubbles: true}));
    hidePersonSuggestions();
  };
  $('previewCrew').onclick = previewCrewInput;
  $('reviseCrew').onclick = () => {
    invalidateCrewPreview();
    ($('crewMode').value === 'paste' ? $('crewText') : $('crewTableUnit')).focus();
  };
}
