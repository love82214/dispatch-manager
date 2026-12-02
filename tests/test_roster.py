"""Synthetic fixtures for classification, text import and reports."""
import json
import re
from datetime import datetime

from playwright.sync_api import expect

from tests.browser_support import (
    open_details, open_copy,
    DENY_WRITES, FICTIONAL_ROW, FIXTURE, FIXTURE_TEXT, NOW, TODAY, TOMORROW, VERSION, YESTERDAY, BrowserCase,
    assert_stats, get_download, learned_people, navigate, persisted, restore, runtime_at, stored_text, wait_cache,
)


def vehicle(id, unit, **fields):
    return dict(FICTIONAL_ROW, id=id, unit=unit, **fields)


def show_import(page, text):
    page.locator('[data-view="overview"]').click()
    page.locator('[data-quick="import"]').click()
    page.locator('#source').fill(text)
    page.locator('#parse').click()
    expect(page.locator('#preview')).to_be_visible()


def apply_import(page, *, accept=True):
    policy = page.locator('#importCheckPolicy')
    if policy.is_visible() and not policy.input_value():
        policy.select_option('keep')
    unresolved = page.locator('#importStatuses select').evaluate_all(
        'fields => fields.filter(field => !field.value).map(field => field.dataset.vehicle)')
    if page.locator('#importStatusReview').is_visible():
        for car in unresolved:
            page.locator(f'#importStatuses [data-vehicle="{car}"]').select_option('正常派車')
    page.once('dialog', lambda dialog: dialog.accept() if accept else dialog.dismiss())
    page.locator('#apply').click()
    if accept:
        expect(page.locator('#preview')).to_be_hidden()
        expect(page.locator('#toast')).to_have_text('已套用名單')


def expect_unchanged_import(page):
    expect(page.locator('#importScopeNotice')).to_contain_text('與現有資料相同，無需儲存')
    expect(page.locator('#apply')).to_be_disabled()


SAMPLE_TEXT = """衛
☑ 軍８－０００００ 虛構衛甲、虛構衛乙
其他
軍1-00000 虛構其他甲、虛構其他乙
其他：
軍2-00000 虛構其他丙、虛構其他丁（待命）
其他｜車種統計
軍3-00000 虛構其他戊、虛構其他己（臨時不派） 備註：虛構｜輕戰 1
虛構勤務中心
軍A-00000 虛構中心甲、虛構中心乙
排組：虛構臨勤Ａ｜外勤
軍B-00000 虛構臨勤甲、虛構臨勤乙
虛構待辨識標題？參考軍Q-00000
軍C-00000 虛構待確認甲、虛構待確認乙
排組：
軍D-00000 虛構待確認丙、虛構待確認丁
註：軍1-00000 星期一車長派虛構週一、二～五派虛構平日
"""


