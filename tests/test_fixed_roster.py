"""Synthetic browser coverage for fragment imports and independent fixed rosters."""
import json

from playwright.sync_api import expect

from tests.browser_support import (
    open_details,
    BrowserCase, DENY_WRITES, FIXTURE, FIXTURE_TEXT, NOW, TODAY, TOMORROW, VERSION, YESTERDAY,
    get_download, hold_write_lock, learned_people, navigate, persisted, restore, stored_text, wait_cache, wait_for_writes, warn,
)
from tests.test_roster import apply_import, expect_unchanged_import, plain_report, rows_by_id, show_import, vehicle


def open_fixed(page):
    navigate(page, 'settings')
    panel = page.locator('#fixedSettings')
    if panel.get_attribute('open') is None:
        panel.locator('summary').first.click()
    expect(page.locator('#fixedCount')).to_contain_text('固定名單')


def fixed_import(page, text):
    open_fixed(page)
    page.locator('#openFixedImport').click()
    page.locator('#source').fill(text)
    page.locator('#parse').click()
    expect(page.locator('#preview')).to_be_visible()


def edit_fixed(page, vehicle_id):
    open_fixed(page)
    edit = page.locator(f'[data-edit-fixed="{vehicle_id}"]')
    group = edit.locator('xpath=ancestor::details[1]')
    if group.get_attribute('open') is None:
        group.locator('summary').click()
    edit.click()
    expect(page.locator('#editTitle')).to_contain_text('固定名單')


def save_fixed(page):
    page.locator('#editForm footer button').click()
    expect(page.locator('#editor')).to_be_hidden()
    expect(page.locator('#toast')).to_have_text('已儲存固定名單')


def accept_next(page):
    page.once('dialog', lambda dialog: dialog.accept())


PARTIAL = """消防編組：2輛
虛構甲組 - 悍馬2
軍2-00001 虛構甲長、虛構甲駕
軍2-00002 虛構乙長、虛構乙駕

割草組：1輛
虛構乙組 - 悍馬1
軍2-00003 虛構丙長、虛構丙駕

一般派車：1輛
左車長、右駕駛

虛構乙組 - 油罐車1
軍7-00004 虛構丁長、虛構丁駕"""

NEW_FIXED = """排組：無
☑ 軍2-00000 虛構新長、虛構新駕（待命） 任務：虛構明細
排組：補
☑ 軍K-00000（不派）"""


