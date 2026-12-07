"""Daily rosters, atomic personnel learning and integrated bulk entry."""
import json

from playwright.sync_api import expect

from tests.browser_support import (
    DENY_WRITES, ENGINE, FIXTURE, FIXTURE_TEXT, KEY, NOW, TODAY, TOMORROW, VERSION, YESTERDAY, BrowserCase,
    assert_stats, get_download, hold_write_lock, navigate, open_copy, open_details, persisted, restore,
    stored_text, wait_cache, wait_for_writes, warn,
)
from tests.test_operations import ALPHA, BRAVO, CHARLIE, DELTA, ECHO, FOXTROT, ROWS, car, clipboard, commit_batch, start_batch
from tests.test_roster import CAPTURE_CLIPBOARD, apply_import, show_import


def payload(value):
    return json.dumps(value, ensure_ascii=False)


def accepted(page, selector):
    page.once('dialog', lambda dialog: dialog.accept())
    page.locator(selector).click()


def people_settings(page):
    navigate(page, 'settings')
    open_details(page, 'baseSettings', 'personSettings')
    return page.locator('#personEntries')


def vehicle_import(page, source):
    navigate(page, 'dispatch')
    open_details(page, 'importPanel')
    page.locator('#importKind').select_option('vehicles')
    page.locator('#source').fill(source)
    page.locator('#parse').click()


def person_file(page, contents):
    page.locator('#peopleFile').set_input_files(
        {'name': 'synthetic-people.json', 'mimeType': 'application/json', 'buffer': contents})


def record(page):
    return persisted(page)['rows']


def directory(page):
    return {entry['name']: entry for entry in persisted(page).get('crewDirectory', [])}


def quick_crew(page, text=None):
    navigate(page, 'dispatch')
    page.locator('#openQuickCrew').click()
    expect(page.locator('#batchOperation')).to_have_value('assign')
    if text is not None:
        page.locator('#crewText').fill(text)
        page.locator('#previewCrew').click()