class RosterRegression(BrowserCase):
    def test_manual_group_names_and_unrecognized_heading_preview(self):
        with self.app(width=320, seed=FIXTURE_TEXT) as (page, _):
            show_import(page, SAMPLE_TEXT)
            expect(page.locator('#parseResult')).to_contain_text('辨識 8 輛')
            for line in ('衛：1 輛', '無：3 輛', '虛構勤務中心：1 輛', '虛構臨勤Ａ｜外勤：1 輛', '待確認：2 輛'):
                expect(page.locator('#parseResult')).to_contain_text(line)
            expect(page.locator('#importWarning')).to_be_visible()
            expect(page.locator('#importWarning')).to_contain_text('2 輛排組待確認')
            expect(page.locator('#importWarning')).to_contain_text('虛構待辨識標題？')
            self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'))
            self.assertEqual(stored_text(page), FIXTURE_TEXT)
            apply_import(page)
            rows = {row['id']: row for row in persisted(page)['rows']}
            expected = ['衛', '無', '無', '無', '虛構勤務中心', '虛構臨勤Ａ｜外勤', '待確認', '待確認']
            self.assertEqual(rows.pop('軍T-00000'), FIXTURE['rows'][0])
            self.assertEqual([row['unit'] for row in rows.values()], expected)
            self.assertTrue(rows['軍8-00000']['checked'])
            self.assertEqual(rows['軍2-00000']['status'], '待命')
            self.assertEqual(rows['軍3-00000']['status'], '臨時不派')
            self.assertEqual(rows['軍3-00000']['note'], '虛構｜輕戰 1')
            self.assertEqual(rows['軍1-00000']['captain'], '虛構平日')
            self.assertEqual(persisted(page)['base'], FIXTURE['base'])
            self.assertEqual(persisted(page)['history'], FIXTURE['history'])

    def test_roster_round_trip_preserves_fields_and_view_groups(self):
        custom = '虛構｜臨勤・長名稱'
        rows = [
            vehicle('軍Z-00000', custom, status='另有任務', checked=True, captain='', driver='虛構駕駛Ａ、代理',
                    task='虛構任務：保留空格　與備註字樣\n虛構次行',
                    note='虛構備註：有任務：及車號\n☐ 軍Q-00000 虛構文字\r\n其他｜輕戰 99',
                    rule={'mon': '虛構週一', 'week': '虛構平日'}),
            vehicle('軍8-00000', '衛', status='故障維修', task='虛構維修任務'),
            vehicle('軍1-00000', '其他', checked=True, note='虛構有「｜」的備註', task='虛構其他任務'),
            vehicle('軍2-00000', '其他', status='臨時不派', captain='虛構值班員', driver=''),
            vehicle('軍3-00000', '保', status='不派', task=''),
            vehicle('軍B-00000', '其他', status='待命', task='虛構其他任務'),
            vehicle('軍C-00000', '空車', status='空車', captain='', driver='', task='', note=''),
        ]
        original = dict(FIXTURE, rows=rows)
        baseline = json.dumps(original, ensure_ascii=False)
        with self.app(seed=baseline) as (page, _):
            navigate(page, 'records')
            name, exported = get_download(page, '#exportFull')
            self.assertEqual(name, f'派車完整資料-{TODAY}.txt')
            report_text = exported.decode('utf-8')
            self.assertIn('【原始欄位・供重新匯入】', report_text)
            self.assertIn('無 - 輕戰1、悍馬1、軍B 1', report_text)
            page.locator('#nextDate').click()
            show_import(page, report_text.replace('\n', '\r\n'))
            expect(page.locator('#parseResult')).to_contain_text('辨識 7 輛')
            expect(page.locator('#parseResult')).to_contain_text('無：3 輛')
            expect(page.locator('#importWarning')).to_be_hidden()
            apply_import(page, accept=False)
            self.assertEqual(stored_text(page), baseline)
            apply_import(page)
            result = persisted(page)
            book = result.pop('crewDirectory')
            self.assertEqual(result, dict(original, history={**FIXTURE['history'], TOMORROW: rows}))
            names = {entry['name'] for entry in book}
            self.assertEqual(names, {row[field] for row in rows for field in ('captain', 'driver') if row[field]})

            expected_groups = ['保', '衛', '無', '空車', custom]
            navigate(page, 'overview')
            self.assertEqual(page.locator('#groupProgress [data-unit]').evaluate_all(
                'buttons => buttons.map(button => button.dataset.unit)'), expected_groups)
            navigate(page, 'dispatch')
            self.assertEqual(page.locator('#list [data-group]').evaluate_all(
                'details => details.map(item => item.dataset.group)'), expected_groups)
            expect(page.locator('[data-group="無"] [data-edit]')).to_have_count(3)
            navigate(page, 'statistics')
            expect(page.locator('#stats tbody th')).to_have_text(expected_groups)
            expect(page.locator('#stats tbody tr').filter(has_text='無').locator('td').last).to_have_text('3')
            assert_stats(page, len(rows))
            expect(page.locator('#taskStats .chart-row').filter(has_text='虛構其他任務').locator('b')).to_have_text('2 輛')
            navigate(page, 'records')
            _, second = get_download(page, '#exportFull')
            original_report = report_text.split('【原始欄位・供重新匯入】', 1)[0]
            reimported_report = second.decode('utf-8').split('【原始欄位・供重新匯入】', 1)[0]
            self.assertEqual(reimported_report, original_report.replace(TODAY, TOMORROW, 1))

    def test_imports_legacy_plain_reports_with_group_counts(self):
        rows = [
            vehicle('軍1-00000', '衛', checked=True, task='虛構任務 軍P-00000',
                    note='虛構備註 任務：此片語仍是備註\n虛構多行備註'),
            vehicle('軍2-00000', '其他', status='臨時不派', checked=True),
            vehicle('軍3-00000', '虛構｜勤務中心', status='另有任務', task='虛構交接任務\n虛構任務次行'),
            vehicle('軍T-00000', '空車', status='正常派車', task='虛構測試任務'),
        ]
        seed = json.dumps(dict(FIXTURE, rows=rows), ensure_ascii=False)
        for tag in ('v9.3', 'v9.6', 'v9.7'):
            with self.subTest(tag=tag), runtime_at(tag) as previous:
                with self.app(seed=seed, previous=previous) as (page, _):
                    navigate(page, 'records')
                    _, text = get_download(page, '#export')

                with self.app(seed=FIXTURE_TEXT) as (page, _):
                    report = text.decode('utf-8-sig')
                    malformed = report.replace('衛｜輕戰 1', '衛｜輕戰 2', 1)
                    show_import(page, malformed)
                    expect(page.locator('#importWarning')).to_contain_text('報表「衛」列出 2 輛，辨識到 1 輛')
                    expect(page.locator('#apply')).to_be_disabled()
                    self.assertEqual(stored_text(page), FIXTURE_TEXT)
                    show_import(page, report)
                    expect(page.locator('#parseResult')).to_contain_text('辨識 4 輛')
                    expect(page.locator('#importWarning')).to_contain_text('此純文字無法完整還原')
                    apply_import(page)
                    self.assertEqual(sorted(persisted(page)['rows'], key=lambda row: row['id']),
                                     sorted((dict(row, unit='無') if row['unit'] == '其他' else row for row in rows),
                                            key=lambda row: row['id']))
                    self.assertEqual(persisted(page)['history'], FIXTURE['history'])
                    self.assertEqual(persisted(page)['base'], FIXTURE['base'])

    def test_unmarked_manual_paste_keeps_missing_fields_until_user_chooses(self):
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            show_import(page, '排組：虛構測試組\n軍T-00000')
            expect(page.locator('#importCheckPolicy')).to_be_visible()
            expect_unchanged_import(page)
            expect(page.locator('#importStatuses select')).to_have_count(0)
            expect(page.locator('#importWarning')).to_contain_text('部分車長或駕駛')
            self.assertEqual(stored_text(page), FIXTURE_TEXT)
            self.assertEqual(persisted(page), FIXTURE)

    def test_manual_paste_omitting_status_does_not_reset_special_dispatch(self):
        original = dict(FIXTURE, rows=[dict(FIXTURE['rows'][0], status='不派', task='調借')])
        seed = json.dumps(original, ensure_ascii=False)
        with self.app(seed=seed) as (page, _):
            show_import(page, '虛構測試組\n軍T-00000')
            page.locator('#importCheckPolicy').select_option('keep')
            expect_unchanged_import(page)
            expect(page.locator('#importStatuses select')).to_have_count(0)
            page.locator('#onlyImportProblems').uncheck()
            expect(page.locator('#importStatuses select option[value="keep"]')).to_have_text('沿用本機・不派')
            self.assertEqual(stored_text(page), seed)
            self.assertEqual(persisted(page), original)

    def test_duplicate_source_vehicle_cannot_merge_into_fixed_or_daily_records(self):
        text = '衛\n軍Ａ－０００００ 虛構甲、虛構乙\n其他\n軍A-00000 虛構丙、虛構丁'
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            show_import(page, text)
            page.locator('#importMode').select_option('merge')
            expect(page.locator('#importWarning')).to_contain_text('重複車號：軍A-00000（衛、其他）')
            expect(page.locator('#apply')).to_be_disabled()
            self.assertEqual(stored_text(page), FIXTURE_TEXT)

    def test_edited_or_incomplete_complete_report_is_not_applied(self):
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            navigate(page, 'records')
            _, exported = get_download(page, '#exportFull')
            full = exported.decode('utf-8-sig')
            for invalid in (
                full.replace('虛構測試組 - ', '其他 - ', 1),
                full.split('【原始欄位・供重新匯入】', 1)[0],
                full.replace('"checked":true', '"checked":false', 1),
            ):
                with self.subTest(sample=invalid.splitlines()[-1][:35]):
                    show_import(page, invalid)
                    expect(page.locator('#importWarning')).to_contain_text('無法套用')
                    expect(page.locator('#apply')).to_be_disabled()
                    self.assertEqual(stored_text(page), FIXTURE_TEXT)

    def test_imports_legacy_complete_exports_with_original_fields(self):
        row = vehicle('軍2-00000', '其他', checked=True, status='待命', task='虛構任務\n第二行',
                      note='虛構備註', rule={'mon': '虛構週一', 'week': '虛構平日'})
        original = dict(FIXTURE, rows=[row])
        for tag, button in (('v9.5', '#export'), ('v9.6', '#exportFull'), ('v9.7', '#exportFull'), ('v9.8', '#exportFull')):
            with self.subTest(tag=tag), runtime_at(tag) as previous:
                with self.app(seed=json.dumps(original), previous=previous) as (page, _):
                    navigate(page, 'records')
                    _, text = get_download(page, button)
                with self.app(seed=FIXTURE_TEXT) as (page, _):
                    show_import(page, text.decode('utf-8-sig'))
                    expect(page.locator('#parseResult')).to_contain_text('無：1 輛')
                    expect(page.locator('#importWarning')).to_be_hidden()
                    apply_import(page)
                    self.assertEqual(persisted(page), dict(original, crewDirectory=learned_people(
                        row['id'], row['captain'], row['driver'])))

    def test_add_and_edit_menu_offer_unassigned_before_empty_unit(self):
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            navigate(page, 'dispatch')
            for editor in ('#newCar', '[data-edit]'):
                page.locator(editor).click()
                expect(page.locator('#eUnit')).to_have_attribute('list', 'unitOptions')
                options = page.locator('#unitOptions option').evaluate_all('options => options.map(option => option.value)')
                self.assertEqual(options[options.index('衛') + 1:options.index('衛') + 3], ['無', '空車'])
                page.locator('#closeEditor').click()
            self.assertEqual(stored_text(page), FIXTURE_TEXT)


