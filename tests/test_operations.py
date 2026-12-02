"""Integrated dispatch controls, local-only cleanup and shared text output."""
import json
from copy import deepcopy

from playwright.sync_api import expect

from tests.browser_support import (
    DENY_WRITES, ENGINE, FICTIONAL_ROW, FIXTURE, FIXTURE_TEXT, NOW, TODAY, TOMORROW, VERSION, YESTERDAY,
    BrowserCase, assert_stats, get_download, hold_write_lock, learned_people, navigate, open_copy, open_details,
    persisted, stored_text, wait_cache, wait_for_writes, warn,
)
from tests.test_roster import CAPTURE_CLIPBOARD, apply_import, show_import


def car(id, unit, **changes):
    return {**FICTIONAL_ROW, 'id': id, 'unit': unit, 'task': '', **changes}


ALPHA = car('軍1-00301', '保', captain='虛構甲（副班長）', checked=True, task='虛構支援任務')
BRAVO = car('軍3-00302', '保', captain='', driver='', status='不派', checked=True)
CHARLIE = car('軍2-00303', '保', checked=True)
DELTA = car('軍2-00304', '保')
ECHO = car('軍7-00305', '補', task='虛構支援任務')
FOXTROT = car('軍K-00306', '補', status='待命')
ROWS = [ALPHA, BRAVO, CHARLIE, DELTA, ECHO, FOXTROT]


def start_batch(page, operation='clear', scope=''):
    page.locator('#startReview').click()
    page.locator('#batchOperation').select_option(operation)
    page.locator('#reviewUnit').select_option(scope)


def field(page, name):
    return page.locator(f'[name="clearField"][value="{name}"]')


def commit_batch(page):
    page.locator('#confirmReview').click()
    expect(page.locator('#reviewDialog')).to_be_hidden()


def clipboard(page, action):
    if action in ('#copyPending', '#copyFiltered', '#copyNotDispatched', '#copyTaskSummary'):
        open_details(page, 'copyMore')
    page.locator(action).click()
    expect(page.locator('#toast')).to_have_text('已複製')
    expect(page.locator('#copyDialog')).to_be_hidden()
    return page.evaluate('window.fixtureClipboardText')