class DailyRoster(BrowserCase):
    def test_blank_roster_preserves_vehicles_and_other_data_after_confirmation(self):
        fixed = dict(ALPHA, checked=False, status='待命', rule={'mon': '虛構固定週一', 'week': '虛構固定週中'})
        current = dict(fixed, checked=True, vehicleType={'code': 'K', 'name': '消防車'}, note='虛構今日備註')
        book = [{'name': '虛構保留人員', 'active': True, 'uses': []}]
        original = dict(FIXTURE, base=[fixed], rows=[current], crewDirectory=book)
        raw = payload(original)
        with self.app(seed=raw, width=320) as (page, _):
            navigate(page, 'dispatch')
            page.locator('#createDailyRoster').click()
            expect(page.locator('#fixedDate')).to_have_value(TODAY)
            expect(page.locator('#blankRosterSource')).to_have_value('current')
            expect(page.locator('#fixedDateNotice')).to_contain_text('此日期已有紀錄')
            expect(page.locator('#fixedDateNotice')).to_contain_text('全部設定為正常派車')
            expect(page.locator('#fixedDateDiff')).to_contain_text('虛構今日備註 → 空白')
            page.once('dialog', lambda dialog: dialog.dismiss())
            page.locator('#confirmApplyFixed').click()
            self.assertEqual(stored_text(page), raw)
            accepted(page, '#confirmApplyFixed')
            expect(page.locator('#fixedApplyDialog')).to_be_hidden()
            result = persisted(page)
            destination = dict(current, captain='', driver='', task='', note='', status='正常派車', checked=False)
            del destination['rule']
            self.assertEqual(result, dict(original, rows=[destination]))
            expect(page.locator('#list')).to_contain_text('尚未完成編組')
            expect(page.locator('#list [data-check]')).not_to_be_checked()

    def test_no_record_blank_roster_can_keep_status_and_never_adopts_fixed_rules(self):
        original = dict(FIXTURE, base=[dict(BRAVO, checked=False, rule={'mon': '虛構週一人員', 'week': '虛構週中人員'})])
        with self.app(seed=payload(original)) as (page, _):
            page.locator('#workDate').fill(TOMORROW)
            navigate(page, 'dispatch')
            page.locator('#createDailyRoster').click()
            expect(page.locator('#blankRosterSource')).to_have_value('fixed')
            page.locator('#blankRosterStatus').select_option('keep')
            expect(page.locator('#fixedDateNotice')).to_contain_text('保留來源派遣狀態')
            page.locator('#confirmApplyFixed').click()
            expect(page.locator('#fixedApplyDialog')).to_be_hidden()
            result = persisted(page)
            expected = dict(BRAVO, captain='', driver='', task='', note='', checked=False)
            self.assertEqual(result, dict(original, history={**original['history'], TOMORROW: [expected]}))

    def test_fixed_and_previous_day_are_explicit_sources(self):
        fixed = dict(ALPHA, checked=False, rule={'mon': '虛構週一班長', 'week': '虛構週中班長'})
        prior = dict(ECHO, checked=True, note='虛構昨班備註')
        original = dict(FIXTURE, base=[fixed], history={YESTERDAY: [prior]})
        with self.app(seed=payload(original)) as (page, _):
            navigate(page, 'dispatch')
            page.locator('#createDailyRoster').click()
            page.locator('#dailyRosterMode').select_option('previous')
            expect(page.locator('#fixedDateDiff')).to_contain_text(YESTERDAY)
            accepted(page, '#confirmApplyFixed')
            expect(page.locator('#fixedApplyDialog')).to_be_hidden()
            self.assertEqual(record(page), [dict(prior, checked=False)])
            page.locator('#createDailyRoster').click()
            page.locator('#dailyRosterMode').select_option('fixed')
            expect(page.locator('#fixedDateNotice')).to_contain_text('固定人員規則')
            expect(page.locator('#fixedDateDiff')).to_contain_text('移除車輛 1 輛')
            accepted(page, '#confirmApplyFixed')
            expect(page.locator('#fixedApplyDialog')).to_be_hidden()
            self.assertEqual(record(page), [dict(fixed, captain='虛構週中班長')])
            self.assertEqual(persisted(page)['base'], [fixed])
            self.assertEqual(persisted(page)['history'], original['history'])

    def test_pure_vehicle_list_uses_only_pasted_vehicles_on_unsaved_day(self):
        fixed = dict(ALPHA, checked=False, vehicleType={'code': 'K', 'name': '消防車'})
        original = dict(FIXTURE, base=[fixed, BRAVO])
        with self.app(seed=payload(original)) as (page, _):
            page.locator('#workDate').fill(TOMORROW)
            navigate(page, 'dispatch')
            page.locator('#createDailyRoster').click()
            page.locator('#openVehicleImport').click()
            expect(page.locator('#importKind')).to_have_value('vehicles')
            page.locator('#source').fill('特\n１－００３０１\n排組：虛構測試組\nＤ２－００３９１\n軍9-00392')
            page.locator('#parse').click()
            expect(page.locator('#parseResult')).to_contain_text('辨識 2 輛｜排除軍9 1 輛')
            expect(page.locator('#parseResult')).to_contain_text('特：1 輛')
            expect(page.locator('#importMode')).to_have_value('merge')
            expect(page.locator('#importMode option[value=today]')).to_be_disabled()
            expect(page.locator('#importCheckPolicy')).to_be_hidden()
            apply_import(page)
            result = persisted(page)
            rows = result['history'][TOMORROW]
            self.assertEqual([row['id'] for row in rows], [ALPHA['id'], '軍D2-00391'])
            self.assertEqual(rows[0], car(ALPHA['id'], '特', captain='', driver='', note='',
                                          vehicleType=fixed['vehicleType']))
            self.assertEqual(result['base'], original['base'])
            self.assertEqual(result['rows'], original['rows'])
            self.assertNotIn('crewDirectory', result)

    def test_pure_reclassification_keeps_existing_assignment_and_rejects_duplicates(self):
        original = dict(FIXTURE, rows=[ALPHA, BRAVO])
        with self.app(seed=payload(original)) as (page, _):
            vehicle_import(page, '特\n軍1-00301\n保\n1-00301')
            expect(page.locator('#apply')).to_be_disabled()
            expect(page.locator('#importWarning')).to_contain_text('重複車號')
            vehicle_import(page, '特\n軍1-00301 模擬誤貼欄位')
            expect(page.locator('#apply')).to_be_disabled()
            self.assertEqual(persisted(page), original)
            vehicle_import(page, '特\n軍1-00301')
            expect(page.locator('#importDiff')).to_contain_text('保 → 特')
            apply_import(page)
            self.assertEqual(persisted(page), dict(original, rows=[dict(ALPHA, unit='特'), BRAVO]))

    def test_queued_creation_closing_preview_does_not_write(self):
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            navigate(page, 'dispatch')
            page.locator('#createDailyRoster').click()
            with hold_write_lock(page):
                accepted(page, '#confirmApplyFixed')
                wait_for_writes(page, 1)
                page.locator('#fixedApplyDialog button[type=submit]').click()
            page.evaluate('key => navigator.locks.request(key, () => {})', KEY)
            self.assertEqual(stored_text(page), FIXTURE_TEXT)