class FragmentImport(BrowserCase):
    def test_incomplete_lower_heading_does_not_inherit_previous_task_or_guess_status(self):
        car = vehicle('軍8-00001', '空車', task='虛構既有任務', status='不派')
        text = ('消防編組：1輛\n保 - 悍馬1\n軍2-00001 虛構車長、虛構駕駛\n\n'
                '左車長、右駕駛\n空車｜野救 1\n軍8-00001')
        with self.app(seed=json.dumps(dict(FIXTURE, rows=[car]))) as (page, _):
            show_import(page, text)
            expect(page.locator('#importStatuses select')).to_have_count(1)
            apply_import(page)
            rows = rows_by_id(persisted(page)['rows'])
            self.assertEqual(rows[car['id']], car)
            self.assertEqual(rows['軍2-00001']['task'], '消防編組')

    def test_group_notations_classification_and_batch_review(self):
        with self.app(width=375, seed=FIXTURE_TEXT) as (page, _):
            show_import(page, PARTIAL)
            expect(page.locator('#parseResult')).to_contain_text('辨識 4 輛')
            expect(page.locator('#parseResult')).to_contain_text('虛構甲組：2 輛')
            expect(page.locator('#parseResult')).to_contain_text('虛構乙組：2 輛')
            expect(page.locator('#parseResult')).not_to_contain_text('待確認：')
            expect(page.locator('#importScopeNotice')).to_contain_text('只能合併')
            expect(page.locator('#importMode option[value="today"]')).to_be_disabled()
            expect(page.locator('#importStatuses select')).to_have_count(3)
            page.locator('#importBatchScope').select_option('category:消防編組')
            page.locator('#importBatchStatus').select_option('待命')
            page.locator('#applyImportBatch').click()
            expect(page.locator('#importStatuses select')).to_have_count(1)
            page.locator('#importBatchScope').select_option('unit:虛構乙組')
            page.locator('#importBatchStatus').select_option('不派')
            page.locator('#applyImportBatch').click()
            expect(page.locator('#importStatuses select')).to_have_count(0)
            self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'))
            apply_import(page)
            rows = rows_by_id(persisted(page)['rows'])
            self.assertEqual(rows['軍2-00001']['status'], '待命')
            self.assertEqual(rows['軍2-00001']['task'], '消防編組')
            self.assertEqual(rows['軍2-00002']['driver'], '虛構乙駕')
            self.assertEqual(rows['軍2-00003']['status'], '不派')
            self.assertEqual(rows['軍2-00003']['task'], '割草組')
            self.assertEqual(rows['軍7-00004']['status'], '正常派車')
            self.assertEqual(rows['軍7-00004']['unit'], '虛構乙組')
            self.assertEqual(rows['軍T-00000'], FIXTURE['rows'][0])
            self.assertEqual(persisted(page)['base'], FIXTURE['base'])

    def test_headers_with_and_without_totals_and_legacy_alias(self):
        lines = [
            ('保', '保'), ('保：', '保'), ('排組：保', '保'), ('保 - 中戰1、悍馬2', '保'),
            ('保｜中戰 1、悍馬 2', '保'), ('無', '無'), ('其他', '無'),
            ('補 - 油罐車1', '補'), ('衛 - 野救1、救護車3', '衛')
        ]
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            text = '\n\n'.join(
                heading + f'\n軍7-{number:05d} 虛構車長、虛構駕駛'
                for number, (heading, _) in enumerate(lines, start=1)
            )
            for prefix in ('', f'{TODAY} 派車確認表\n列管42輛 / 應派24輛 / 已派20輛\n報表模式：精簡明細版\n'):
                show_import(page, prefix + text)
                expect(page.locator('#parseResult')).to_contain_text('辨識 9 輛')
                expect(page.locator('#parseResult')).not_to_contain_text('待確認：')
            expect(page.locator('#importStatusWarning')).to_contain_text('9 輛')
            expect(page.locator('#apply')).to_be_disabled()
            page.locator('#normalNewImportStatuses').click()
            apply_import(page)
            rows = rows_by_id(persisted(page)['rows'])
            for number, (_, unit) in enumerate(lines, start=1):
                self.assertEqual(rows[f'軍7-{number:05d}']['unit'], unit)

    def test_clipped_framed_report_requires_explicit_fragment_review(self):
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            full = plain_report(page)
            clipped = full.replace('列管1輛', '列管5輛', 1)
            show_import(page, clipped)
            expect(page.locator('#apply')).to_be_disabled()
            expect(page.locator('#importWarning')).to_contain_text('辨識到 1 輛')
            page.locator('#parseFragment').click()
            expect(page.locator('#importScopeNotice')).to_contain_text('只能合併')
            expect(page.locator('#parseResult')).to_contain_text('辨識 1 輛')
            expect_unchanged_import(page)
            self.assertEqual(stored_text(page), FIXTURE_TEXT)

    def test_warning_summary_duplicate_focus_and_relevant_crew_only(self):
        text = '不派：1輛\n保 - 中戰1\n軍3-00001\n\n一般派車：1輛\n無 - 小貨車1\n軍D-00001'
        with self.app(width=320, seed=FIXTURE_TEXT) as (page, _):
            show_import(page, text)
            expect(page.locator('#parseResult')).to_contain_text('缺必要人員 1 輛')
            warnings = page.locator('#importWarning')
            expect(warnings).not_to_have_attribute('open', '')
            expect(warnings).to_contain_text('軍D-00001 缺少車長及駕駛')
            expect(warnings).not_to_contain_text('軍3-00001 缺少')
            page.locator('#importIssueVehicle').select_option('軍D-00001')
            page.locator('#jumpImportIssue').click()
            expect(page.locator('[data-review-id="軍D-00001"]')).to_be_focused()
            show_import(page, text + '\n軍D-00001')
            expect(page.locator('#parseResult')).to_contain_text('重複車號 1 輛')
            expect(page.locator('#apply')).to_be_disabled()
            self.assertEqual(stored_text(page), FIXTURE_TEXT)

    def test_explicit_fragment_merge_cannot_replace_even_a_complete_archive(self):
        car = vehicle('軍2-00001', '保', status='待命', task='')
        with self.app(seed=json.dumps(dict(FIXTURE, rows=[car]))) as (page, _):
            navigate(page, 'records')
            archive = get_download(page, '#exportFull')[1].decode('utf-8-sig')
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            show_import(page, archive)
            expect(page.locator('#importMode')).to_have_value('today')
            page.locator('#parseFragment').click()
            expect(page.locator('#importMode')).to_have_value('merge')
            expect(page.locator('#importMode option[value="today"]')).to_be_disabled()
            apply_import(page)
            self.assertEqual(persisted(page)['rows'], [*FIXTURE['rows'], car])

    def test_keep_or_clear_missing_fields_and_reset_only_imported_checks(self):
        old = vehicle('軍2-00000', '保', task='虛構既有任務', status='不派', checked=True)
        seed = dict(FIXTURE, rows=[old, *FIXTURE['rows']])
        with self.app(seed=json.dumps(seed)) as (page, _):
            show_import(page, '保 - 悍馬1\n軍2-00000')
            expect(page.locator('#importStatuses select')).to_have_count(0)
            expect_unchanged_import(page)
            self.assertEqual(persisted(page)['rows'], seed['rows'])
            show_import(page, '保 - 悍馬1\n軍2-00000')
            page.locator('#importFieldPolicy').select_option('clear')
            page.locator('#importCheckPolicy').select_option('reset')
            apply_import(page)
            rows = rows_by_id(persisted(page)['rows'])
            self.assertEqual(rows[old['id']], dict(old, captain='', driver='', task='', checked=False))
            self.assertEqual(rows['軍T-00000'], FIXTURE['rows'][0])