class BatchOperations(BrowserCase):
    def test_multiple_group_and_vehicle_selection_preserve_unselected_fields(self):
        original = deepcopy(dict(FIXTURE, rows=ROWS))
        del original['rows'][2]['task']
        original['rows'][2]['extra'] = {'legacy': '虛構其他欄位'}
        with self.app(seed=json.dumps(original), width=320) as (page, _):
            navigate(page, 'dispatch')
            start_batch(page, scope='groups')
            expect(page.locator('#batchFields input:checked')).to_have_count(1)
            expect(field(page, 'checked')).to_be_checked()
            page.locator('#batchChoices').get_by_label('保', exact=True).check()
            page.locator('#batchChoices').get_by_label('補', exact=True).check()
            page.locator('#selectAllCrewFields').click()
            expect(field(page, 'captain')).to_be_checked()
            expect(field(page, 'driver')).to_be_checked()
            expect(field(page, 'checked')).not_to_be_checked()
            field(page, 'note').check()
            expect(page.locator('#batchDiff')).to_contain_text('虛構甲（副班長） → 空白')
            expect(page.locator('#reviewDate')).to_contain_text(f'{TODAY}。固定名單會保留')
            commit_batch(page)
            expected = {**original, 'rows': [dict(row, captain='', driver='', note='') for row in original['rows']]}
            self.assertEqual(persisted(page), expected)
            page.locator('#undoReview').click()
            expect(page.locator('#reviewUndo')).to_be_hidden()
            self.assertEqual(persisted(page), original)

            start_batch(page, scope='vehicles')
            page.locator('#batchChoices').get_by_label(ALPHA['id']).check()
            field(page, 'checked').uncheck()
            field(page, 'task').check()
            commit_batch(page)
            self.assertEqual(persisted(page)['rows'], [dict(ALPHA, task=''), *original['rows'][1:]])
            self.assertEqual(persisted(page)['base'], original['base'])
            self.assertEqual(persisted(page)['history'], original['history'])

    def test_filtered_state_change_has_own_preview_and_undo(self):
        original = dict(FIXTURE, rows=ROWS)
        with self.app(seed=json.dumps(original)) as (page, _):
            navigate(page, 'dispatch')
            open_details(page, 'filterPanel')
            page.locator('#statusFilter').select_option('不派')
            start_batch(page, operation='normal', scope='filtered')
            expect(page.locator('#batchFields')).to_be_hidden()
            expect(page.locator('#batchDiff')).to_contain_text('不派 → 正常派車')
            expect(page.locator('#batchDiff')).to_contain_text('確認勾選 已勾選 → 未勾選')
            commit_batch(page)
            self.assertEqual(persisted(page), dict(original, rows=[
                ALPHA, dict(BRAVO, status='正常派車', checked=False), *ROWS[2:]
            ]))
            expect(page.locator('#list [data-car]')).to_have_count(0)
            page.locator('#undoReview').click()
            expect(page.locator('#reviewUndo')).to_be_hidden()
            self.assertEqual(persisted(page), original)

    def test_fixed_batch_never_edits_selected_date_or_today(self):
        original = dict(FIXTURE, base=ROWS, rows=ROWS)
        with self.app(seed=json.dumps(original)) as (page, _):
            page.locator('#workDate').fill(YESTERDAY)
            navigate(page, 'settings')
            open_details(page, 'fixedSettings')
            page.locator('#batchFixed').click()
            expect(page.locator('#reviewDate')).to_contain_text('固定名單')
            scope = page.locator('#reviewUnit')
            expect(scope.locator('option[value="filtered"]')).to_have_count(0)
            scope.select_option(label='補')
            field(page, 'checked').uncheck()
            field(page, 'note').check()
            commit_batch(page)
            result = persisted(page)
            self.assertEqual(result['base'], [*ROWS[:4], dict(ECHO, note=''), dict(FOXTROT, note='')])
            self.assertEqual(result['rows'], original['rows'])
            self.assertEqual(result['history'], original['history'])
            expect(page.locator('#workDate')).to_have_value(YESTERDAY)
            page.once('dialog', lambda dialog: dialog.accept())
            page.locator('#undoFixed').click()
            expect(page.locator('#fixedBatchInfo')).to_be_hidden()
            self.assertEqual(persisted(page), original)

    def test_changed_preview_while_waiting_requires_new_confirmation(self):
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            navigate(page, 'dispatch')
            start_batch(page)
            with hold_write_lock(page):
                page.locator('#confirmReview').click()
                wait_for_writes(page, 1)
                field(page, 'note').check()
            expect(page.locator('#batchError')).to_contain_text('新的差異')
            self.assertEqual(stored_text(page), FIXTURE_TEXT)
            commit_batch(page)
            self.assertEqual(persisted(page)['rows'][0], dict(FIXTURE['rows'][0], checked=False, note=''))

    def test_fixed_crew_restore_respects_date_rule_and_skips_no_changes(self):
        fixed = [
            dict(ALPHA, captain='虛構固定車長', driver='', rule={'mon': '虛構週一車長', 'week': '虛構週中車長'}),
            dict(CHARLIE),
        ]
        original = dict(FIXTURE, base=fixed, rows=ROWS)
        with self.app(seed=json.dumps(original)) as (page, _):
            navigate(page, 'dispatch')
            start_batch(page, operation='crew')
            expect(page.locator('#reviewCount')).to_contain_text('重新核對 1 輛')
            expect(page.locator('#batchDiff')).to_contain_text('虛構週中車長')
            expect(page.locator('#batchDiff')).to_contain_text('固定名單缺少可套用的駕駛')
            commit_batch(page)
            book = learned_people(ALPHA['id'], '虛構週中車長')
            self.assertEqual(persisted(page), dict(original, rows=[
                dict(ALPHA, captain='虛構週中車長', checked=False), *ROWS[1:]
            ], crewDirectory=book))
            page.locator('#undoReview').click()
            expect(page.locator('#reviewUndo')).to_be_hidden()
            self.assertEqual(persisted(page), dict(original, crewDirectory=book))

    def test_individual_quick_edits_stage_changes_until_save(self):
        daily = dict(ALPHA, note=' 虛構換行\r\n備註 ')
        del daily['task']
        original = dict(FIXTURE, base=[dict(ALPHA, captain='虛構固定車長', driver='虛構固定駕駛')], rows=[daily])
        raw = json.dumps(original)
        with self.app(seed=raw) as (page, _):
            navigate(page, 'dispatch')
            edit = page.locator(f'[data-edit="{ALPHA["id"]}"]')
            edit.click()
            for input_id in ('eCaptain', 'eDriver', 'eTaskChoice', 'eTask'):
                page.locator(f'[data-clear-editor="{input_id}"]').click()
                expect(page.locator('#' + input_id)).to_have_value('')
            page.locator('#clearCrew').click()
            page.locator('#restoreCar').click()
            expect(page.locator('#editorDiff')).to_contain_text('固定編組')
            self.assertEqual(stored_text(page), raw)
            page.locator('#closeEditor').click()
            self.assertEqual(stored_text(page), raw)
            edit.click()
            page.locator('#editorCrew').select_option('captain')
            page.locator('#restoreCrew').click()
            expect(page.locator('#eCaptain')).to_have_value('虛構固定車長')
            expect(page.locator('#eDriver')).to_have_value(daily['driver'])
            page.locator('#editForm footer button').click()
            expect(page.locator('#editor')).to_be_hidden()
            self.assertEqual(persisted(page), dict(original, rows=[dict(daily, captain='虛構固定車長', checked=False)],
                                                  crewDirectory=learned_people(daily['id'], '虛構固定車長')))

    def test_failed_multi_field_cleanup_has_no_partial_save(self):
        original = dict(FIXTURE, rows=[dict(ALPHA, captain='虛構車長(只27')])
        raw = json.dumps(original)
        with self.app(seed=raw, init=DENY_WRITES) as (page, _):
            navigate(page, 'dispatch')
            start_batch(page, operation='clean')
            commit_batch(page)
            warn(page, '本機儲存失敗')
            expect(page.locator('#reviewUndo')).to_be_hidden()
            expect(page.locator('#toast')).to_be_hidden()
            self.assertEqual(stored_text(page), raw)