class PersonnelDirectory(BrowserCase):
    def test_editor_only_learns_on_success_and_suggests_from_one_character_offline(self):
        with self.app(seed=FIXTURE_TEXT, init=DENY_WRITES) as (page, _):
            wait_cache(page, VERSION)
            self.server.reachable = False
            navigate(page, 'dispatch')
            edit = page.locator('[data-edit]')
            edit.click()
            page.locator('#eCaptain').fill('虛構林取消')
            page.locator('#closeEditor').click()
            edit.click()
            page.locator('#eCaptain').fill(' 虛構林甲 ')
            page.locator('#eDriver').fill('虛構林乙')
            page.locator('#editForm footer button').click()
            warn(page, '本機儲存失敗')
            self.assertEqual(stored_text(page), FIXTURE_TEXT)
            self.assertEqual(directory(page), {})
            page.evaluate('window.rejectWrites = false')
            page.locator('#editForm footer button').click()
            expect(page.locator('#editor')).to_be_hidden()
            self.assertEqual(set(directory(page)), {'虛構林甲', '虛構林乙'})
            self.assertEqual(record(page)[0]['captain'], '虛構林甲')
            page.reload()
            navigate(page, 'dispatch')
            edit.click()
            page.locator('#eDriver').fill('林')
            suggestions = page.locator('#eDriver + button + .person-suggestions')
            expect(suggestions.locator('button')).to_have_count(2)
            suggestions.locator('button', has_text='虛構林甲').click()
            expect(page.locator('#eDriver')).to_have_value('虛構林甲')
            page.locator('#closeEditor').click()
            self.assertEqual(record(page)[0]['driver'], '虛構林乙')
            page.locator('#workDate').fill(TOMORROW)
            page.locator('[data-edit]').click()
            page.locator('#eCaptain').fill('甲')
            expect(page.locator('.person-suggestions:visible')).to_contain_text('虛構林甲')

    def test_recent_same_vehicle_sorts_before_global_and_filters_inactive_entries(self):
        entries = [
            {'name': '虛構同車甲', 'active': True, 'uses': [{'id': ALPHA['id'], 'at': 1000}]},
            {'name': '虛構最近乙', 'active': True, 'uses': [{'id': BRAVO['id'], 'at': 3000}]},
            {'name': '虛構停用人員', 'active': False, 'uses': [{'id': ALPHA['id'], 'at': 5000}]},
        ]
        with self.app(seed=payload(dict(FIXTURE, rows=[ALPHA, BRAVO], crewDirectory=entries))) as (page, _):
            navigate(page, 'dispatch')
            page.locator(f'[data-edit="{ALPHA["id"]}"]').click()
            page.locator('#eCaptain').fill('虛構')
            names = page.locator('.person-suggestions:visible button')
            expect(names).to_have_count(2)
            expect(names.first).to_contain_text('虛構同車甲')
            page.locator('#eCaptain').fill('')
            expect(names.first).to_contain_text('此車曾用')
            page.locator('#closeEditor').click()
            page.locator(f'[data-edit="{BRAVO["id"]}"]').click()
            page.locator('#eCaptain').fill('最近')
            expect(names).to_have_text(['虛構最近乙此車曾用'])

    def test_setting_rename_merge_toggle_and_duplicate_protection_keep_rosters(self):
        raw = payload(dict(FIXTURE, rows=[ALPHA]))
        with self.app(seed=raw) as (page, _):
            entries = people_settings(page)
            field = page.locator('#personNameInput')
            for value in (' 未指定 ', '待確認', '（待確認）', '停用', '虛構日期(只27', '虛構副手）'):
                field.fill(value)
                page.locator('#savePerson').click()
                expect(page.locator('#personMessage')).to_contain_text('可辨識的姓名')
            self.assertEqual(stored_text(page), raw)
            for name in (' 虛構測試甲 ', '虛構測試乙'):
                field.fill(name)
                page.locator('#savePerson').click()
                expect(field).to_have_value('')
            field.fill('虛構測試甲')
            page.locator('#savePerson').click()
            expect(page.locator('#personMessage')).to_contain_text('已有同名')
            a = entries.locator('details', has_text='虛構測試甲')
            a.locator('summary').click()
            a.get_by_text('修改姓名', exact=True).click()
            field.fill('虛構測試別名')
            page.locator('#savePerson').click()
            a = entries.locator('details', has_text='虛構測試別名')
            a.locator('summary').click()
            a.get_by_text('停用', exact=True).click()
            expect(page.locator('#personMessage')).to_have_text('已停用姓名。')
            self.assertFalse(directory(page)['虛構測試別名']['active'])
            a.locator('summary').click()
            a.get_by_text('重新啟用', exact=True).click()
            expect(page.locator('#personMessage')).to_have_text('已重新啟用姓名。')
            a.locator('summary').click()
            a.get_by_text('合併姓名', exact=True).click()
            page.locator('#personMergeTarget').select_option(label='虛構測試乙')
            accepted(page, '#confirmPersonMerge')
            expect(page.locator('#personMessage')).to_contain_text('已合併')
            self.assertEqual(directory(page)['虛構測試乙']['aliases'], ['虛構測試別名', '虛構測試甲'])
            page.locator('#personSearch').fill('別名')
            expect(entries.locator('summary')).to_have_text(['虛構測試乙'])
            saved = persisted(page)
            self.assertEqual({key: saved[key] for key in FIXTURE}, dict(FIXTURE, rows=[ALPHA]))

    def test_existing_people_preview_directory_transfer_and_full_backup(self):
        fixed = dict(ALPHA, captain='虛構固定人員（代理）', driver='待確認',
                     rule={'mon': '虛構週一人員', 'week': '虛構日期(只27'})
        original = dict(FIXTURE, base=[fixed], rows=[BRAVO])
        with self.app(seed=payload(original)) as (page, _):
            people_settings(page)
            page.locator('#collectPeople').click()
            expect(page.locator('#personImportSummary')).to_contain_text('新增')
            expect(page.locator('#personImportList')).to_contain_text('虛構固定人員（代理）')
            expect(page.locator('#personImportList')).to_contain_text('虛構週一人員')
            expect(page.locator('#personImportList')).not_to_contain_text('待確認')
            expect(page.locator('#personImportList')).not_to_contain_text('只27')
            self.assertEqual(persisted(page), original)
            page.locator('#confirmPersonImport').click()
            expect(page.locator('#personImportDialog')).to_be_hidden()
            book = get_download(page, '#exportPeople')[1]
            open_details(page, 'safetySettings')
            backup = get_download(page, '#backup')[1]
            expected = persisted(page)
            self.assertEqual(json.loads(book)['entries'], expected['crewDirectory'])
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            people_settings(page)
            person_file(page, book.replace(b'dispatch-crew-directory-v1', b'wrong-format'))
            expect(page.locator('#personMessage')).to_contain_text('格式不符')
            person_file(page, book)
            expect(page.locator('#personImportSummary')).to_contain_text('本機字庫檔案')
            page.locator('#confirmPersonImport').click()
            expect(page.locator('#personImportDialog')).to_be_hidden()
            self.assertEqual(persisted(page)['crewDirectory'], expected['crewDirectory'])
            self.assertEqual(record(page), FIXTURE['rows'])
            restore(page, backup, accept=True)
            restored = persisted(page)
            # Legacy backup restore may also retain the previously learned task catalogue.
            restored.pop('taskCatalogue', None)
            self.assertEqual(restored, expected)
            restore(page, FIXTURE_TEXT.encode(), accept=True)
            restored = persisted(page)
            restored.pop('taskCatalogue', None)
            self.assertEqual(restored, dict(FIXTURE, crewDirectory=expected['crewDirectory']))