CAPTURE_CLIPBOARD = """
Object.defineProperty(navigator, 'clipboard', {value: {
    async writeText(text) {
        if (window.fixtureRejectClipboard) throw new DOMException('Synthetic denial', 'NotAllowedError');
        window.fixtureClipboardText = text;
    }
}});
document.execCommand = () => false;
"""

CREW = '左車長、右駕駛'


def rows_by_id(rows):
    return {row['id']: row for row in rows}


def plain_report(page):
    navigate(page, 'records')
    return get_download(page, '#export')[1].decode('utf-8-sig')


def open_format(page):
    navigate(page, 'settings')
    if page.locator('#reportSettings').get_attribute('open') is None:
        page.locator('#reportSettings summary').click()
    expect(page.locator('#formatPreview')).to_contain_text('派車確認表')


REPORT_ROWS = [
    vehicle('軍3-00000', '保', status='不派', checked=True, task='虛構巡檢任務'),
    vehicle('軍2-00000', '保', status='不派', checked=True, task='', note=''),
    vehicle('軍G-00000', '衛', status='不派', task='', captain='', driver='', note=''),
    vehicle('軍H-00000', '保', status='臨時不派', task='', captain='', driver='', note=''),
    vehicle('軍2-00001', '衛', checked=True, task='消防編組', note=''),
    vehicle('軍K-00000', '其他', task='消防編組', note='虛構任務備註'),
    vehicle('軍1-00000', '保', checked=True, task='', note=''),
    vehicle('軍3-00001', '保', checked=True, task='', note=''),
    vehicle('軍2-00002', '保', checked=True, task='', note=''),
    vehicle('軍7-00000', '保', task='', note=''),
    vehicle('軍H-00001', '衛', checked=True, task='', note=''),
    vehicle('軍8-00000', '衛', checked=True, task='', note=''),
    vehicle('軍D-00000', '其他', checked=True, task='', note=''),
    vehicle('軍E-00000', '其他', checked=True, task='', note=''),
]