class CrewDataChecks(BrowserCase):
    def test_audit_is_read_only_and_single_cleanup_can_be_undone(self):
        suspect = dict(ALPHA, captain='虛構甲（副班長）(只27', driver='虛構駕駛）')
        unknown = car('軍Q-00321', '待確認', status='不派', captain='', driver='')
        original = dict(FIXTURE, rows=[suspect, BRAVO, unknown])
        raw = json.dumps(original)
        with self.app(seed=raw) as (page, _):
            page.locator('#openAudit').click()
            expect(page.locator('#auditList')).to_contain_text('人員欄位日期附註')
            expect(page.locator('#auditList')).to_contain_text('人員欄位括弧')
            expect(page.locator('#auditList')).to_contain_text('車種未命名')
            expect(page.locator('#auditList')).to_contain_text('排組待確認')
            expect(page.locator('#auditList')).not_to_contain_text('人員未指定')
            self.assertEqual(stored_text(page), raw)
            # Open only the issue the operator wants to review.
            page.locator('#auditList summary').filter(has_text='建議核對').click()
            page.locator('#auditList summary').filter(has_text='人員欄位日期附註').click()
            page.locator('#auditList [data-clean-crew]').filter(visible=True).click()
            expect(page.locator('#reviewUnit')).to_have_value('vehicles')
            expect(page.locator('#batchDiff')).to_contain_text('虛構甲（副班長）(只27 → 虛構甲（副班長）')
            commit_batch(page)
            result = persisted(page)['rows'][0]
            self.assertEqual(result, dict(suspect, captain='虛構甲（副班長）', driver='虛構駕駛',
                                         note=suspect['note'] + '\n車長附註：(只27'))
            self.assertEqual(persisted(page)['history'], original['history'])
            page.locator('#undoAuditBatch').click()
            expect(page.locator('#undoAuditBatch')).to_be_hidden()
            self.assertEqual(persisted(page), dict(original, crewDirectory=learned_people(
                suspect['id'], '虛構甲（副班長）', '虛構駕駛')))

    def test_audit_deferral_and_locate_do_not_change_roster(self):
        raw = json.dumps(dict(FIXTURE, rows=[dict(ALPHA, driver='虛構駕駛（未辨識')]))
        with self.app(seed=raw) as (page, _):
            raw = stored_text(page)
            page.locator('#openAudit').click()
            page.locator('#auditList summary').filter(has_text='建議核對').click()
            page.locator('#auditList summary').filter(has_text='人員欄位括弧').click()
            page.locator('#auditList [data-ignore-audit]').click()
            expect(page.locator('#auditList')).not_to_contain_text('人員欄位括弧')
            page.locator('#revealAudit').check()
            page.locator('#auditList summary').filter(has_text='建議核對').click()
            page.locator('#auditList summary').filter(has_text='人員欄位括弧').click()
            page.locator('#auditList [data-locate-audit]').click()
            expect(page.locator(f'[data-edit="{ALPHA["id"]}"]')).to_be_focused()
            self.assertEqual(stored_text(page), raw)

    def test_duplicate_and_invalid_vehicle_ids_in_recovery_are_inspected_read_only(self):
        raw = json.dumps(dict(FIXTURE, rows=[ALPHA, ALPHA, dict(DELTA, id='虛構格式錯誤')]))
        with self.app(seed=raw) as (page, _):
            warn(page, '安全復原模式')
            page.locator('#openAudit').click()
            expect(page.locator('#auditList')).to_contain_text('重複車號')
            expect(page.locator('#auditList')).to_contain_text('車號格式')
            expect(page.locator('#auditCount')).to_contain_text('僅供檢查')
            expect(page.locator('#auditList [data-locate-audit]')).to_have_count(0)
            expect(page.locator('#cleanupAudit')).to_be_disabled()
            self.assertEqual(stored_text(page), raw)

    def test_plain_import_cleans_known_notes_and_rejects_ambiguous_new_suffix(self):
        original = dict(FIXTURE, rows=[ALPHA])
        with self.app(seed=json.dumps(original)) as (page, _):
            show_import(page, f'保\n{ALPHA["id"]} 虛構甲（代理、值勤）、虛構駕駛(只27')
            expect(page.locator('#importWarning')).to_contain_text('有意義的附註已移至備註')
            expect(page.locator('#importDiff')).to_contain_text('虛構甲（代理、值勤）')
            apply_import(page)
            result = persisted(page)['rows'][0]
            self.assertEqual(result['captain'], '虛構甲（代理、值勤）')
            self.assertEqual(result['driver'], '虛構駕駛')
            self.assertEqual(result['note'], ALPHA['note'] + '\n駕駛附註：(只27')
            self.assertEqual(persisted(page)['history'], original['history'])
            raw = stored_text(page)
            show_import(page, f'保\n{ALPHA["id"]} 虛構甲、虛構駕駛（無法辨識')
            expect(page.locator('#apply')).to_be_disabled()
            expect(page.locator('#importWarning')).to_contain_text('請修正來源後再辨識')
            self.assertEqual(stored_text(page), raw)

    def test_cleanup_keeps_fixed_weekday_rules_available(self):
        rules = {'mon': '虛構週一車長（僅今天）', 'week': '虛構週中車長（代理班長）'}
        source = dict(FIXTURE, base=[dict(ALPHA, checked=False, rule=rules)])
        with self.app(seed=json.dumps(source)) as (page, _):
            page.locator('#openAudit').click()
            page.locator('#auditSource').select_option('fixed')
            page.locator('#cleanupAudit').click()
            expect(page.locator('#batchDiff')).to_contain_text('虛構週中車長（代理班長）')
            commit_batch(page)
            updated = persisted(page)
            fixed = updated['base'][0]
            self.assertEqual(fixed['rule'], dict(rules, mon='虛構週一車長'))
            self.assertIn('（僅今天）', fixed['note'])
            self.assertEqual(updated['rows'], source['rows'])
            self.assertEqual(updated['history'], source['history'])