class IntegratedBatch(BrowserCase):
    def test_disabled_status_plain_import_and_full_backup_stay_distinct_from_other_statuses(self):
        original = dict(FIXTURE, rows=[ALPHA, BRAVO, FOXTROT])
        with self.app(seed=payload(original)) as (page, _):
            show_import(page, f'保\n{ALPHA["id"]}（停用）')
            expect(page.locator('#importDiff')).to_contain_text('正常派車 → 停用')
            apply_import(page)
            saved = persisted(page)
            self.assertEqual(saved['rows'], [dict(ALPHA, status='停用'), BRAVO, FOXTROT])
            navigate(page, 'settings')
            open_details(page, 'safetySettings')
            backup = get_download(page, '#backup')[1]
        with self.app(seed=payload(original)) as (page, _):
            restore(page, backup, accept=True)
            expect(page.locator('#storageBanner')).to_be_hidden()
            self.assertEqual(persisted(page), saved)

    def test_status_picker_search_type_group_selection_and_disabled_reporting(self):
        original = dict(FIXTURE, rows=ROWS, taskCatalogue=[{'name': '停用', 'active': True}])
        with self.app(seed=payload(original)) as (page, _):
            expect(page.locator('#storageBanner')).to_be_hidden()
            navigate(page, 'dispatch')
            start_batch(page, operation='status', scope='vehicles')
            expect(page.locator('#confirmReview')).to_be_disabled()
            page.locator('#batchStatus').select_option('停用')
            page.locator('#batchVehicleGroup').select_option('unit:保')
            page.locator('#batchVehicleType').select_option('2')
            expect(page.locator('#batchChoices [data-batch-vehicle]')).to_have_count(2)
            page.locator('#selectBatchVehicles').click()
            expect(page.locator('#batchSelectedCount')).to_contain_text('已選 2 輛')
            page.locator('#clearBatchVehicles').click()
            expect(page.locator('#batchSelectedCount')).to_contain_text('已選 0 輛')
            page.locator('#batchVehicleSearch').fill('２－００３０３')
            expect(page.locator('#batchChoices [data-batch-vehicle]')).to_have_count(1)
            page.locator('#batchChoices [data-batch-vehicle]').check()
            expect(page.locator('#reviewCount')).to_contain_text('異動後須重新核對 1 輛')
            expect(page.locator('#batchDiff')).to_contain_text('正常派車 → 停用')
            commit_batch(page)
            next_rows = [ALPHA, BRAVO, dict(CHARLIE, status='停用', checked=False), *ROWS[3:]]
            self.assertEqual(persisted(page), dict(original, rows=next_rows))
            open_details(page, 'filterPanel')
            page.locator('#statusFilter').select_option('停用')
            expect(page.locator('#list [data-car]')).to_have_count(1)
            navigate(page, 'overview')
            expect(page.locator('#metrics')).to_contain_text('3應派')
            expect(page.locator('#metrics')).to_contain_text('1已派')
            navigate(page, 'statistics')
            assert_stats(page, 6)
            page.locator('#statMode').select_option('disabled')
            assert_stats(page, 1)
            navigate(page, 'records')
            plain = get_download(page, '#export')[1].decode('utf-8-sig')
            archive = get_download(page, '#exportFull')[1].decode('utf-8-sig')
            self.assertIn('停用：1輛', plain)
            self.assertIn('"status":"停用"', archive)
            navigate(page, 'dispatch')
            page.locator('#undoReview').click()
            expect(page.locator('#reviewUndo')).to_be_hidden()
            self.assertEqual(persisted(page), original)
            show_import(page, archive)
            apply_import(page)
            self.assertEqual(record(page), next_rows)
            start_batch(page, operation='normal', scope='filtered')
            commit_batch(page)
            self.assertEqual(record(page)[2], dict(CHARLIE, checked=False))

    def test_set_and_clear_task_resets_only_changed_vehicles(self):
        original = dict(FIXTURE, rows=[ALPHA, CHARLIE, ECHO])
        with self.app(seed=payload(original)) as (page, _):
            navigate(page, 'dispatch')
            start_batch(page, operation='task', scope='vehicles')
            page.locator('#batchTask').select_option('task:虛構支援任務')
            page.locator('#selectBatchVehicles').click()
            expect(page.locator('#batchSelectedCount')).to_contain_text('已選 3 輛')
            expect(page.locator('#reviewCount')).to_contain_text('將異動 1 輛')
            commit_batch(page)
            self.assertEqual(record(page), [ALPHA, dict(CHARLIE, task='虛構支援任務', checked=False), ECHO])
            start_batch(page, operation='task', scope='vehicles')
            page.locator('#batchTask').select_option('clear')
            page.locator('#batchChoices').get_by_label(ALPHA['id']).check()
            commit_batch(page)
            self.assertEqual(record(page)[0], dict(ALPHA, task='', checked=False))
            page.locator('#undoReview').click()
            expect(page.locator('#reviewUndo')).to_be_hidden()
            self.assertEqual(record(page)[0], ALPHA)

    def test_pasted_crew_matches_fullwidth_ids_and_requires_explicit_issue_skip(self):
        alternate = car('軍G7-00309', '特', checked=True, status='待命')
        original = dict(FIXTURE, rows=[ALPHA, BRAVO, CHARLIE, DELTA, alternate])
        text = ('１－００３０１ 虛構新甲\t虛構新乙\n'
                '軍Ｇ７ － ００３０９ 駕駛：虛構改駕\n'
                '3-00302 虛構重複甲、虛構重複乙\n軍3-00302 車長：虛構重複乙\n'
                '2-00303 虛構缺少人員\n'
                '2-00304 車長：虛構未明甲、虛構未明乙\n'
                'T-00388 虛構未知甲、虛構未知乙')
        with self.app(seed=payload(original)) as (page, _):
            quick_crew(page, text)
            expect(page.locator('#batchDiff')).to_contain_text('重複車號')
            expect(page.locator('#batchDiff')).to_contain_text('不在所選日期列管')
            expect(page.locator('#batchDiff')).to_contain_text('明確標示單一欄位')
            expect(page.locator('#batchDiff')).to_contain_text('虛構甲（副班長） → 虛構新甲')
            expect(page.locator('#batchDiff')).to_contain_text('軍G7-00309・特')
            expect(page.locator('#confirmReview')).to_be_disabled()
            page.locator('#ignoreCrewIssues').check()
            expect(page.locator('#reviewCount')).to_contain_text('將異動 2 輛')
            commit_batch(page)
            self.assertEqual(record(page), [dict(ALPHA, captain='虛構新甲', driver='虛構新乙', checked=False),
                             BRAVO, CHARLIE, DELTA, dict(alternate, driver='虛構改駕', checked=False)])
            self.assertEqual(persisted(page)['base'], original['base'])
            self.assertEqual(persisted(page)['history'], original['history'])
            self.assertEqual(set(directory(page)), {'虛構新甲', '虛構新乙', '虛構改駕'})
            page.locator('#undoReview').click()
            expect(page.locator('#reviewUndo')).to_be_hidden()
            self.assertEqual(record(page), original['rows'])
            self.assertEqual(set(directory(page)), {'虛構新甲', '虛構新乙', '虛構改駕'})

    def test_table_group_switch_suggestions_and_clear_commit_together(self):
        entry = {'name': '虛構表格人員', 'active': True, 'uses': []}
        original = dict(FIXTURE, rows=ROWS, crewDirectory=[entry])
        with self.app(seed=payload(original), width=320) as (page, _):
            quick_crew(page)
            page.locator('#crewMode').select_option('table')
            page.locator('#crewTableUnit').select_option('unit:保')
            page.get_by_label(f'車長 {ALPHA["id"]}', exact=True).fill('表')
            page.locator('.person-suggestions:visible button').filter(has_text=entry['name']).click()
            page.get_by_role('button', name=f'清除駕駛 {ALPHA["id"]}').click()
            expect(page.locator(f'[data-crew-id="{ALPHA["id"]}"]')).to_contain_text('人員未填')
            page.locator('#crewTableUnit').select_option('unit:補')
            page.get_by_label(f'駕駛 {ECHO["id"]}', exact=True).fill('虛構表格駕駛')
            page.locator('#crewTableUnit').select_option('unit:保')
            expect(page.get_by_label(f'車長 {ALPHA["id"]}', exact=True)).to_have_value(entry['name'])
            page.locator('#previewCrew').click()
            expect(page.locator('#reviewCount')).to_contain_text('將異動 2 輛')
            expect(page.locator('#batchDiff')).to_contain_text('虛構駕駛 → 未填')
            self.assertEqual(persisted(page), original)
            commit_batch(page)
            self.assertEqual(record(page), [dict(ALPHA, captain=entry['name'], driver='', checked=False),
                             *ROWS[1:4], dict(ECHO, driver='虛構表格駕駛'), FOXTROT])
            self.assertEqual(set(directory(page)), {entry['name'], '虛構表格駕駛'})

    def test_crew_draft_blocks_date_change_and_reload_until_saved_or_discarded(self):
        text = '軍T-00000 車長：虛構跨日編組'
        with self.app(seed=FIXTURE_TEXT, time=NOW.replace(hour=23, minute=58), ticking=True) as (page, _):
            quick_crew(page, text)
            self.assertFalse(page.evaluate('safeToUpdate()'))
            page.once('dialog', lambda dialog: dialog.dismiss())
            page.evaluate('date => chooseDate(date)', YESTERDAY)
            expect(page.locator('#workDate')).to_have_value(TODAY)
            expect(page.locator('#crewText')).to_have_value(text)
            page.clock.fast_forward(125000)
            expect(page.locator('#batchError')).to_contain_text(f'草稿仍保留在 {TODAY}')
            page.once('dialog', lambda dialog: dialog.dismiss())
            page.locator('#cancelReview').click()
            expect(page.locator('#crewText')).to_have_value(text)
            self.assertEqual(stored_text(page), FIXTURE_TEXT)
            accepted(page, '#confirmReview')
            expect(page.locator('#reviewDialog')).to_be_hidden()
            self.assertEqual(record(page)[0]['captain'], '虛構跨日編組')
            self.assertNotIn(TOMORROW, persisted(page)['history'])
            page.clock.fast_forward(1100)
            expect(page.locator('#workDate')).to_have_value(TOMORROW)

    def test_failed_save_preserves_draft_and_directory_then_can_retry(self):
        with self.app(seed=FIXTURE_TEXT, init=DENY_WRITES) as (page, _):
            text = '軍T-00000 駕駛：虛構重試人員'
            quick_crew(page, text)
            page.locator('#confirmReview').click()
            expect(page.locator('#batchError')).to_contain_text('本機儲存失敗')
            expect(page.locator('#crewText')).to_have_value(text)
            self.assertEqual(stored_text(page), FIXTURE_TEXT)
            page.evaluate('window.rejectWrites = false')
            commit_batch(page)
            self.assertIn('虛構重試人員', directory(page))

    def test_concurrent_write_blocks_queued_crew_and_directory_update(self):
        with self.app(seed=FIXTURE_TEXT) as (page, context):
            text = '軍T-00000 車長：虛構分頁草稿'
            quick_crew(page, text)
            other = context.new_page()
            other.clock.set_fixed_time(NOW)
            other.goto(self.server.url)
            navigate(other, 'dispatch')
            with hold_write_lock(page):
                other.locator('[data-check]').click()
                wait_for_writes(page, 1)
                page.locator('#confirmReview').click()
                wait_for_writes(page, 2)
            expect(page.locator('#batchError')).to_contain_text('另一個分頁已變更')
            expect(page.locator('#crewText')).to_have_value(text)
            self.assertEqual(directory(other), {})
            self.assertEqual(record(other)[0], dict(FIXTURE['rows'][0], checked=False))

    def test_short_mobile_viewport_keeps_quick_crew_confirmation_reachable(self):
        people = [{'name': f'虛構鍵盤人員{index}', 'active': True, 'uses': []} for index in range(6)]
        for width in (320, 390, 430, 768):
            source = dict(FIXTURE, rows=ROWS, crewDirectory=people)
            with self.subTest(width=width), self.app(seed=payload(source), width=width) as (page, context):
                if width == 390 and ENGINE == 'chromium':
                    context.new_cdp_session(page).send('Emulation.setSafeAreaInsetsOverride', {
                        'insets': {'top': 47, 'bottom': 34, 'left': 0, 'right': 0}
                    })
                navigate(page, 'settings')
                open_details(page, 'displaySettings')
                page.locator('#theme').select_option('dark')
                page.locator('#fontSize').select_option('large')
                quick_crew(page)
                page.locator('#crewMode').select_option('table')
                field = page.get_by_label(f'車長 {ALPHA["id"]}', exact=True)
                field.fill('鍵')
                page.set_viewport_size({'width': width, 'height': 390})
                expect(field).to_be_in_viewport()
                expect(page.locator('.person-suggestions:visible button').first).to_be_in_viewport()
                expect(page.locator('#cancelReview')).to_be_in_viewport()
                expect(page.locator('#confirmReview')).to_be_in_viewport()
                expect(page.locator('#dispatchShortcuts')).to_be_hidden()
                self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'))

    def test_copy_menu_defaults_to_two_primary_actions_and_retains_all_outputs(self):
        with self.app(seed=payload(dict(FIXTURE, rows=ROWS)), init=CAPTURE_CLIPBOARD, width=320) as (page, _):
            navigate(page, 'records')
            open_copy(page)
            expect(page.locator('#copyOptions button')).to_have_text(['派車確認表', '各排組車輛統計'])
            expect(page.locator('#copyOtherActions')).to_be_hidden()
            self.assertIn('派車確認表', clipboard(page, '#copy'))
            open_copy(page)
            self.assertIn('車輛統計表', clipboard(page, '#copyGroupStats'))
            open_copy(page)
            open_details(page, 'copyMore')
            expect(page.locator('#copyOtherActions button')).to_have_text([
                '複製未確認名單', '複製不派名單', '複製任務分類摘要', '複製目前篩選結果', '匯出文字檔'
            ])
            exported = get_download(page, '[data-export-report]')
            self.assertTrue(exported[0].endswith('.txt'))
            self.assertIn('派車確認表', exported[1].decode('utf-8-sig'))


