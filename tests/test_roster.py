"""Synthetic fixtures for classification, text import and reports."""
import json
from datetime import datetime

from playwright.sync_api import expect

from tests.browser_support import (
    FICTIONAL_ROW, FIXTURE, FIXTURE_TEXT, TODAY, TOMORROW, YESTERDAY, BrowserCase,
    assert_stats, get_download, navigate, persisted, runtime_at, stored_text,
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
    page.once('dialog', lambda dialog: dialog.accept() if accept else dialog.dismiss())
    page.locator('#apply').click()
    if accept:
        expect(page.locator('#toast')).to_have_text('已套用名單')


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
            for line in ('衛：1 輛', '其他：3 輛', '虛構勤務中心：1 輛', '虛構臨勤Ａ｜外勤：1 輛', '待確認：2 輛'):
                expect(page.locator('#parseResult')).to_contain_text(line)
            expect(page.locator('#importWarning')).to_be_visible()
            expect(page.locator('#importWarning')).to_contain_text('2 輛排組待確認')
            expect(page.locator('#importWarning')).to_contain_text('虛構待辨識標題？')
            self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'))
            self.assertEqual(stored_text(page), FIXTURE_TEXT)
            apply_import(page)
            rows = {row['id']: row for row in persisted(page)['rows']}
            expected = ['衛', '其他', '其他', '其他', '虛構勤務中心', '虛構臨勤Ａ｜外勤', '待確認', '待確認']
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
            self.assertIn('其他｜輕戰 1、悍馬 1、軍B 1', report_text)
            page.locator('#nextDate').click()
            show_import(page, report_text.replace('\n', '\r\n'))
            expect(page.locator('#parseResult')).to_contain_text('辨識 7 輛')
            expect(page.locator('#parseResult')).to_contain_text('其他：3 輛')
            expect(page.locator('#importWarning')).to_be_hidden()
            apply_import(page, accept=False)
            self.assertEqual(stored_text(page), baseline)
            apply_import(page)
            self.assertEqual(persisted(page), dict(original, history={**FIXTURE['history'], TOMORROW: rows}))

            expected_groups = ['保', '衛', '其他', '空車', custom]
            navigate(page, 'overview')
            self.assertEqual(page.locator('#groupProgress [data-unit]').evaluate_all(
                'buttons => buttons.map(button => button.dataset.unit)'), expected_groups)
            navigate(page, 'dispatch')
            self.assertEqual(page.locator('#list [data-group]').evaluate_all(
                'details => details.map(item => item.dataset.group)'), expected_groups)
            expect(page.locator('[data-group="其他"] [data-edit]')).to_have_count(3)
            navigate(page, 'statistics')
            expect(page.locator('#stats tbody th')).to_have_text(expected_groups)
            expect(page.locator('#stats tbody tr').filter(has_text='其他').locator('td').last).to_have_text('3')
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
                    expect(page.locator('#importWarning')).to_be_hidden()
                    apply_import(page)
                    self.assertEqual(sorted(persisted(page)['rows'], key=lambda row: row['id']),
                                     sorted(rows, key=lambda row: row['id']))
                    self.assertEqual(persisted(page)['history'], FIXTURE['history'])
                    self.assertEqual(persisted(page)['base'], FIXTURE['base'])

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
                full.replace('虛構測試組｜', '其他｜', 1),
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
                    expect(page.locator('#parseResult')).to_contain_text('其他：1 輛')
                    expect(page.locator('#importWarning')).to_be_hidden()
                    apply_import(page)
                    self.assertEqual(persisted(page), original)

    def test_add_and_edit_menu_offer_other_before_empty_unit(self):
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            navigate(page, 'dispatch')
            for editor in ('#newCar', '[data-edit]'):
                page.locator(editor).click()
                expect(page.locator('#eUnit')).to_have_attribute('list', 'unitOptions')
                options = page.locator('#unitOptions option').evaluate_all('options => options.map(option => option.value)')
                self.assertEqual(options[options.index('衛') + 1:options.index('衛') + 3], ['其他', '空車'])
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

COMPACT_MODE = '報表模式：精簡明細版'
CREW = '左車長、右駕駛'


class ReportSummary(BrowserCase):
    def test_mobile_example_agrees_across_preview_download_and_sharing(self):
        day = '2026-12-01'
        rows = [
            vehicle(f'軍T-{index:05d}', '虛構手機測試排組',
                    status='正常派車' if index < 27 else '不派',
                    task='消防編組' if index < 3 else '')
            for index in range(31)
        ]
        seed = json.dumps(dict(FIXTURE, date=day, rows=rows), ensure_ascii=False)
        expected_totals = [
            f'{day} 派車確認表', COMPACT_MODE,
            '列管31輛 / 應派27輛 / 已派0輛 / 未確認27輛',
        ]
        for width in (320, 390, 430):
            with self.subTest(width=width), self.app(
                width=width, seed=seed, init=CAPTURE_CLIPBOARD,
                time=datetime.fromisoformat(day + 'T12:00:00+08:00')
            ) as (page, _):
                navigate(page, 'settings')
                page.locator('#fontSize').select_option('large')
                expect(page.locator('html')).to_have_css('font-size', '19px')
                expect(page.locator('#reportDetails')).to_have_value('compact')
                navigate(page, 'records')
                page.locator(f'[data-preview-date="{day}"]').click()
                preview = page.locator('#historyText')
                expect(preview).to_be_visible()
                body = preview.text_content()
                head, roster = body.split(f'\n{CREW}\n\n', 1)
                preamble, unavailable, task = head.strip().split('\n\n')
                self.assertEqual(preamble.splitlines(), expected_totals)
                for block, label, indices in ((unavailable, '不派', range(27, 31)), (task, '消防編組', range(3))):
                    lines = block.splitlines()
                    self.assertEqual(lines[:2], [f'【{label}：{len(indices)}輛】', f'虛構手機測試排組｜軍T {len(indices)}'])
                    self.assertEqual([line.split()[1] for line in lines[2:]], [f'軍T-{i:05d}' for i in indices])
                    self.assertTrue(all(line.startswith('☐ ') and '任務：' not in line and '（不派）' not in line for line in lines[2:]))
                self.assertEqual(roster.splitlines()[0], '虛構手機測試排組｜軍T 24')
                self.assertEqual([line.split()[1] for line in roster.splitlines()[1:]],
                                 [f'軍T-{index:05d}' for index in range(3, 27)])
                self.assertTrue(preview.evaluate('pre => pre.scrollWidth <= pre.clientWidth + 1'))
                self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'))

                if width == 320:
                    ordinary = get_download(page, '#export')
                    self.assertEqual(ordinary[1].decode('utf-8-sig'), body)
                    navigate(page, 'overview')
                    self.assertEqual(get_download(page, '[data-quick="export"]'), ordinary)
                    navigate(page, 'records')

                    page.locator('#copy').click()
                    expect(page.locator('#toast')).to_have_text('已複製')
                    self.assertEqual(page.evaluate('window.fixtureClipboardText'), body)
                    self.assertNotRegex(body, r'【派車管理完整名單 v1】|【原始欄位・供重新匯入】|(?m:^[0-9a-f]{8}$)|"checked":')

                    page.evaluate('window.fixtureRejectClipboard = true')
                    page.locator('#copy').click()
                    fallback = page.locator('#copyFallback')
                    expect(fallback).to_be_visible()
                    expect(fallback).to_have_value(body)
                    page.locator('#copyPending').click()
                    expect(fallback).not_to_have_value(body)
                    pending = fallback.input_value()
                    preamble, pending_sections = pending.split('\n\n', 1)
                    self.assertEqual(preamble.splitlines(), [
                        f'{day} 派車確認表', COMPACT_MODE, '統計範圍：正常派車且未確認的車輛',
                        '列管27輛 / 應派27輛 / 已派0輛 / 未確認27輛',
                    ])
                    self.assertIn('【消防編組：3輛】\n虛構手機測試排組｜軍T 3', pending_sections)
                    self.assertEqual(pending.count('☐ 軍T-00000'), 1)
                    self.assertNotIn('軍T-00027', pending)
                    page.evaluate('window.fixtureRejectClipboard = false')
                    page.locator('#copyPending').click()
                    expect(page.locator('#toast')).to_have_text('已複製')
                    self.assertEqual(page.evaluate('window.fixtureClipboardText'), pending)

                self.assertEqual(stored_text(page), seed)

    def test_report_modes_keep_totals_and_recompute_visible_group_counts(self):
        task = '虛構訓練任務'
        rows = [
            vehicle('軍2-00003', '虛構末組', status='待命', task=task),
            vehicle('軍2-00002', '其他', status='待命', task=task),
            vehicle('軍2-00001', '營', status='待命', task=task),
            vehicle('軍2-00000', '保', status='待命', task=task, checked=True),
            vehicle('軍1-00000', '保', task=task),
            vehicle('軍3-00000', '保', task='', checked=True),
            vehicle('軍2-00004', '其他', task=''),
        ]
        seed = json.dumps(dict(FIXTURE, rows=rows), ensure_ascii=False)
        old_preference = """
const keyForDisplay = 'dispatch-mobile-v92-ui';
if (!localStorage.getItem(keyForDisplay)) {
    localStorage.setItem(keyForDisplay, JSON.stringify({reportDetails: 'vehicles'}));
}
"""
        with self.app(width=320, seed=seed, init=CAPTURE_CLIPBOARD + old_preference) as (page, _):
            navigate(page, 'settings')
            expect(page.locator('#reportDetails')).to_have_value('compact')
            navigate(page, 'records')
            page.locator(f'[data-preview-date="{TODAY}"]').click()
            preview = page.locator('#historyText')
            compact = preview.text_content()
            summary, roster = compact.split(f'\n{CREW}\n', 1)
            self.assertIn('列管7輛 / 應派3輛 / 已派1輛 / 未確認2輛', summary)
            status_summary, task_summary = summary.split(f'\n【{task}：5輛】\n', 1)
            special = '☑ 軍2-00000 虛構車長、虛構駕駛 備註：虛構固定備註'
            pending_detail = '☐ 軍1-00000 虛構車長、虛構駕駛 備註：虛構固定備註'
            status_details = status_summary.split('\n【待命：4輛】\n', 1)[1].strip().splitlines()
            self.assertEqual(status_details[:2], ['保｜悍馬 1', special])
            self.assertEqual([line for line in status_details if '｜' in line],
                             ['保｜悍馬 1', '營｜悍馬 1', '其他｜悍馬 1', '虛構末組｜悍馬 1'])
            self.assertEqual(task_summary.strip().splitlines(), ['保｜悍馬 1、輕戰 1', special, pending_detail, *status_details[2:]])
            self.assertEqual([line for line in roster.splitlines() if '｜' in line], ['保｜中戰 1', '其他｜悍馬 1'])
            self.assertEqual([line.split()[1] for line in roster.splitlines() if line.startswith(('☑', '☐'))],
                             ['軍3-00000', '軍2-00004'])

            page.evaluate('window.fixtureRejectClipboard = true')
            page.locator('#copy').click()
            expect(page.locator('#copyFallback')).to_have_value(compact)
            navigate(page, 'settings')
            page.locator('#reportDetails').select_option('full')
            navigate(page, 'records')
            full = preview.text_content()
            full_summary, full_roster = full.split(f'\n{CREW}\n', 1)
            self.assertIn('待命：4輛\n保｜☑ 軍2-00000 虛構車長、虛構駕駛（待命） 任務：虛構訓練任務', full_summary)
            self.assertIn(f'任務 {task}：5輛', full_summary)
            self.assertEqual([line.split('｜', 1)[0] for line in full_roster.splitlines() if '｜' in line],
                             ['保', '營', '其他', '虛構末組'])
            self.assertEqual({line.split()[1] for line in full_roster.splitlines() if line.startswith(('☑', '☐'))},
                             {row['id'] for row in rows})
            navigate(page, 'settings')
            page.locator('#reportDetails').select_option('counts')
            navigate(page, 'records')
            counts = '\n'.join([
                f'{TODAY} 派車確認表', '列管7輛 / 應派3輛 / 已派1輛 / 未確認2輛',
                '待命：4輛', f'任務 {task}：5輛', CREW, full_roster,
            ])
            self.assertEqual(preview.text_content(), counts)
            expect(page.locator('#copyFallback')).to_be_hidden()
            page.locator('#copy').click()
            expect(page.locator('#copyFallback')).to_have_value(counts)
            ordinary = get_download(page, '#export')
            self.assertEqual(ordinary[1].decode('utf-8-sig'), counts)
            navigate(page, 'overview')
            self.assertEqual(get_download(page, '[data-quick="export"]'), ordinary)

            page.reload()
            navigate(page, 'settings')
            expect(page.locator('#reportDetails')).to_have_value('counts')
            navigate(page, 'records')
            page.locator(f'[data-preview-date="{TODAY}"]').click()
            self.assertEqual(preview.text_content(), counts)
            navigate(page, 'settings')
            page.locator('#reportDetails').select_option('compact')
            navigate(page, 'records')
            self.assertEqual(preview.text_content(), compact)
            self.assertEqual(stored_text(page), seed)

    def test_pending_scope_excludes_confirmed_and_special_vehicles_with_the_same_task(self):
        task = '虛構共用任務'
        rows = [
            vehicle('軍1-00000', '保', task=task),
            vehicle('軍1-00001', '保', task=task, checked=True),
            vehicle('軍2-00000', '其他', task=task, status='另有任務'),
        ]
        with self.app(seed=json.dumps(dict(FIXTURE, rows=rows)), init=CAPTURE_CLIPBOARD) as (page, _):
            for mode, occurrences in (('compact', 1), ('full', 2), ('counts', 1)):
                with self.subTest(mode=mode):
                    navigate(page, 'settings')
                    page.locator('#reportDetails').select_option(mode)
                    navigate(page, 'records')
                    page.locator('#copyPending').click()
                    expect(page.locator('#toast')).to_have_text('已複製')
                    pending = page.evaluate('window.fixtureClipboardText')
                    head, _, roster = pending.partition(CREW)
                    self.assertEqual([line for line in head.splitlines() if line and line != COMPACT_MODE
                                      and '｜' not in line and not line.startswith('☐ ')], [
                        f'{TODAY} 派車確認表', '統計範圍：正常派車且未確認的車輛',
                        '列管1輛 / 應派1輛 / 已派0輛 / 未確認1輛',
                        f'【{task}：1輛】' if mode == 'compact' else f'任務 {task}：1輛',
                    ])
                    self.assertNotIn('軍1-00001', pending)
                    self.assertNotIn('軍2-00000', pending)
                    self.assertEqual(pending.count('軍1-00000'), occurrences)
                    self.assertEqual('軍1-00000' in roster, mode != 'compact')
                    if mode == 'compact':
                        show_import(page, pending)
                        expect(page.locator('#parseResult')).to_contain_text('辨識 1 輛')
                        expect(page.locator('#importWarning')).to_be_hidden()
            self.assertEqual(persisted(page)['rows'], rows)

    def test_plain_copy_can_be_reimported_with_visible_fields_and_preview_warnings(self):
        rows = [
            vehicle('軍1-00000', '其他', checked=True, task='虛構補給任務', note='虛構備註\n左車長、右駕駛\n\n虛構第二行',
                    rule={'mon': '虛構週一', 'week': '虛構平日'}),
            vehicle('軍2-00000', '其他', checked=True, status='不派', driver=''),
            vehicle('軍3-00000', '虛構｜勤務中心', status='另有任務', note='虛構交接'),
            vehicle('軍8-00000', '虛構｜勤務中心', status='正常派車', task=''),
            vehicle('軍X-00000', '空車', status='空車', captain='', driver='', task=''),
        ]
        original = dict(FIXTURE, rows=rows)
        with self.app(seed=json.dumps(original), init=CAPTURE_CLIPBOARD) as (page, _):
            navigate(page, 'settings')
            page.locator('#reportDetails').select_option('full')
            navigate(page, 'records')
            page.locator('#copy').click()
            expect(page.locator('#toast')).to_have_text('已複製')
            copied = page.evaluate('window.fixtureClipboardText')
            self.assertIn('其他｜輕戰 1、悍馬 1', copied)
            self.assertIn('任務 虛構補給任務：1輛', copied)
            self.assertIn('☑ 軍2-00000', copied)
            self.assertIn('☐ 軍8-00000', copied)
            divider = '\n左車長、右駕駛\n'
            summary, official = copied.split(divider, 1)
            self.assertIn('備註：虛構備註 ／ 左車長、右駕駛 ／ 虛構第二行', summary)
            self.assertEqual(copied.count('☑ 軍2-00000'), 3)

            page.locator('#nextDate').click()
            for malformed in (summary, summary + '\n' + official):
                show_import(page, malformed)
                expect(page.locator('#importWarning')).to_contain_text('找不到有效的「左車長、右駕駛」分隔列')
                expect(page.locator('#apply')).to_be_disabled()
                self.assertEqual(persisted(page), original)

            show_import(page, summary + divider + official.replace('（另有任務）', '（虛構未知狀態）', 1))
            expect(page.locator('#importWarning')).to_contain_text('無法辨識欄位「虛構未知狀態」')
            self.assertEqual(persisted(page), original)

            repeated = next(line for line in official.splitlines() if line.startswith('☑ 軍2-00000'))
            show_import(page, summary + divider + official.replace(repeated, repeated + '\n' + repeated, 1))
            expect(page.locator('#importWarning')).to_contain_text('重複車號：軍2-00000')
            expect(page.locator('#apply')).to_be_disabled()
            self.assertEqual(persisted(page), original)

            # A chat client can omit the title and the blank line below the divider.
            changed_summary = summary.split('\n', 1)[1].replace('（另有任務）', '（虛構未知狀態）')
            changed_summary += '\n其他｜☑ 軍Q-00000 虛構摘要車長、虛構摘要駕駛'
            official = official.lstrip('\n').replace('其他｜輕戰 1、悍馬 1\n',
                                                    '其他｜輕戰 1、悍馬 1、軍9 1\n☑ 軍9-00000 虛構排除項\n')
            show_import(page, (changed_summary + divider + official).replace('\n', '\r\n'))
            expect(page.locator('#parseResult')).to_contain_text('辨識 5 輛｜排除軍9 1 輛')
            expect(page.locator('#parseResult')).to_contain_text('虛構｜勤務中心：2 輛')
            expect(page.locator('#importWarning')).to_be_hidden()
            apply_import(page)
            saved = persisted(page)
            imported = saved['history'].pop(TOMORROW)
            self.assertEqual(saved, original)
            visible_fields = [{key: value for key, value in row.items() if key != 'rule'} for row in rows]
            self.assertEqual(sorted(imported, key=lambda row: row['id']), sorted(visible_fields, key=lambda row: row['id']))

    def test_compact_report_round_trips_both_sections_and_preserves_original_exports(self):
        task = '虛構任務含備註：字樣\n虛構任務續行'
        special = vehicle('軍2-00000', '保', checked=True, status='待命', task=task,
                          captain='虛構車長（待命）', driver='虛構駕駛、代理',
                          note='虛構備註 C:\\虛構路徑\n左車長、右駕駛\n\n☐ 軍Q-00000 虛構備註字串',
                          rule={'mon': '虛構週一', 'week': '虛構平日'})
        rows = [
            special,
            vehicle('軍1-00000', '營', checked=True, task='', note='虛構無任務\n虛構備註續行'),
            vehicle('軍3-00000', '其他', task='虛構僅任務', note=''),
            vehicle('軍8-00000', '虛構｜車組', status='空車', captain='', driver='', task='', note=''),
            vehicle('軍1-00001', '其他', status='不派', task='待命'),
            vehicle('軍2-00001', '其他', task='任務 待命\\虛構'),
        ]
        original = dict(FIXTURE, rows=rows)
        baseline = json.dumps(original, ensure_ascii=False)
        with self.app(seed=baseline, init=CAPTURE_CLIPBOARD) as (page, _):
            navigate(page, 'records')
            page.locator('#copy').click()
            expect(page.locator('#toast')).to_have_text('已複製')
            compact = page.evaluate('window.fixtureClipboardText')
            summary, roster = compact.split(f'\n{CREW}\n', 1)
            self.assertEqual(summary.count('軍2-00000'), 2)
            self.assertIn('↳ 左車長、右駕駛', summary)
            self.assertIn('【空車：1輛】\n虛構｜車組｜野救 1\n☐ 軍8-00000\n', summary)
            self.assertIn('【任務 待命：1輛】', summary)
            self.assertIn('【任務 任務 待命\\\\虛構：1輛】', summary)
            self.assertFalse(any('任務：' in line for line in summary.splitlines() if line.startswith(('☑', '☐'))))
            self.assertEqual([line for line in roster.splitlines() if '｜' in line], ['營｜輕戰 1'])
            self.assertIn('☑ 軍1-00000', roster)
            self.assertNotRegex(compact, r'【派車管理完整名單 v1】|【原始欄位・供重新匯入】|"checked":')

            _, complete_file = get_download(page, '#exportFull')
            complete, fields = complete_file.decode('utf-8-sig').split('\n\n【原始欄位・供重新匯入】\n', 1)
            complete_roster = complete.split(f'\n{CREW}\n', 1)[1]
            for row in rows:
                self.assertIn(row['id'], complete_roster)
            self.assertEqual(json.loads(fields.split('\n', 1)[1]), rows)
            navigate(page, 'settings')
            _, backup_file = get_download(page, '#backup')
            self.assertEqual(json.loads(backup_file), original)
            self.assertEqual(stored_text(page), baseline)

            page.locator('#nextDate').click()
            # Sharing apps can remove the title and normalize line endings.
            shared = compact.split('\n', 1)[1].replace('\n', '\r\n')
            show_import(page, shared)
            expect(page.locator('#parseResult')).to_contain_text('辨識 6 輛｜排除軍9 0 輛')
            expect(page.locator('#importWarning')).to_be_hidden()
            self.assertEqual(stored_text(page), baseline)
            apply_import(page)
            saved = persisted(page)
            imported = saved['history'].pop(TOMORROW)
            self.assertEqual(saved, original)
            expected = [{key: value for key, value in row.items() if key != 'rule'} for row in rows]
            self.assertEqual(sorted(imported, key=lambda row: row['id']), sorted(expected, key=lambda row: row['id']))

    def test_grouped_compact_import_blocks_field_conflicts_and_inconsistent_statistics(self):
        original = dict(FIXTURE, rows=[
            vehicle('軍2-00000', '保', checked=True, status='待命', task='虛構共用任務'),
            vehicle('軍1-00000', '營', task=''),
        ])
        baseline = json.dumps(original, ensure_ascii=False)
        with self.app(seed=baseline) as (page, _):
            navigate(page, 'records')
            _, contents = get_download(page, '#export')
            report = contents.decode('utf-8-sig')
            entry = next(line for line in report.splitlines() if line.startswith('☑ 軍2-00000 '))
            cases = (
                (entry, entry.replace('☑', '☐'), '軍2-00000 的勾選有衝突'),
                (entry, entry.replace('虛構固定備註', '虛構另一筆備註'), '軍2-00000 的備註有衝突'),
                (entry, entry.replace('虛構車長、虛構駕駛', '虛構車長、虛構駕駛（正常派車）'), '須由分類標題提供'),
                ('保｜悍馬 1', '營｜悍馬 1', '軍2-00000 的排組有衝突'),
                ('保｜悍馬 1', '保｜輕戰 1', '排組「保」的車種小計與實際車輛不符'),
                ('【待命：1輛】', '【待命：2輛】', '分類「待命」標示 2 輛，辨識到 1 輛'),
                ('未確認1輛', '未確認2輛', '統計與車輛明細不符'),
                ('營｜輕戰 1\n☐ 軍1-00000', '營｜輕戰 1\n☐ 軍9-00000', '報表列管 2 輛，辨識到 1 輛'),
                (f'\n{CREW}\n', '\n', '找不到完整的列管統計與「左車長、右駕駛」分隔列'),
            )
            for before, after, warning in cases:
                with self.subTest(warning=warning):
                    self.assertIn(before, report)
                    show_import(page, report.replace(before, after, 1))
                    expect(page.locator('#importWarning')).to_contain_text(warning)
                    expect(page.locator('#apply')).to_be_disabled()
                    self.assertEqual(stored_text(page), baseline)

            # Two different status or task headings cannot both assign the same field.
            for heading, conflicting in (('【待命：1輛】', '【不派：1輛】'), ('【虛構共用任務：1輛】', '【虛構另一任務：1輛】')):
                extra = f'{conflicting}\n保｜悍馬 1\n{entry}\n\n'
                show_import(page, report.replace(heading, extra + heading, 1))
                expect(page.locator('#importWarning')).to_contain_text('有衝突，請人工核對')
                expect(page.locator('#apply')).to_be_disabled()
                self.assertEqual(stored_text(page), baseline)

            show_import(page, report.replace('軍2-00000', '軍２－０００００', 1))
            expect(page.locator('#parseResult')).to_contain_text('辨識 2 輛')
            expect(page.locator('#importWarning')).to_be_hidden()
            expect(page.locator('#apply')).to_be_enabled()

    def test_compact_roster_without_classifications_still_checks_type_counts(self):
        seed = json.dumps(dict(FIXTURE, rows=[
            vehicle('軍1-00000', '保', checked=True, task=''),
            vehicle('軍2-00000', '保', task=''),
        ]), ensure_ascii=False)
        with self.app(seed=seed) as (page, _):
            navigate(page, 'records')
            _, contents = get_download(page, '#export')
            report = contents.decode('utf-8-sig')
            self.assertNotIn('【', report)
            self.assertIn('保｜輕戰 1、悍馬 1', report)
            show_import(page, report.replace('保｜輕戰 1、悍馬 1', '保｜中戰 1、悍馬 1'))
            expect(page.locator('#importWarning')).to_contain_text('排組「保」的車種小計與實際車輛不符')
            expect(page.locator('#apply')).to_be_disabled()
            show_import(page, report)
            expect(page.locator('#importWarning')).to_be_hidden()
            expect(page.locator('#apply')).to_be_enabled()
            self.assertEqual(stored_text(page), seed)

    def test_output_validation_checks_rendered_ids_classifications_types_and_pending_scope(self):
        rows = [
            vehicle('軍2-00000', '保', checked=True, status='待命', task='虛構共用任務'),
            vehicle('軍1-00000', '營', task='', checked=True),
            vehicle('軍1-00001', '營', task=''),
            vehicle('軍3-00000', '營', task=''),
        ]
        baseline = json.dumps(dict(FIXTURE, rows=rows), ensure_ascii=False)
        with self.app(seed=baseline, init=CAPTURE_CLIPBOARD) as (page, _):
            navigate(page, 'records')
            page.locator('#copy').click()
            expect(page.locator('#toast')).to_have_text('已複製')
            previous_text = page.evaluate('window.fixtureClipboardText')
            page.evaluate('window.fixtureRejectClipboard = true')
            page.locator('#copy').click()
            expect(page.locator('#copyFallback')).to_be_visible()
            page.evaluate('''() => {
                window.fixtureDownloads = [];
                download = name => window.fixtureDownloads.push(name);
                window.originalRowText = rosterVehicleText;
                rosterVehicleText = (car, options) => window.originalRowText(car, options)
                    .replace('軍2-00000', '軍2-00009');
            }''')
            page.locator('#copy').click()
            expect(page.locator('#toast')).to_contain_text('整份報表的車號或排組與來源資料不符')
            expect(page.locator('#copyFallback')).to_be_hidden()
            expect(page.locator('#copyFallback')).to_have_value('')
            page.locator('#export').click()
            page.locator(f'[data-preview-date="{TODAY}"]').click()
            expect(page.locator('#historyText')).to_contain_text('報表預覽已停止')
            navigate(page, 'overview')
            page.locator('[data-quick="export"]').click()
            expect(page.locator('#toast')).to_contain_text('報表輸出已停止')
            self.assertEqual(page.evaluate('window.fixtureDownloads'), [])

            page.evaluate('''() => {
                rosterVehicleText = window.originalRowText;
                window.originalTaskGroups = taskGroups;
                taskGroups = () => new Map();
            }''')
            navigate(page, 'records')
            page.locator('#copy').click()
            expect(page.locator('#toast')).to_contain_text('報表缺少派遣狀態或任務分類')
            page.evaluate('''() => {
                taskGroups = window.originalTaskGroups;
                window.originalPending = filters.pending;
                filters.pending = () => true;
            }''')
            page.locator('#copyPending').click()
            expect(page.locator('#toast')).to_contain_text('整份報表的車號或排組與來源資料不符')
            page.evaluate('''() => {
                filters.pending = window.originalPending;
                const original = vehicleCounts;
                vehicleCounts = (cars, names) => {
                    const totals = original(cars, names);
                    if (totals.has('輕戰') && totals.has('中戰')) {
                        totals.set('輕戰', 1);
                        totals.set('中戰', 2);
                    }
                    return totals;
                };
            }''')
            for mode in ('compact', 'full', 'counts'):
                with self.subTest(mode=mode):
                    navigate(page, 'settings')
                    page.locator('#reportDetails').select_option(mode)
                    navigate(page, 'records')
                    page.locator('#copy').click()
                    expect(page.locator('#toast')).to_contain_text('排組「營」的車種小計與實際車輛不符')
            self.assertEqual(page.evaluate('window.fixtureClipboardText'), previous_text)
            self.assertEqual(stored_text(page), baseline)

    def test_v98_compact_report_merges_consistent_copies_and_blocks_conflicts_or_missing_rows(self):
        rows = [
            vehicle('軍2-00000', '保', checked=True, status='待命', task='虛構共用任務'),
            vehicle('軍1-00000', '營', task=''),
        ]
        original = dict(FIXTURE, rows=rows)
        baseline = json.dumps(original, ensure_ascii=False)
        with runtime_at('v9.8') as previous:
            with self.app(seed=baseline, previous=previous) as (page, _):
                navigate(page, 'records')
                _, contents = get_download(page, '#export')
        with self.app(seed=baseline) as (page, _):
            compact = contents.decode('utf-8-sig')
            divider = f'\n{CREW}\n'
            summary, roster = compact.split(divider, 1)
            entry = next(line for line in summary.splitlines() if line.startswith('保｜☑ 軍2-00000 '))
            cases = (
                ('勾選', '☑', '☐'),
                ('排組', '保｜', '其他｜'),
                ('派遣狀態', '（待命）', '（不派）'),
                ('車長', '虛構車長', '虛構異動車長'),
                ('駕駛', '虛構駕駛', '虛構異動駕駛'),
                ('任務', '虛構共用任務', '虛構不同任務'),
                ('備註', '虛構固定備註', '虛構不同備註'),
            )
            for field, previous, changed in cases:
                with self.subTest(field=field):
                    show_import(page, compact.replace(entry, entry.replace(previous, changed), 1))
                    expect(page.locator('#importWarning')).to_contain_text(f'軍2-00000 的{field}有衝突，請人工核對')
                    expect(page.locator('#apply')).to_be_disabled()
                    self.assertEqual(stored_text(page), baseline)

            show_import(page, compact.replace('\n待命：1輛', '\n不派：1輛', 1))
            expect(page.locator('#importWarning')).to_contain_text('軍2-00000 的車輛明細與摘要分類有衝突')
            expect(page.locator('#apply')).to_be_disabled()

            for incomplete, warning in (
                (summary + divider, '報表列管 2 輛，辨識到 1 輛'),
                (compact.replace('軍1-00000', '軍9-00000', 1), '報表列管 2 輛，辨識到 1 輛'),
                (compact.replace(COMPACT_MODE + '\n', '', 1), '報表列管 2 輛，辨識到 1 輛'),
                (compact.replace(divider, '\n', 1), '找不到有效的「左車長、右駕駛」分隔列'),
                (compact.replace('列管2輛 / 應派1輛 / 已派0輛 / 未確認1輛\n', '', 1), '精簡明細版缺少列管總數'),
            ):
                with self.subTest(warning=warning):
                    show_import(page, incomplete)
                    expect(page.locator('#importWarning')).to_contain_text(warning)
                    expect(page.locator('#apply')).to_be_disabled()
                    self.assertEqual(stored_text(page), baseline)

            # A consistent copy in the grouped roster counts once, including if the vehicle ID is normalized.
            lower_copy = entry.split('｜', 1)[1].replace('軍2-00000', '軍２－０００００')
            additional = '\n\n保｜悍馬 1\n' + lower_copy
            show_import(page, summary + divider + roster + additional.replace('虛構固定備註', '虛構不同備註'))
            expect(page.locator('#importWarning')).to_contain_text('軍2-00000 的備註有衝突')
            expect(page.locator('#apply')).to_be_disabled()
            self.assertEqual(stored_text(page), baseline)
            show_import(page, compact + additional + '\n' + lower_copy)
            expect(page.locator('#parseResult')).to_contain_text('辨識 2 輛')
            expect(page.locator('#importWarning')).to_be_hidden()
            expect(page.locator('#apply')).to_be_enabled()
            self.assertEqual(stored_text(page), baseline)

    def test_zeros_are_hidden_and_summary_order_keeps_chart_counts(self):
        statuses = ['正常派車', '臨時不派', '另有任務', '待命', '故障維修', '空車']
        rows = [
            vehicle(f'軍T-{index:05d}', '虛構摘要排組', status=status, checked=index == 0, task='')
            for index, status in enumerate(statuses)
        ]
        with_tasks = [dict(row) for row in rows]
        with_tasks[0]['task'] = '虛構未來新增任務'
        with_tasks[1]['task'] = '營外加油'
        histories = {YESTERDAY: with_tasks, TOMORROW: rows}
        seed = json.dumps(dict(FIXTURE, rows=[], history=histories), ensure_ascii=False)
        with self.app(seed=seed) as (page, _):
            navigate(page, 'settings')
            page.locator('#reportDetails').select_option('counts')
            navigate(page, 'records')
            page.locator(f'[data-preview-date="{TODAY}"]').click()
            preview = page.locator('#historyText')
            self.assertEqual(preview.text_content().splitlines(), [
                f'{TODAY} 派車確認表',
                '列管0輛 / 應派0輛 / 已派0輛 / 未確認0輛',
                '左車長、右駕駛',
            ])

            for date, tasks in (
                (YESTERDAY, ['任務 營外加油：1輛', '任務 虛構未來新增任務：1輛']),
                (TOMORROW, []),
            ):
                page.locator(f'[data-preview-date="{date}"]').click()
                self.assertEqual(preview.text_content().split('\n\n', 1)[0].splitlines(), [
                    f'{date} 派車確認表',
                    '列管6輛 / 應派1輛 / 已派1輛 / 未確認0輛',
                    *(f'{status}：1輛' for status in statuses[1:]),
                    *tasks, '左車長、右駕駛',
                ])

            page.locator(f'[data-date="{TOMORROW}"]').click()
            navigate(page, 'statistics')
            assert_stats(page, len(rows))
            expect(page.locator('#taskStats .chart-row').filter(has_text='營外加油').locator('b')).to_have_text('0 輛')
            self.assertEqual(stored_text(page), seed)