class ReportSummary(BrowserCase):
    def test_default_mobile_report_matches_all_plain_output_routes(self):
        seed = json.dumps(dict(FIXTURE, rows=REPORT_ROWS), ensure_ascii=False)
        with self.app(width=320, seed=seed, init=CAPTURE_CLIPBOARD) as (page, _):
            navigate(page, 'settings')
            open_details(page, 'displaySettings')
            page.locator('#fontSize').select_option('large')
            navigate(page, 'records')
            page.locator(f'[data-preview-date="{TODAY}"]').click()
            preview = page.locator('#historyText')
            expect(preview).to_be_visible()
            text = preview.text_content()
            self.assertEqual(text.splitlines()[:2], [
                f'{TODAY} 派車確認表', '列管14輛 / 應派10輛 / 已派8輛',
            ])
            upper, lower = text.split(f'一般派車：8輛\n{CREW}\n\n')
            self.assertIn('不派：2輛\n保 - 悍馬1', upper)
            self.assertIn('\n\n衛\n軍G-00000\n\n臨時不派：1輛\n保\n軍H-00000', upper)
            self.assertIn('\n\n消防編組：2輛\n衛 - 悍馬1', upper)
            self.assertIn('無\n軍K-00000（未確認）', upper)
            self.assertIn('保 - 輕戰1、中戰1、悍馬1、油罐車1', lower)
            self.assertIn('衛 - 野救1、救護車1', lower)
            self.assertIn('無 - 小貨車1、吊桿車1', lower)
            self.assertIn('備註：虛構任務備註', text)
            self.assertIn('虛構巡檢任務：1輛\n保 - 中戰1\n軍3-00000', upper)
            self.assertEqual(sum(map(int, re.findall(r'^.+：(\d+)輛$', text, re.M))), len(REPORT_ROWS))
            self.assertEqual(set(re.findall(r'^軍[A-Z0-9]+-\d+', text, re.M)), {row['id'] for row in REPORT_ROWS})
            self.assertEqual(len(re.findall(r'^軍[A-Z0-9]+-\d+', text, re.M)), len(REPORT_ROWS))
            self.assertFalse(any(row['id'] in lower for row in REPORT_ROWS[:6]))
            self.assertNotRegex(text, r'☑|☐|【|】|｜|───|\n\n\n|(?<!\d)0輛|未確認\d|報表模式|校驗|"checked":|任務：消防編組')
            self.assertTrue(preview.evaluate('pre => pre.scrollWidth <= pre.clientWidth + 1'))
            self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'))
            ordinary = get_download(page, '#export')
            self.assertEqual(ordinary[1].decode('utf-8-sig'), text)
            navigate(page, 'overview')
            page.locator('[data-quick="export"]').click()
            open_details(page, 'copyMore')
            self.assertEqual(get_download(page, '[data-export-report]'), ordinary)
            page.locator('#copyDialog button[type=submit]').click()
            navigate(page, 'records')
            open_copy(page)
            page.locator('#copy').click()
            expect(page.locator('#toast')).to_have_text('已複製')
            self.assertEqual(page.evaluate('window.fixtureClipboardText'), text)
            page.evaluate('window.fixtureRejectClipboard = true')
            open_copy(page)
            page.locator('#copy').click()
            expect(page.locator('#copyFallback')).to_have_value(text)
            open_copy(page)
            open_details(page, 'copyMore')
            page.locator('#copyPending').click()
            pending = page.locator('#copyFallback').input_value()
            self.assertEqual(pending.splitlines()[:3], [
                f'{TODAY} 派車確認表', '列管2輛 / 應派2輛 / 已派0輛', '統計範圍：正常派車且未確認的車輛',
            ])
            self.assertIn('消防編組：1輛\n無\n軍K-00000（未確認）', pending)
            self.assertIn('軍7-00000（未確認）', pending)
            self.assertNotIn('軍2-00001', pending)
            page.evaluate('window.fixtureRejectClipboard = false')
            open_copy(page)
            open_details(page, 'copyMore')
            page.locator('#copyPending').click()
            expect(page.locator('#toast')).to_have_text('已複製')
            self.assertEqual(page.evaluate('window.fixtureClipboardText'), pending)
            navigate(page, 'statistics')
            page.locator('#statMode').select_option('notDispatched')
            assert_stats(page, 3)
            self.assertEqual(stored_text(page), seed)

    def test_requested_header_and_zero_rows_render_cleanly(self):
        day = '2026-12-02'
        rows = [vehicle(f'軍T-{index:05d}', '虛構測試組', task='', note='', checked=index < 23,
                        status='正常派車' if index < 23 else '不派') for index in range(33)]
        seed = json.dumps(dict(FIXTURE, date=day, rows=rows))
        with self.app(width=375, seed=seed, time=datetime.fromisoformat(day + 'T12:00:00+08:00')) as (page, _):
            self.assertTrue(plain_report(page).startswith(
                '2026-12-02 派車確認表\n列管33輛 / 應派23輛 / 已派23輛\n\n不派：10輛\n虛構測試組\n'))
            self.assertNotIn('未確認', plain_report(page))
            self.assertNotIn('消防編組', plain_report(page))

    def test_default_text_reimport_merges_rows_and_respects_check_policy(self):
        rows = [dict(row) for row in REPORT_ROWS]
        rows[0]['rule'] = {'mon': '虛構週一', 'week': '虛構平日'}
        rows[0]['note'] = '虛構備註：軍Q-00000\n左車長、右駕駛\n虛構續行'
        rows[0]['captain'] = '虛構、車長'
        rows[0]['vehicleType'] = {'code': 'H', 'name': '救護車'}
        original = dict(FIXTURE, rows=rows)
        seed = json.dumps(original, ensure_ascii=False)
        with self.app(seed=seed) as (page, _):
            text = plain_report(page)
            show_import(page, text)
            expect(page.locator('#parseResult')).to_contain_text('辨識 14 輛')
            expect(page.locator('#importWarning')).to_contain_text('部分勾選狀態')
            expect(page.locator('#importWarning')).to_contain_text('特殊規則')
            self.assertEqual(stored_text(page), seed)
            page.locator('#importCheckPolicy').select_option('keep')
            expect(page.locator('#importStatusReview')).to_be_visible()
            expect(page.locator('#importStatusWarning')).to_contain_text('2 輛')
            expect_unchanged_import(page)
            self.assertEqual(rows_by_id(persisted(page)['rows']), rows_by_id(rows))
            self.assertEqual(persisted(page)['history'], FIXTURE['history'])
            self.assertEqual(persisted(page)['base'], FIXTURE['base'])
            show_import(page, text)
            page.locator('#importCheckPolicy').select_option('reset')
            apply_import(page)
            self.assertEqual(rows_by_id(persisted(page)['rows']), rows_by_id([dict(row, checked=False) for row in rows]))

    def test_modes_round_trip_and_hidden_fields_keep_existing_values(self):
        rows = [dict(row) for row in REPORT_ROWS]
        seed = json.dumps(dict(FIXTURE, rows=rows))
        with self.app(seed=seed) as (page, _):
            for mode, lower_count, repeats in (('compact', 8, 1), ('full', 14, 3), ('counts', 14, 1)):
                with self.subTest(mode=mode):
                    open_format(page)
                    page.locator('#reportDetails').select_option(mode)
                    page.locator('[data-format="showCrew"]').uncheck()
                    page.locator('[data-format="showNote"]').uncheck()
                    page.locator('[data-format="showChecks"]').check()
                    page.locator('[data-format="markPending"]').uncheck()
                    text = plain_report(page)
                    self.assertIn(f'{"一般派車" if mode == "compact" else "完整名單"}：{lower_count}輛\n{CREW}', text)
                    self.assertEqual(text.count('軍3-00000'), repeats)
                    self.assertNotIn('虛構車長', text)
                    self.assertNotIn('虛構固定備註', text)
                    self.assertIn('☑ 軍3-00000', text)
                    self.assertNotIn('（未確認）', text)
                    self.assertNotIn('【', text)
                    if mode == 'counts':
                        upper = text.split('完整名單：')[0]
                        self.assertNotIn('軍', upper)
                        self.assertIn('派遣狀態：不派 任務：虛構巡檢任務', text)
                    show_import(page, text)
                    expect(page.locator('#importCheckPolicy')).to_have_value('keep')
                    expect_unchanged_import(page)
                    self.assertEqual(rows_by_id(persisted(page)['rows']), rows_by_id(rows))
            navigate(page, 'statistics')
            assert_stats(page, len(rows))

    def test_report_settings_controls_save_presets_and_round_trip_optional_punctuation(self):
        seed = json.dumps(dict(FIXTURE, rows=REPORT_ROWS))
        with self.app(width=390, seed=seed) as (page, _):
            open_format(page)
            original = page.locator('#formatPreview').text_content()
            for key in ('showChecks', 'showPending', 'showMode', 'groupTotal', 'brackets', 'separator'):
                page.locator(f'[data-format="{key}"]').check()
            page.locator('[data-format="hideZero"]').uncheck()
            page.locator('#reportDetails').select_option('full')
            page.locator('[data-format="connector"]').select_option('｜')
            page.locator('[data-format="titleStyle"]').select_option('parentheses')
            page.locator('[data-format="spacing"]').select_option('tight')
            page.locator('[data-types="topTypes"][value="G"]').check()
            page.locator('[data-types="bottomTypes"][value="H"]').uncheck()
            page.locator('[data-rank="unitOrder"]').select_option('衛')
            page.locator('[data-move="unitOrder"][data-step="-1"]').click()
            page.locator('[data-rank="typeOrder"]').select_option('2')
            page.locator('[data-move="typeOrder"][data-step="-1"]').click()
            page.locator('[data-rank="typeOrder"]').select_option('7')
            for _ in range(10):
                page.locator('[data-move="typeOrder"][data-step="-1"]').click()
            page.locator('[data-rank="taskOrder"]').select_option('消防編組')
            for _ in range(6):
                page.locator('[data-move="taskOrder"][data-step="-1"]').click()
            custom = page.locator('#formatPreview').text_content()
            self.assertIn(' / 未確認2輛', custom)
            self.assertIn('【不派（3輛）】\n衛｜共1輛、摩托車1\n☐ 軍G-00000', custom)
            self.assertIn('保｜共2輛、悍馬1、中戰1', custom)
            self.assertIn('保｜共7輛、油罐車1、輕戰1、悍馬2、中戰2', custom)
            self.assertIn('【完整名單（14輛）】', custom)
            self.assertIn('【待命（0輛）】', custom)
            self.assertIn('\n────────\n', custom)
            self.assertNotIn('救護車', custom)
            self.assertNotIn('報表模式', custom)
            self.assertLess(custom.index('【消防編組'), custom.index('【虛構巡檢任務'))
            expect(page.locator('#settingsReportMode')).to_have_text('報表模式：完整明細版')
            page.locator('#presetName').fill('虛構常用格式')
            page.locator('#presetForm button').click()
            page.locator('#resetFormat').click()
            expect(page.locator('#formatPreview')).to_have_text(original)
            page.reload()
            open_format(page)
            page.locator('#reportPresets').select_option(label='虛構常用格式')
            page.locator('#loadPreset').click()
            expect(page.locator('#formatPreview')).to_have_text(custom)
            self.assertEqual(plain_report(page), custom)
            show_import(page, custom)
            expect_unchanged_import(page)
            self.assertEqual(rows_by_id(persisted(page)['rows']), rows_by_id(REPORT_ROWS))

    def test_ambiguous_status_named_task_requires_explicit_classification(self):
        rows = [
            vehicle('軍3-00000', '其他', status='待命', checked=True, task='待命'),
            vehicle('軍2-00000', '虛構勤務組', checked=True, task='待命')
        ]
        state = dict(FIXTURE, rows=rows)
        seed = json.dumps(state)
        with runtime_at('v10.0') as previous:
            with self.app(seed=seed, previous=previous) as (page, _):
                old_text = plain_report(page)
        with self.app(seed=seed) as (page, _):
            self.assertIn('任務 待命：2輛', plain_report(page))
            show_import(page, old_text)
            expect(page.locator('#importWarning')).to_contain_text('同名自訂任務')
            expect(page.locator('#apply')).to_be_disabled()
            fields = page.locator('#importCategories select')
            expect(fields).to_have_count(2)
            fields.nth(0).select_option('task')
            fields.nth(1).select_option('status')
            expect(page.locator('#apply')).to_be_disabled()
            expect(page.locator('#importWarning')).to_contain_text('應派、已派或未確認')
            self.assertEqual(stored_text(page), seed)
            fields.nth(0).select_option('status')
            fields.nth(1).select_option('task')
            expect_unchanged_import(page)
            self.assertEqual(rows_by_id(persisted(page)['rows']), rows_by_id(rows))
            show_import(page, plain_report(page))
            expect(page.locator('#importCategories select')).to_have_count(1)
            page.locator('#importCategories select').select_option('task')
            expect_unchanged_import(page)
            self.assertEqual(rows_by_id(persisted(page)['rows']), rows_by_id(rows))

    def test_tampered_modern_reports_stop_import_on_conflicts_counts_and_missing_rows(self):
        seed = json.dumps(dict(FIXTURE, rows=REPORT_ROWS))
        with self.app(seed=seed) as (page, _):
            text = plain_report(page)
            open_format(page)
            page.locator('#reportDetails').select_option('full')
            full = plain_report(page)
            cases = (
                (text.replace('不派：2輛', '不派：4輛', 1), '分類「不派」標示 4 輛'),
                (text.replace('虛構巡檢任務：1輛', ' ：1輛', 1), '報表含空白任務名稱'),
                (text.replace('保 - 悍馬1', '保 - 悍馬3', 1), '車種小計有誤'),
                (text.replace('軍D-00000', '軍9-00000'), '軍9'),
                (full.replace('軍3-00000 虛構車長', '軍3-00000 虛構不同車長', 1), '軍3-00000 的車長有衝突'),
                (text.replace('軍E-00000', '軍D-00000'), '軍D-00000 在「一般派車」重複出現'),
                (text.replace('一般派車：8輛\n', ''), '缺少完整的報表總計'),
            )
            for changed, warning in cases:
                with self.subTest(warning=warning):
                    show_import(page, changed)
                    expect(page.locator('#importWarning')).to_contain_text(warning)
                    expect(page.locator('#apply')).to_be_disabled()
                    self.assertEqual(stored_text(page), seed)

    def test_output_validation_blocks_corrupted_render_on_all_entry_points(self):
        seed = json.dumps(dict(FIXTURE, rows=REPORT_ROWS))
        with self.app(seed=seed, init=CAPTURE_CLIPBOARD) as (page, _):
            text = plain_report(page)
            open_copy(page)
            page.locator('#copy').click()
            expect(page.locator('#toast')).to_have_text('已複製')
            page.evaluate('window.fixtureRejectClipboard = true')
            open_copy(page)
            page.locator('#copy').click()
            expect(page.locator('#copyFallback')).to_have_value(text)
            page.evaluate(r'''() => {
                window.fixtureDownloads = [];
                download = name => window.fixtureDownloads.push(name);
                const join = Array.prototype.join;
                Array.prototype.join = function(separator) {
                    const result = join.call(this, separator);
                    return result.includes('派車確認表\n列管') && result.includes('左車長、右駕駛')
                        ? result.replace(...window.fixtureCorruption) : result;
                };
            }''')
            for replaced in (['軍3-00000', '軍3-00009'], ['不派：2輛', '不派：5輛'],
                             ['保 - 悍馬1', '保 - 悍馬2'], ['列管14輛', '列管15輛']):
                with self.subTest(replaced=replaced):
                    page.evaluate('mutation => window.fixtureCorruption = mutation', replaced)
                    open_copy(page)
                    page.locator('#copy').click()
                    expect(page.locator('#copyMessage')).to_contain_text('報表輸出已停止')
                    expect(page.locator('#copyFallback')).to_be_hidden()
                    page.locator('#copyDialog button[type=submit]').click()
                    page.locator('#export').click()
                    expect(page.locator('#toast')).to_contain_text('報表輸出已停止')
                    navigate(page, 'overview')
                    page.locator('[data-quick="export"]').click()
                    open_details(page, 'copyMore')
                    page.locator('[data-export-report]').click()
                    expect(page.locator('#copyMessage')).to_contain_text('報表輸出已停止')
                    page.locator('#copyDialog button[type=submit]').click()
                    navigate(page, 'records')
            page.evaluate("window.fixtureCorruption = ['列管2輛', '列管3輛']")
            open_copy(page)
            open_details(page, 'copyMore')
            page.locator('#copyPending').click()
            expect(page.locator('#copyMessage')).to_contain_text('報表輸出已停止')
            page.locator('#copyDialog button[type=submit]').click()
            page.locator(f'[data-preview-date="{TODAY}"]').click()
            page.evaluate("window.fixtureCorruption = ['列管14輛', '列管20輛']")
            page.locator(f'[data-preview-date="{TODAY}"]').click()
            page.locator(f'[data-preview-date="{TODAY}"]').click()
            expect(page.locator('#historyText')).to_contain_text('報表預覽已停止')
            self.assertEqual(page.evaluate('window.fixtureDownloads'), [])
            self.assertEqual(page.evaluate('window.fixtureClipboardText'), text)
            self.assertEqual(stored_text(page), seed)

    def test_compact_legacy_versions_keep_grouped_import_and_type_aliases(self):
        rows = [
            vehicle('軍2-00000', '保', status='待命', checked=True, task='虛構巡檢任務'),
            vehicle('軍G-00000', '衛', checked=True, task='', note='虛構原始備註'),
            vehicle('軍D-00000', '虛構臨勤組', checked=False, task='虛構巡檢任務'),
        ]
        seed = json.dumps(dict(FIXTURE, rows=rows))
        for tag in ('v9.8', 'v9.9'):
            with self.subTest(tag=tag), runtime_at(tag) as previous:
                with self.app(seed=seed, previous=previous) as (page, _):
                    text = plain_report(page)
                with self.app(seed=FIXTURE_TEXT) as (page, _):
                    show_import(page, text)
                    expect(page.locator('#apply')).to_be_enabled()
                    apply_import(page)
                    self.assertEqual(rows_by_id(persisted(page)['rows']), rows_by_id(rows))
                    broken = text.replace('軍G-00000', '軍2-00000')
                    show_import(page, broken)
                    expect(page.locator('#apply')).to_be_disabled()