# Google transport is mocked; the test exercises the actual dialog and local writer.
SHEETS_MOCK = """
window.sheetsMock = {posts:0, captain:'虛構雲端車長', driver:'虛構雲端駕駛', task:'虛構雲端任務', stopped:false, forbidden:false, wrongDate:false};
window.google = {accounts:{oauth2:{
  initTokenClient: options => ({requestAccessToken:()=>options.callback({access_token:'synthetic-test-token',expires_in:3600})}),
  hasGrantedAllScopes:()=>true, revoke:(_token, callback)=>callback()
}}};
const originalFetch = window.fetch.bind(window);
window.fetch = async (url, opts={}) => {
  if (!String(url).startsWith('https://sheets.googleapis.com/')) return originalFetch(url,opts);
  const x=window.sheetsMock;
  if (opts.method==='POST') {
    x.posts++;
    if(x.forbidden) return {ok:false,status:403};
    for(const r of JSON.parse(opts.body).requests){
      const patch=r.updateCells, col=patch.start.columnIndex, cell=patch.rows[0].values[0];
      if(patch.start.rowIndex!==24 || patch.start.sheetId!==0) throw Error('Unexpected mock write location');
      if(col===0) x.stopped=cell.userEnteredValue?.stringValue==='停用';
      else if(col===2) x.captain=cell.userEnteredValue?.stringValue??'';
      else if(col===3) x.driver=cell.userEnteredValue?.stringValue??'';
      else if(col===4) x.task=cell.userEnteredValue?.stringValue??'';
      else throw Error('Unexpected mock write column');
    }
    return {ok:true,json:async()=>({})};
  }
  const cell=(formattedValue, rgbColor)=>({formattedValue,...(rgbColor?{effectiveFormat:{backgroundColorStyle:{rgbColor}}}:{})});
  const date=x.wrongDate?'2000-01-01':'__TODAY__';
  const header=['停用','車號','車長','駕駛','任務'];
  return {ok:true,json:async()=>({sheets:[{properties:{sheetId:0,title:'工作表1'},data:[{startRow:21,startColumn:0,rowData:[
    {values:[cell(date+' 派車測試')]},{values:[]},{values:[...header,...header].map(s=>cell(s))},
    {values:[cell(x.stopped?'停用':'',x.stopped?{red:1,green:0,blue:0}:{red:1,green:1,blue:1}),cell('軍T-00000'),cell(x.captain),cell(x.driver),cell(x.task)]}
  ]}]}]})};
};
""".replace('__TODAY__', TODAY)