class FixedRoster(BrowserCase):
    def test_first_fixed_save_creates_no_date_and_backup_restores_last_undo(self):
        with self.app() as (page, _):
            open_fixed(page)
            page.locator('#addFixed').click()
            page.locator('#eId').fill('軍K-00100')
            save_fixed(page)
            before = persisted(page)
            self.assertTrue(before['noDateRecords'])
            self.assertEqual(before['rows'], [])
            self.assertEqual(before['history'], {})
            self.assertEqual(before['fixedUndo']['rows'], [])
            open_details(page, 'safetySettings')
            backup = get_download(page, '#backup')[1]
            accept_next(page)
            page.locator('#undoFixed').click()
            expect(page.locator('#toast')).to_have_text('已還原上一次固定名單')
            restore(page, backup, accept=True)
            self.assertEqual(persisted(page), before)
            accept_next(page)
            page.locator('#undoFixed').click()
            expect(page.locator('#toast')).to_have_text('已還原上一次固定名單')
            self.assertEqual(persisted(page)['base'], [])
            self.assertTrue(persisted(page)['noDateRecords'])

    def test_independent_edit_add_delete_and_undo_after_reopen(self):
        known = FIXTURE['base'][0]
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            page.locator('#workDate').fill(YESTERDAY)
            edit_fixed(page, known['id'])
            expect(page.locator('#eFixed')).not_to_be_checked()
            page.locator('#eDriver').fill('虛構固定異動')
            save_fixed(page)
            changed = dict(known, driver='虛構固定異動')
            self.assertEqual(persisted(page)['base'], [changed])
            self.assertEqual(persisted(page)['rows'], FIXTURE['rows'])
            self.assertEqual(persisted(page)['history'], FIXTURE['history'])
            page.reload()
            open_fixed(page)
            accept_next(page)
            page.locator('#undoFixed').click()
            expect(page.locator('#toast')).to_have_text('已還原上一次固定名單')
            self.assertEqual(persisted(page), dict(FIXTURE, crewDirectory=learned_people(known['id'], '虛構固定異動')))
            page.locator('#addFixed').click()
            page.locator('#eId').fill('軍K-00100')
            save_fixed(page)
            expect(page.locator('#fixedCount')).to_contain_text('2 輛')
            edit_fixed(page, '軍K-00100')
            accept_next(page)
            page.locator('#deleteCar').click()
            expect(page.locator('#editor')).to_be_hidden()
            self.assertEqual(persisted(page)['base'], [known])
            self.assertEqual(persisted(page)['history'], FIXTURE['history'])
            expect(page.locator('#workDate')).to_have_value(YESTERDAY)

    def test_merge_compare_and_confirm_replacement(self):
        one = vehicle('軍1-00000', '保', status='正常派車', task='')
        two = vehicle('軍2-00000', '衛', status='不派', task='虛構舊任務')
        initial = dict(FIXTURE, base=[one, two])
        with self.app(seed=json.dumps(initial)) as (page, _):
            fixed_import(page, NEW_FIXED)
            expect(page.locator('#importMode')).to_have_value('merge')
            expect(page.locator('#importCheckPolicy')).to_be_hidden()
            diff = page.locator('#importDiff')
            for text in ('原有 2 輛 → 更新後 3 輛', '新增 1・移除 0・修改 1・未變更 1', '新增車輛 1 輛',
                         '人員異動 1 輛', '排組異動 1 輛', '任務異動 1 輛', '派遣狀態異動 1 輛'):
                expect(diff).to_contain_text(text)
            apply_import(page)
            result = persisted(page)
            self.assertEqual(rows_by_id(result['base'])[one['id']], one)
            self.assertFalse(rows_by_id(result['base'])[two['id']]['checked'])
            self.assertFalse(rows_by_id(result['base'])['軍K-00000']['checked'])
            self.assertEqual(result['rows'], FIXTURE['rows'])
            fixed_import(page, NEW_FIXED)
            page.locator('#importMode').select_option('replace')
            expect(diff).to_contain_text('移除車輛 1 輛')
            expect(diff.locator('details[open]')).to_contain_text(one['id'])
            confirmation = []
            page.once('dialog', lambda dialog: (confirmation.append(dialog.message), dialog.dismiss()))
            page.locator('#apply').click()
            self.assertIn(one['id'], confirmation[0])
            self.assertEqual(persisted(page), result)
            apply_import(page)
            self.assertEqual(set(rows_by_id(persisted(page)['base'])), {two['id'], '軍K-00000'})
            self.assertEqual(persisted(page)['history'], FIXTURE['history'])

    def test_partial_fixed_import_blocks_replace_and_uses_base_status(self):
        base = [vehicle('軍2-00001', '保', status='待命', task=''), FIXTURE['base'][0]]
        before = dict(FIXTURE, base=base)
        with self.app(seed=json.dumps(before)) as (page, _):
            fixed_import(page, PARTIAL)
            expect(page.locator('#importMode option[value="replace"]')).to_be_disabled()
            expect(page.locator('#importStatuses select')).to_have_count(2)
            page.locator('#onlyImportProblems').uncheck()
            expect(page.locator('[data-vehicle="軍2-00001"]')).to_have_value('keep')
            page.locator('#onlyImportProblems').check()
            apply_import(page)
            result = persisted(page)
            self.assertEqual(rows_by_id(result['base'])['軍2-00001']['status'], '待命')
            self.assertEqual(rows_by_id(result['base'])['軍T-00000'], FIXTURE['base'][0])
            self.assertEqual(result['rows'], before['rows'])
            self.assertEqual(result['history'], before['history'])

    def test_sync_today_and_apply_to_other_date_preserve_isolation(self):
        known = FIXTURE['base'][0]
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            page.locator('#workDate').fill(YESTERDAY)
            edit_fixed(page, known['id'])
            page.locator('#eDriver').fill('虛構今日同步')
            page.locator('#eFixed').check()
            save_fixed(page)
            result = persisted(page)
            self.assertEqual(result['rows'][0]['driver'], '虛構今日同步')
            self.assertEqual(result['history'], FIXTURE['history'])
            accept_next(page)
            page.locator('#undoFixed').click()
            expect(page.locator('#toast')).to_have_text('已還原上一次固定名單')
            self.assertEqual(persisted(page)['rows'], result['rows'])
            self.assertEqual(persisted(page)['base'], [known])
            page.locator('#applyFixed').click()
            expect(page.locator('#fixedDate')).to_have_value(YESTERDAY)
            page.locator('#fixedDate').fill(TOMORROW)
            expect(page.locator('#fixedDateDiff')).to_contain_text('新增車輛 1 輛')
            accept_next(page)
            page.locator('#confirmApplyFixed').click()
            expect(page.locator('#fixedApplyDialog')).to_be_hidden()
            saved = persisted(page)
            self.assertEqual(saved['history'][TOMORROW], [known])
            self.assertEqual(saved['history'][YESTERDAY], FIXTURE['history'][YESTERDAY])
            self.assertEqual(saved['rows'], result['rows'])
            expect(page.locator('#workDate')).to_have_value(YESTERDAY)
            edit_fixed(page, known['id'])
            page.locator('#eFixed').check()
            confirmation = []
            page.once('dialog', lambda dialog: (confirmation.append(dialog.message), dialog.accept()))
            page.locator('#deleteCar').click()
            expect(page.locator('#editor')).to_be_hidden()
            self.assertIn(TODAY, confirmation[0])
            self.assertEqual(persisted(page)['rows'], [])
            self.assertEqual(persisted(page)['history'], saved['history'])

    def test_copy_export_restore_and_reject_damaged_file(self):
        original = dict(FIXTURE['base'][0], rule={'mon': '虛構週一', 'week': '虛構平日'},
                        vehicleType={'code': 'H', 'name': '救護車'}, note='虛構說明\n虛構續行')
        seed = json.dumps(dict(FIXTURE, base=[original]))
        no_clipboard = "Object.defineProperty(navigator, 'clipboard', {value: undefined}); document.execCommand = () => false;"
        with self.app(seed=seed, init=no_clipboard) as (page, _):
            open_fixed(page)
            page.locator('#copyFixed').click()
            expect(page.locator('#fixedCopyFallback')).to_be_visible()
            name, output = get_download(page, '#exportFixed')
            self.assertEqual(name, f'固定名單-{TODAY}.txt')
            text = output.decode('utf-8-sig')
            expect(page.locator('#fixedCopyFallback')).to_have_value(text)
            self.assertIn('【派車管理固定名單 v1】', text)
            show_import(page, text)
            expect(page.locator('#importWarning')).to_contain_text('這是固定名單檔')
            expect(page.locator('#apply')).to_be_disabled()
            edit_fixed(page, original['id'])
            page.locator('#eDriver').fill('虛構覆原前')
            save_fixed(page)
            before = stored_text(page)
            page.locator('#fixedFile').set_input_files({'name': name, 'mimeType': 'text/plain', 'buffer': output[:-8]})
            expect(page.locator('#importWarning')).to_contain_text('已更動或截斷')
            expect(page.locator('#apply')).to_be_disabled()
            self.assertEqual(stored_text(page), before)
            page.locator('#fixedFile').set_input_files({'name': name, 'mimeType': 'text/plain', 'buffer': output})
            expect(page.locator('#importMode')).to_have_value('replace')
            apply_import(page)
            result = persisted(page)
            self.assertEqual(result['base'], [original])
            self.assertEqual(result['rows'], FIXTURE['rows'])
            self.assertEqual(result['history'], FIXTURE['history'])

    def test_failed_save_and_conflicting_tab_leave_data_and_undo_safe(self):
        with self.app(seed=FIXTURE_TEXT, init=DENY_WRITES) as (page, context):
            wait_cache(page, VERSION)
            edit_fixed(page, '軍T-00000')
            page.locator('#eDriver').fill('虛構失敗異動')
            page.locator('#editForm footer button').click()
            expect(page.locator('#editorStorage')).to_contain_text('儲存失敗')
            self.assertEqual(stored_text(page), FIXTURE_TEXT)
            page.locator('#closeEditor').click()
            expect(page.locator('#undoFixed')).to_be_disabled()
            other = context.new_page()
            other.clock.set_fixed_time(NOW)
            other.goto(self.server.url)
            edit_fixed(other, '軍T-00000')
            other.evaluate('window.rejectWrites = false')
            other.locator('#eDriver').fill('虛構其他分頁')
            save_fixed(other)
            latest = stored_text(other)
            warn(page, '另一個分頁')
            expect(page.locator('#undoFixed')).to_be_disabled()
            self.assertEqual(stored_text(page), latest)
            self.assertEqual(persisted(other)['history'], FIXTURE['history'])
            other.close()

    def test_queued_sync_crossing_midnight_is_canceled(self):
        midnight = NOW.replace(hour=23, minute=59, second=25)
        with self.app(seed=FIXTURE_TEXT, time=midnight, ticking=True) as (page, _):
            wait_cache(page, VERSION)
            edit_fixed(page, '軍T-00000')
            page.locator('#eFixed').check()
            page.locator('#eDriver').fill('虛構排隊同步')
            with hold_write_lock(page):
                page.locator('#editForm footer button').click()
                wait_for_writes(page, 1)
                page.clock.fast_forward(40000)
            expect(page.locator('#editorMessage')).to_contain_text('日期已跨日')
            self.assertEqual(stored_text(page), FIXTURE_TEXT)