class VehicleTypeRegression(BrowserCase):
    def test_auto_detection_and_excluded_prefix_through_editor_and_import(self):
        mapping = {
            '1': '輕戰', '2': '悍馬', '3': '中戰', '8': '野救',
            'D': '小貨車', 'E': '吊桿車', 'H': '救護車', 'G': '摩托車', '7': '油罐車', 'K': '消防車', 'Q': '軍Q',
        }
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            navigate(page, 'dispatch')
            page.locator('#newCar').click()
            for code, label in mapping.items():
                page.locator('#eId').fill(f'軍{code}-00000')
                expect(page.locator('#eType option').first).to_have_text(f'自動辨識・{label}')
            page.locator('#eId').fill('軍9-00000')
            page.locator('#editForm footer button').click()
            expect(page.locator('#editorMessage')).to_contain_text('已排除的軍9')
            page.locator('#closeEditor').click()
            text = '其他\n' + '\n'.join(f'軍{code}-00000 虛構車長、虛構駕駛' for code in (*mapping, '9'))
            show_import(page, text)
            expect(page.locator('#parseResult')).to_contain_text('辨識 11 輛｜排除軍9 1 輛')
            apply_import(page)
            navigate(page, 'statistics')
            assert_stats(page, 12)
            for label in mapping.values():
                expect(page.locator('#typeChart .chart-row').filter(has_text=label).locator('b')).to_have_text('1 輛')
            navigate(page, 'overview')
            page.locator('#overviewTypesPanel summary').click()
            expect(page.locator('#overviewTypes')).to_contain_text('吊桿車')
            navigate(page, 'dispatch')
            open_details(page, 'filterPanel')
            page.locator('#typeFilter').select_option('H')
            expect(page.locator('[data-edit]')).to_have_count(1)
            expect(page.locator('[data-edit]')).to_have_attribute('data-edit', '軍H-00000')

    def test_catalogue_revision_and_manual_type_survive_reload_and_complete_round_trip(self):
        first = vehicle('軍Q-00000', '其他', task='', checked=True, note='')
        second = vehicle('軍1-00000', '其他', task='虛構指定車種任務', checked=True, note='')
        original = dict(FIXTURE, rows=[first, second], base=[first], history={YESTERDAY: [first]})
        seed = json.dumps(original, ensure_ascii=False)
        with self.app(width=320, seed=seed) as (page, _):
            navigate(page, 'settings')
            open_details(page, 'baseSettings')
            page.locator('#vehicleSettings summary').click()
            page.locator('#catalogCode').fill('軍Ｑ')
            page.locator('#catalogName').fill('虛構巡檢車')
            page.locator('#saveCatalog').click()
            expect(page.locator('#catalogEntries')).to_contain_text('軍Q・虛構巡檢車')
            expect(page.locator('#catalogEntries')).to_contain_text('固定 1・今日 1・其他日期 1')
            page.locator('[aria-label="提前 軍Q"]').click()
            move = page.locator('#catalogEntries strong').all_text_contents()
            self.assertLess(next(i for i, name in enumerate(move) if name.startswith('軍Q')),
                            next(i for i, name in enumerate(move) if name.startswith('軍K')))
            page.locator('[aria-label="修改 軍Q"]').click()
            page.locator('#catalogName').fill('虛構巡檢車2')
            page.locator('#saveCatalog').click()
            self.assertEqual(stored_text(page), seed)
            text = plain_report(page)
            self.assertIn('虛構巡檢車2１', text)
            page.locator(f'[data-preview-date="{YESTERDAY}"]').click()
            expect(page.locator('#historyText')).to_contain_text('無 - 軍Q 1')
            expect(page.locator('#historyText')).not_to_contain_text('虛構巡檢車')
            navigate(page, 'dispatch')
            page.locator('[data-edit="軍1-00000"]').click()
            page.locator('#eType').select_option('Q')
            page.locator('#editForm footer button').click()
            expect(page.locator('#editor')).to_be_hidden()
            saved = persisted(page)
            self.assertEqual(saved['base'], [first])
            self.assertEqual(saved['history'], original['history'])
            self.assertEqual(rows_by_id(saved['rows'])['軍1-00000']['vehicleType'], {
                'code': 'Q', 'name': '虛構巡檢車2'
            })
            self.assertFalse(rows_by_id(saved['rows'])['軍1-00000']['checked'])
            page.reload()
            navigate(page, 'dispatch')
            open_details(page, 'filterPanel')
            page.locator('#typeFilter').select_option('Q')
            expect(page.locator('[data-edit]')).to_have_count(2)
            navigate(page, 'statistics')
            expect(page.locator('#taskStats .chart-row').filter(has_text='虛構指定車種任務')
                   .get_by_text('虛構巡檢車2 1')).to_be_visible()
            navigate(page, 'settings')
            open_details(page, 'baseSettings')
            page.locator('#vehicleSettings summary').click()
            page.once('dialog', lambda dialog: dialog.accept())
            page.locator('[aria-label="移除 軍Q"]').click()
            page.locator('#resetCatalog').click()
            self.assertEqual(persisted(page), saved)
            navigate(page, 'records')
            full = get_download(page, '#exportFull')[1].decode('utf-8-sig')
            page.locator('#nextDate').click()
            show_import(page, full)
            expect(page.locator('#importWarning')).to_be_hidden()
            apply_import(page)
            self.assertEqual(persisted(page)['history'][TOMORROW], saved['rows'])