class SheetsIntegration(BrowserCase):
    def connect(self, page, mode='readonly'):
        navigate(page, 'dispatch')
        page.locator('#openSheets').click()
        page.locator('#sheetsClient').fill('123456-synthetic.apps.googleusercontent.com')
        page.locator('#sheetsFile').fill('synthetic-sheet-test')
        page.locator('#sheetsMode').select_option(mode)
        page.locator('#sheetsLoad').click()
        page.locator('#sheetsAuthorize').click()
        expect(page.locator('#sheetsMessage')).to_contain_text('Google 授權成功')
        page.locator('#sheetsRead').click()

    def test_read_only_pull_changes_only_selected_date(self):
        with self.app(seed=FIXTURE_TEXT, init=SHEETS_MOCK, width=320) as (page, _):
            self.connect(page)
            expect(page.locator('#sheetsSummary')).to_contain_text('試算表 1 輛')
            self.assertEqual(stored_text(page), FIXTURE_TEXT)
            expect(page.locator('#sheetsPush')).to_be_disabled()
            page.locator('#sheetsPull').click()
            expect(page.locator('#sheetsDiff')).to_contain_text('虛構雲端車長')
            self.assertEqual(stored_text(page), FIXTURE_TEXT)
            page.locator('#sheetsConfirm').click()
            expect(page.locator('#sheetsMessage')).to_contain_text('已套用至所選日期')
            result = persisted(page)
            self.assertEqual(result['base'], FIXTURE['base'])
            self.assertEqual(result['history'], FIXTURE['history'])
            self.assertEqual(result['rows'][0]['captain'], '虛構雲端車長')
            self.assertEqual(result['rows'][0]['note'], FIXTURE['rows'][0]['note'])
            self.assertFalse(result['rows'][0]['checked'])
            self.assertEqual(page.evaluate('window.sheetsMock.posts'), 0)
            self.assertNotIn('synthetic-test-token', page.evaluate('JSON.stringify(localStorage)'))

    def test_write_preview_conflict_and_verified_write(self):
        with self.app(seed=FIXTURE_TEXT, init=SHEETS_MOCK) as (page, _):
            self.connect(page, 'write')
            expect(page.locator('#sheetsSummary')).to_contain_text('試算表 1 輛')
            page.locator('#sheetsPush').click()
            expect(page.locator('#sheetsDiff')).to_contain_text('本機 → 試算表')
            page.evaluate("window.sheetsMock.captain='虛構其他編輯'")
            page.locator('#sheetsConfirm').click()
            expect(page.locator('#sheetsMessage')).to_contain_text('試算表已異動')
            self.assertEqual(page.evaluate('window.sheetsMock.posts'), 0)
            page.locator('#sheetsRead').click()
            expect(page.locator('#sheetsMessage')).to_contain_text('讀取完成')
            page.locator('#sheetsPush').click()
            page.locator('#sheetsConfirm').click()
            expect(page.locator('#sheetsMessage')).to_contain_text('讀回驗證')
            self.assertEqual(page.evaluate('window.sheetsMock.captain'), FIXTURE['rows'][0]['captain'])
            self.assertEqual(page.evaluate('window.sheetsMock.posts'), 1)
            self.assertEqual(stored_text(page), FIXTURE_TEXT)

    def test_date_guard_and_google_permission_denied(self):
        with self.app(seed=FIXTURE_TEXT, init=SHEETS_MOCK) as (page, _):
            page.evaluate('window.sheetsMock.wrongDate=true')
            self.connect(page, 'write')
            expect(page.locator('#sheetsMessage')).to_contain_text('日期標題不符')
            expect(page.locator('#sheetsPull')).to_be_disabled()
            page.evaluate('window.sheetsMock.wrongDate=false; window.sheetsMock.forbidden=true')
            page.locator('#sheetsRead').click()
            expect(page.locator('#sheetsMessage')).to_contain_text('讀取完成')
            page.locator('#sheetsPush').click()
            page.locator('#sheetsConfirm').click()
            expect(page.locator('#sheetsMessage')).to_contain_text('Google 拒絕操作')
            self.assertEqual(stored_text(page), FIXTURE_TEXT)