class DispatchWorkspace(BrowserCase):
    def test_vehicle_type_columns_and_chips_follow_add_edit_and_delete(self):
        raw = json.dumps(dict(FIXTURE, base=[], rows=[ALPHA]))
        with self.app(seed=raw) as (page, _):
            navigate(page, 'dispatch')
            expect(page.locator('#list .chips .badge')).to_have_text(['輕戰 1'])
            page.locator('#newCar').click()
            page.locator('#eId').fill('軍7-00350')
            page.locator('#editForm footer button').click()
            expect(page.locator('#list .chips .badge')).to_have_text(['輕戰 1', '油罐車 1'])
            page.locator('[data-edit="軍7-00350"]').click()
            page.locator('#eType').select_option('K')
            page.locator('#eUnit').fill('衛')
            page.locator('#editForm footer button').click()
            expect(page.locator('[data-group="衛"] .chips .badge')).to_have_text('消防車 1')
            expect(page.locator('#list')).not_to_contain_text('油罐車')
            navigate(page, 'statistics')
            expect(page.locator('#stats th[scope=col]')).to_have_text(['排組', '輕戰', '消防車', '合計'])
            navigate(page, 'dispatch')
            page.locator('[data-edit="軍7-00350"]').click()
            page.once('dialog', lambda dialog: dialog.accept())
            page.locator('#deleteCar').click()
            expect(page.locator('[data-group="衛"]')).to_have_count(0)
            navigate(page, 'statistics')
            expect(page.locator('#stats th[scope=col]')).to_have_text(['排組', '輕戰', '合計'])

    def test_custom_group_management_preserves_legacy_groups_and_data(self):
        source = dict(FIXTURE, rows=[dict(ALPHA, unit='其他'), dict(DELTA, unit='虛構甲組')])
        raw = json.dumps(source)
        with self.app(seed=raw) as (page, _):
            navigate(page, 'settings')
            open_details(page, 'baseSettings', 'unitSettings')
            page.locator('#unitName').fill('虛構自訂群')
            page.locator('#unitForm button').click()
            row = page.locator('#unitEntries .catalog-entry').filter(has_text='虛構自訂群')
            row.get_by_text('停用', exact=True).click()
            navigate(page, 'dispatch')
            expect(page.locator('[data-group="無"]')).to_have_count(1)
            page.locator('#newCar').click()
            expect(page.locator('#unitOptions option[value="虛構自訂群"]')).to_have_count(0)
            page.locator('#closeEditor').click()
            navigate(page, 'settings')
            row.get_by_text('重新啟用', exact=True).click()
            navigate(page, 'dispatch')
            page.locator('#newCar').click()
            expect(page.locator('#unitOptions option[value="虛構自訂群"]')).to_have_count(1)
            page.locator('#closeEditor').click()
            self.assertEqual(stored_text(page), raw)

    def test_statistics_copy_matches_the_grid_for_every_scope(self):
        raw = json.dumps(dict(FIXTURE, rows=ROWS))
        with self.app(seed=raw, init=CAPTURE_CLIPBOARD) as (page, _):
            navigate(page, 'statistics')
            expected = (
                f'{TODAY} 車輛統計表\n列管6輛\n\n保 - 輕戰1、中戰1、悍馬2\n補 - 油罐車1、消防車1'
                '\n\n車種合計：\n輕戰1、中戰1、悍馬2\n油罐車1、消防車1\n\n總計6輛'
            )
            assert_stats(page, 6)
            self.assertEqual(clipboard(page, '#copyStats'), expected)
            for mode, total in [('normal', 4), ('done', 2), ('pending', 2), ('notDispatched', 1), ('task', 2)]:
                with self.subTest(scope=mode):
                    page.locator('#statMode').select_option(mode)
                    if mode == 'task':
                        page.locator('#statTask').select_option('虛構支援任務')
                    assert_stats(page, total)
                    text = clipboard(page, '#copyStats')
                    self.assertIn(f'範圍車輛{total}輛', text)
                    self.assertIn(f'總計{total}輛', text)
                    self.assertNotIn('列管', text)
                    self.assertNotRegex(text, r'軍\S+-\d+|虛構車長|☑|【|\{')
            expect(page.locator('#stats th[scope=col]')).to_have_text(['排組', '輕戰', '油罐車', '合計'])
            self.assertEqual(stored_text(page), raw)

    def test_shared_output_scopes_and_clipboard_fallback(self):
        raw = json.dumps(dict(FIXTURE, rows=ROWS))
        with self.app(seed=raw, init=CAPTURE_CLIPBOARD) as (page, _):
            navigate(page, 'dispatch')
            page.locator('#dispatchShortcuts [data-command="filter"]').click()
            page.locator('#taskFilter').select_option('assigned')
            page.locator('#typeFilter').select_option('7')
            expect(page.locator('#list [data-car]')).to_have_count(1)
            page.locator('#dispatchShortcuts [data-command="copy"]').click()
            filtered = clipboard(page, '#copyFiltered')
            self.assertIn('統計範圍：油罐車・已指定任務。', filtered)
            self.assertIn(ECHO['id'], filtered)
            self.assertNotIn(ALPHA['id'], filtered)
            show_import(page, filtered)
            expect(page.locator('#importScopeNotice')).to_contain_text('只能合併')
            expect(page.locator('#apply')).to_be_disabled()

            navigate(page, 'records')
            open_details(page, 'selectedReportPanel')
            expect(page.locator('#selectedReportPreview')).to_contain_text('派車確認表')
            preview = page.locator('#selectedReportPreview').inner_text()
            open_copy(page)
            self.assertEqual(clipboard(page, '#copy'), preview)
            self.assertEqual(get_download(page, '#export')[1].decode('utf-8-sig'), preview)
            open_copy(page)
            omitted = clipboard(page, '#copyNotDispatched')
            self.assertIn('統計範圍：不派車輛。', omitted)
            self.assertIn(BRAVO['id'], omitted)
            self.assertNotIn(FOXTROT['id'], omitted)
            open_copy(page)
            summary = clipboard(page, '#copyTaskSummary')
            self.assertIn('虛構支援任務：2輛', summary)
            self.assertNotIn(ALPHA['id'], summary)
            page.evaluate('window.fixtureRejectClipboard = true')
            open_copy(page)
            page.locator('#copy').click()
            expect(page.locator('#copyFallback')).to_have_value(preview)
            self.assertEqual(stored_text(page), raw)

    def test_density_filters_collapsed_units_and_shortcuts_persist(self):
        original = json.dumps(dict(FIXTURE, rows=ROWS))
        with self.app(seed=original, width=320) as (page, _):
            navigate(page, 'settings')
            expect(page.locator('#settings > details')).to_have_count(6)
            expect(page.locator('#settings > details[open]')).to_have_count(0)
            open_details(page, 'displaySettings')
            page.locator('#fontSize').select_option('large')
            page.locator('#theme').select_option('dark')
            navigate(page, 'dispatch')
            page.locator('#densityToggle').click()
            page.locator('#collapseUnits').click()
            expect(page.locator('#list details[open]')).to_have_count(0)
            header = page.locator('[data-group="保"] summary')
            expect(header).to_contain_text('已派 2/3・列管 4')
            expect(header).to_contain_text('輕戰 1')
            expect(header).not_to_contain_text('油罐車 0')
            expect(header.locator('progress')).to_have_attribute('value', '2')
            header.click()
            page.locator('#dispatchAutoHide').check()
            expect(page.locator(f'[data-check="{ALPHA["id"]}"]')).to_have_count(0)
            expect(page.locator(f'[data-check="{BRAVO["id"]}"]')).to_be_visible()
            expect(page.locator('#filterSummary')).to_contain_text('已隱藏 2 輛')

            open_details(page, 'filterPanel')
            page.locator('#taskFilter').select_option('assigned')
            navigate(page, 'overview')
            page.reload()
            navigate(page, 'dispatch')
            expect(page.locator('#dispatch')).to_have_attribute('data-density', 'compact')
            expect(page.locator('#dispatchAutoHide')).to_be_checked()
            expect(page.locator('#taskFilter')).to_have_value('assigned')
            expect(page.locator('[data-group="補"]')).not_to_have_attribute('open', '')
            page.locator('#showAllCars').click()
            expect(page.locator('#list [data-car]')).to_have_count(len(ROWS))
            page.locator('#expandUnits').click()
            expect(page.locator('#list details[open]')).to_have_count(2)
            expect(page.locator(f'[data-car="{ALPHA["id"]}"] label')).to_be_visible()
            self.assertTrue(page.locator(f'[data-car="{ALPHA["id"]}"] label').bounding_box()['height'] >= 44)

            navigate(page, 'settings')
            open_details(page, 'displaySettings')
            page.locator('#quickBarSetting').uncheck()
            navigate(page, 'dispatch')
            expect(page.locator('#dispatchShortcuts')).to_be_hidden()
            expect(page.locator('#inlineShortcuts')).to_be_visible()
            navigate(page, 'settings')
            page.once('dialog', lambda dialog: dialog.accept())
            page.locator('#resetOperationSettings').click()
            expect(page.locator('#quickBarSetting')).to_be_checked()
            expect(page.locator('#fontSize')).to_have_value('normal')
            self.assertEqual(stored_text(page), original)

    def test_new_day_clears_temporary_filters_unless_pinned_by_preference(self):
        for keep in (False, True):
            with self.subTest(keep=keep), self.app(seed=FIXTURE_TEXT, time=NOW.replace(hour=23, minute=59), ticking=True) as (page, _):
                if keep:
                    navigate(page, 'settings')
                    open_details(page, 'displaySettings')
                    page.locator('#keepFiltersSetting').check()
                navigate(page, 'dispatch')
                page.locator('#densityToggle').click()
                page.locator('#search').fill('虛構不符搜尋')
                page.clock.fast_forward(75000)
                expect(page.locator('#workDate')).to_have_value(TOMORROW)
                expect(page.locator('#search')).to_have_value('虛構不符搜尋' if keep else '')
                expect(page.locator('#dispatch')).to_have_attribute('data-density', 'compact')
                expect(page.locator('#list [data-car]')).to_have_count(0 if keep else 1)
                self.assertEqual(stored_text(page), FIXTURE_TEXT)

    def test_dock_safe_area_keyboard_and_final_row_across_mobile_sizes(self):
        for width in (320, 390, 430):
            with self.subTest(width=width), self.app(seed=json.dumps(dict(FIXTURE, rows=ROWS)), width=width) as (page, context):
                if width == 390 and ENGINE == 'chromium':
                    context.new_cdp_session(page).send('Emulation.setSafeAreaInsetsOverride', {
                        'insets': {'top': 47, 'bottom': 34, 'left': 0, 'right': 0}
                    })
                navigate(page, 'dispatch')
                expect(page.locator('#bottomDock [data-view]')).to_have_count(5)
                expect(page.locator('#dispatchShortcuts')).to_be_visible()
                page.evaluate('window.scrollTo(0, document.body.scrollHeight)')
                last = page.locator(f'[data-edit="{FOXTROT["id"]}"]')
                self.assertLessEqual(
                    last.bounding_box()['y'] + last.bounding_box()['height'],
                    page.locator('#bottomDock').bounding_box()['y'],
                )
                last.click()
                page.locator('#eTask').focus()
                page.set_viewport_size({'width': width, 'height': 390})
                expect(page.locator('#dispatchShortcuts')).to_be_hidden()
                expect(page.locator('#editForm footer button')).to_be_in_viewport()
                expect(page.locator('#closeEditor')).to_be_in_viewport()
                self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'))

    def test_offline_preferences_and_new_modules_are_available(self):
        with self.app(seed=FIXTURE_TEXT, init=CAPTURE_CLIPBOARD) as (page, _):
            wait_cache(page, VERSION)
            navigate(page, 'dispatch')
            page.locator('#densityToggle').click()
            self.server.reachable = False
            page.reload()
            navigate(page, 'dispatch')
            expect(page.locator('#dispatch')).to_have_attribute('data-density', 'compact')
            self.assertTrue(page.evaluate("""async () =>
                Boolean(await caches.match(new URL('crew-audit.js', location.href)))"""))
            start_batch(page)
            commit_batch(page)
            self.assertFalse(persisted(page)['rows'][0]['checked'])