class DispatchV101Regression(BrowserCase):
    def test_status_choices_required_for_new_vehicles_and_checked_against_source(self):
        rows = [
            vehicle('軍2-00000', '保', status='不派', task='調借', checked=True),
            vehicle('軍K-00000', '其他', task='消防編組', checked=True),
            vehicle('軍7-00000', '補', task='', checked=True),
            vehicle('軍K-00001', '衛', task='', checked=True),
        ]
        original = json.dumps(dict(FIXTURE, rows=rows))
        with self.app(seed=original) as (page, _):
            text = plain_report(page)
            self.assertIn('調借：1輛\n保 - 悍馬1\n軍2-00000', text)
            self.assertIn('消防編組：1輛\n無\n軍K-00000', text)
            self.assertIn('補 - 油罐車1', text)
            self.assertIn('衛 - 消防車1', text)
            self.assertNotIn('不派：', text)
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            show_import(page, text)
            expect(page.locator('#importWarning')).to_contain_text('任務分類省略部分派遣狀態')
            expect(page.locator('#keepImportStatuses')).to_be_disabled()
            page.locator('#importCheckPolicy').select_option('reset')
            fields = page.locator('#importStatuses select')
            expect(fields).to_have_count(2)
            expect(page.locator('#apply')).to_be_disabled()
            page.locator('[data-vehicle="軍2-00000"]').select_option('正常派車')
            page.locator('[data-vehicle="軍K-00000"]').select_option('正常派車')
            expect(page.locator('#importStatusWarning')).to_contain_text('應派、已派或未確認')
            expect(page.locator('#apply')).to_be_disabled()
            self.assertEqual(stored_text(page), FIXTURE_TEXT)
            page.locator('[data-vehicle="軍2-00000"]').select_option('不派')
            apply_import(page)
            expected = {row['id']: dict(row, checked=False, unit='無' if row['unit'] == '其他' else row['unit'])
                        for row in rows}
            self.assertEqual(rows_by_id(persisted(page)['rows']), expected)
            self.assertEqual(persisted(page)['base'], FIXTURE['base'])
            self.assertEqual(persisted(page)['history'], FIXTURE['history'])

    def test_using_existing_status_preserves_fixed_and_daily_values_independently(self):
        fixed = vehicle('軍2-00000', '其他', status='待命', task='調借')
        daily = dict(fixed, status='不派', checked=True)
        original = dict(FIXTURE, base=[fixed], rows=[daily])
        with self.app(seed=json.dumps(original)) as (page, _):
            text = plain_report(page)
            show_import(page, text)
            page.locator('#importMode').select_option('merge')
            page.locator('#onlyImportProblems').uncheck()
            field = page.locator('#importStatuses select')
            expect(field.locator('option[value="keep"]')).to_have_text('沿用本機・不派')
            page.locator('#keepImportStatuses').click()
            expect_unchanged_import(page)
            self.assertEqual(persisted(page), original)

    def test_legacy_unit_and_type_preferences_remain_compatible(self):
        rows = [
            vehicle('軍K-00000', '其他', task='', checked=True),
            vehicle('軍7-00000', '無', task='', checked=True),
            vehicle('軍Q-00000', '其他支援組', task='', checked=True),
            vehicle('軍D-00000', '保', task='', checked=True),
        ]
        original = dict(FIXTURE, base=rows, rows=rows, history={YESTERDAY: rows})
        seed = json.dumps(original)
        prefs = {
            'vehicleCatalogue': {
                YESTERDAY: [['K', '虛構消防特裝車'], ['D', '虛構載具']],
            },
            'reportFormat': {'unitOrder': ['其他', '保'], 'hideDuplicate': False},
            'reportPresets': [{'name': '虛構舊格式', 'options': {'hideDuplicate': False}, 'mode': 'compact'}]
        }
        init = f"if (!localStorage.getItem('dispatch-report-ui')) localStorage.setItem('dispatch-report-ui', {json.dumps(json.dumps(prefs))});"
        with self.app(seed=seed, init=init) as (page, _):
            text = plain_report(page)
            self.assertIn('一般派車：4輛', text)
            self.assertIn('無 - 虛構消防特裝車1、油罐車1', text)
            self.assertIn('其他支援組 - 軍Q 1', text)
            self.assertLess(text.index('無 - '), text.index('保 - '))
            page.locator(f'[data-preview-date="{YESTERDAY}"]').click()
            expect(page.locator('#historyText')).to_contain_text('虛構消防特裝車1')
            navigate(page, 'dispatch')
            open_details(page, 'filterPanel')
            page.locator('#unit').select_option('無')
            expect(page.locator('[data-edit]')).to_have_count(2)
            page.locator('[data-edit="軍K-00000"]').click()
            expect(page.locator('#eUnit')).to_have_value('無')
            expect(page.locator('#eType option').first).to_have_text('自動辨識・虛構消防特裝車')
            page.locator('#closeEditor').click()
            self.assertEqual(stored_text(page), seed)
            navigate(page, 'settings')
            open_details(page, 'baseSettings')
            page.locator('#vehicleSettings summary').click()
            page.once('dialog', lambda dialog: dialog.accept())
            page.locator('[aria-label="移除 軍7"]').click()
            page.reload()
            self.assertIn('軍7 1', plain_report(page))
            page.locator(f'[data-preview-date="{YESTERDAY}"]').click()
            expect(page.locator('#historyText')).to_contain_text('油罐車1')
            self.assertEqual(stored_text(page), seed)


def open_task_settings(page):
    navigate(page, 'settings')
    if page.locator('#taskSettings').get_attribute('open') is None:
        open_details(page, 'baseSettings')
        page.locator('#taskSettings summary').click()
    expect(page.locator('#taskEntries')).to_contain_text('消防編組')


def begin_task_edit(page, vehicle_id='軍T-00000'):
    navigate(page, 'dispatch')
    if page.locator('#taskFilter').input_value():
        open_details(page, 'filterPanel')
        page.locator('#taskFilter').select_option('')
    page.locator(f'[data-edit="{vehicle_id}"]').click()
    return page.locator('#eTaskChoice')


class TaskCatalogueRegression(BrowserCase):
    def test_custom_editor_validates_and_learns_only_after_successful_save_offline(self):
        rows = [FIXTURE['rows'][0], vehicle('軍2-00000', '虛構測試組', task='')]
        seed = json.dumps(dict(FIXTURE, rows=rows), ensure_ascii=False)
        midnight = NOW.replace(hour=23, minute=59, second=0)
        with self.app(seed=seed, init=DENY_WRITES, time=midnight, ticking=True) as (page, _):
            wait_cache(page, VERSION)
            self.server.reachable = False
            choice = begin_task_edit(page)
            labels = choice.locator('option').all_text_contents()
            self.assertEqual(labels[:9], ['無指定任務', '營外加油', '營外裝備載運', '救護待命', '彈藥載運',
                                         '人員載運', '消防編組', '調借', '割草組'])
            self.assertIn('虛構歷史任務1', labels)
            choice.select_option('custom')
            page.locator('#eTaskCustom').fill('虛構取消任務')
            page.locator('#closeEditor').click()
            choice = begin_task_edit(page)
            expect(choice.locator('option', has_text='虛構取消任務')).to_have_count(0)
            choice.select_option('custom')
            for invalid, message in [('   ', '請填自訂任務'), (' 不派 ', '任務名稱與派遣狀態')]:
                page.locator('#eTaskCustom').fill(invalid)
                page.locator('#editForm footer button').click()
                expect(page.locator('#editorMessage')).to_contain_text(message)
                self.assertEqual(stored_text(page), seed)
            page.locator('#eTaskCustom').fill('  虛構離線任務  ')
            page.locator('#editForm footer button').click()
            expect(page.locator('#editorStorage')).to_contain_text('儲存失敗')
            self.assertEqual(stored_text(page), seed)
            page.locator('#closeEditor').click()
            choice = begin_task_edit(page)
            expect(choice.locator('option', has_text='虛構離線任務')).to_have_count(0)
            page.evaluate('window.rejectWrites = false')
            choice.select_option('custom')
            page.locator('#eTaskCustom').fill('  虛構離線任務  ')
            page.locator('#editForm footer button').click()
            expect(page.locator('#editor')).to_be_hidden()
            choice = begin_task_edit(page, '軍2-00000')
            expect(choice.locator('option', has_text='虛構離線任務')).to_have_count(1)
            choice.select_option('custom')
            page.locator('#eTaskCustom').fill('虛構離線任務 ')
            page.locator('#editForm footer button').click()
            expect(page.locator('#editor')).to_be_hidden()
            self.assertEqual([entry['name'] for entry in persisted(page)['taskCatalogue']].count('虛構離線任務'), 1)
            page.clock.fast_forward(65000)
            expect(page.locator('#workDate')).to_have_value(TOMORROW)
            page.reload()
            choice = begin_task_edit(page)
            choice.select_option(label='虛構離線任務')
            expect(choice).to_have_value('task:虛構離線任務')
            page.locator('#closeEditor').click()

    def test_manage_disable_rename_reorder_reset_and_restore_task_options(self):
        with self.app(width=320, seed=FIXTURE_TEXT) as (page, _):
            open_task_settings(page)
            expect(page.locator('#taskEntries').get_by_text('虛構歷史任務1')).to_be_visible()
            page.locator('#taskName').fill(' 虛構演練任務 ')
            page.locator('#saveTask').click()
            expect(page.locator('#taskMessage')).to_have_text('已儲存常用任務')
            expect(page.locator('#taskName')).to_have_value('')
            page.locator('#taskName').fill('虛構演練任務 ')
            page.locator('#saveTask').click()
            expect(page.locator('#taskMessage')).to_contain_text('已有同名任務')
            page.locator('[aria-label="修改任務 虛構歷史任務1"]').click()
            page.locator('#taskName').fill('虛構新任務名稱')
            page.locator('#saveTask').click()
            expect(page.locator('[aria-label="重新啟用任務 虛構歷史任務1"]')).to_be_visible()
            self.assertEqual(persisted(page)['history'], FIXTURE['history'])
            page.locator('[aria-label="提前任務 虛構新任務名稱"]').click()
            expect(page.locator('#taskEntries strong').nth(8)).to_have_text('虛構新任務名稱')
            page.locator('[aria-label="停用任務 虛構新任務名稱"]').click()
            expect(page.locator('[aria-label="重新啟用任務 虛構新任務名稱"]')).to_be_visible()
            open_details(page, 'safetySettings')
            backup = get_download(page, '#backup')[1]
            before = persisted(page)
            page.reload()
            choice = begin_task_edit(page)
            expect(choice.locator('option', has_text='虛構新任務名稱')).to_have_count(0)
            expect(choice.locator('option', has_text='虛構歷史任務1')).to_have_count(0)
            page.locator('#closeEditor').click()
            open_task_settings(page)
            page.locator('[aria-label="重新啟用任務 虛構新任務名稱"]').click()
            expect(page.locator('[aria-label="停用任務 虛構新任務名稱"]')).to_be_visible()
            choice = begin_task_edit(page)
            expect(choice.locator('option', has_text='虛構新任務名稱')).to_have_count(1)
            page.locator('#closeEditor').click()
            open_task_settings(page)
            restore(page, backup, accept=True)
            expect(page.locator('#taskEntries')).to_contain_text('虛構新任務名稱')
            expect(page.locator('[aria-label="重新啟用任務 虛構新任務名稱"]')).to_be_visible()
            self.assertEqual(persisted(page), before)
            page.once('dialog', lambda dialog: dialog.accept())
            page.locator('#resetTasks').click()
            expect(page.locator('[aria-label="重新啟用任務 虛構演練任務"]')).to_be_visible()
            self.assertEqual(persisted(page)['base'], FIXTURE['base'])
            self.assertEqual(persisted(page)['history'], FIXTURE['history'])

    def test_import_registers_tasks_and_filter_uses_saved_rows(self):
        first = '無\n軍T-00000 虛構車長、虛構駕駛 任務：虛構匯入任務'
        second = first.replace('虛構匯入任務', '虛構替換任務')
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            show_import(page, first)
            apply_import(page, accept=False)
            self.assertEqual(stored_text(page), FIXTURE_TEXT)
            apply_import(page)
            self.assertIn({'name': '虛構匯入任務', 'active': True}, persisted(page)['taskCatalogue'])
            open_details(page, 'filterPanel')
            page.locator('#taskFilter').select_option(label='虛構匯入任務')
            expect(page.locator('[data-edit]')).to_have_count(1)
            open_details(page, 'filterPanel')
            page.locator('#taskFilter').select_option(label='未指定任務')
            expect(page.locator('[data-edit]')).to_have_count(0)
            show_import(page, second)
            apply_import(page)
            choice = begin_task_edit(page)
            expect(choice.locator('option', has_text='虛構匯入任務')).to_have_count(1)
            expect(choice.locator('option', has_text='虛構替換任務')).to_have_count(1)
            page.locator('#closeEditor').click()

    def test_task_option_edit_preserves_legacy_record_fields(self):
        old_row = {key: value for key, value in FIXTURE['history'][YESTERDAY][0].items() if key != 'task'}
        original = dict(FIXTURE, history={YESTERDAY: [old_row]}, lastUpdate={'date': YESTERDAY})
        seed = json.dumps(original, ensure_ascii=False)
        with self.app(seed=seed) as (page, _):
            open_task_settings(page)
            page.locator('#taskName').fill('虛構設定任務')
            page.locator('#saveTask').click()
            expect(page.locator('#taskMessage')).to_have_text('已儲存常用任務')
            data = persisted(page)
            self.assertIn({'name': '虛構設定任務', 'active': True}, data.pop('taskCatalogue'))
            self.assertEqual(data, original)
