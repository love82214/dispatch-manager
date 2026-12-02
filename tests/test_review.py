"""Bulk confirmation changes must be atomic and scoped to saved records."""
import json
from copy import deepcopy

from playwright.sync_api import expect

from tests.browser_support import (
    open_details,
    DENY_WRITES, FICTIONAL_ROW, FIXTURE, FIXTURE_TEXT, KEY, NOW, TODAY, TOMORROW, YESTERDAY, BrowserCase,
    hold_write_lock, navigate, persisted, stored_text, wait_for_writes, warn,
)


REVIEW_ROWS = [
    dict(FICTIONAL_ROW, checked=True, unit='其他', rule={'mon': '虛構週一', 'week': '虛構平日'}),
    dict(FICTIONAL_ROW, id='軍2-00000', unit='其他', checked=True, status='另有任務', note='虛構異動'),
    dict(FICTIONAL_ROW, id='軍8-00000', unit='衛', checked=True, status='不派'),
    dict(FICTIONAL_ROW, id='軍A-00000', unit='空車', checked=True, status='空車'),
    dict(FICTIONAL_ROW, id='軍B-00000', unit='虛構未勾選組'),
]


def start_review(page, date, count):
    page.locator('#startReview').click()
    expect(page.locator('#reviewDialog')).to_be_visible()
    expect(page.locator('#reviewDate')).to_contain_text(f'作業日期 {date}')
    expect(page.locator('#reviewUnit').locator('option:checked')).to_have_text('全部排組')
    expect(page.locator('#reviewCount')).to_have_text(f'將取消 {count} 輛勾選。')


def clear_checks(page, scope, count):
    page.locator('#confirmReview').click()
    expect(page.locator('#reviewDialog')).to_be_hidden()
    expect(page.locator('#reviewUndoInfo')).to_contain_text(f'・{scope}・已取消 {count} 輛勾選')


class ReviewChecks(BrowserCase):
    def test_all_checks_ignore_filters_and_preserve_unmigrated_fields(self):
        original = deepcopy(dict(FIXTURE, rows=REVIEW_ROWS, lastUpdate={'date': YESTERDAY}))
        for row in [original['base'][0], original['rows'][1], original['history'][YESTERDAY][0]]:
            del row['task']
        raw = json.dumps(original)
        with self.app(seed=raw, width=320) as (page, _):
            navigate(page, 'settings')
            open_details(page, 'displaySettings')
            page.locator('#fontSize').select_option('large')
            open_details(page, 'displaySettings')
            page.locator('#theme').select_option('dark')
            ui_key = 'dispatch-mobile-v92-ui'
            navigate(page, 'dispatch')
            open_details(page, 'filterPanel')
            page.locator('#unit').select_option('無')
            open_details(page, 'filterPanel')
            page.locator('[data-filter="pending"]').click()
            page.locator('#search').fill('虛構無匹配字串')
            expect(page.locator('#list [data-check]')).to_have_count(0)
            preferences = page.evaluate('key => localStorage.getItem(key)', ui_key)

            start_review(page, TODAY, 4)
            expect(page.locator('#reviewUnit option')).to_have_text([
                '全部排組', '衛', '無', '空車', '虛構未勾選組', '多個指定排組', '指定車輛', '目前篩選結果'
            ])
            page.set_viewport_size({'width': 320, 'height': 390})
            expect(page.locator('#cancelReview')).to_be_in_viewport()
            expect(page.locator('#confirmReview')).to_be_in_viewport()
            self.assertTrue(page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'))
            page.locator('#reviewUnit').select_option(label='虛構未勾選組')
            expect(page.locator('#reviewCount')).to_contain_text('沒有已勾選的車輛')
            expect(page.locator('#confirmReview')).to_be_disabled()
            page.locator('#cancelReview').click()
            self.assertEqual(stored_text(page), raw)

            start_review(page, TODAY, 4)
            clear_checks(page, '全部排組', 4)
            expected = dict(original, rows=[dict(row, checked=False) for row in original['rows']])
            self.assertEqual(persisted(page), expected)
            expect(page.locator('#startReview')).to_be_enabled()
            self.assertEqual(page.evaluate('key => localStorage.getItem(key)', ui_key), preferences)
            page.locator('#undoReview').click()
            expect(page.locator('#reviewUndo')).to_be_hidden()
            self.assertEqual(persisted(page), original)

    def test_scoped_clear_and_undo_are_bound_to_the_original_date(self):
        original = dict(FIXTURE, history={**FIXTURE['history'], YESTERDAY: REVIEW_ROWS})
        with self.app(seed=json.dumps(original)) as (page, _):
            page.locator('#prevDate').click()
            navigate(page, 'dispatch')
            start_review(page, YESTERDAY, 4)
            page.locator('#reviewUnit').select_option(label='無')
            expect(page.locator('#reviewCount')).to_have_text('將取消 2 輛勾選。')
            clear_checks(page, '無', 2)
            remaining = [dict(row, checked=row['checked'] and row['unit'] != '其他') for row in REVIEW_ROWS]
            self.assertEqual(persisted(page), dict(original, history={**original['history'], YESTERDAY: remaining}))
            page.locator('#goToday').click()
            expect(page.locator('#workDate')).to_have_value(TODAY)
            expect(page.locator('#reviewUndoInfo')).to_contain_text(YESTERDAY)
            page.locator('#undoReview').click()
            expect(page.locator('#toast')).to_contain_text(f'{YESTERDAY}・無')
            self.assertEqual(persisted(page), original)
            expect(page.locator('#workDate')).to_have_value(TODAY)

    def test_preview_and_saved_unchecked_day_never_create_or_modify_a_record(self):
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            navigate(page, 'dispatch')
            for date, saved in ((TOMORROW, False), (min(FIXTURE['history']), True)):
                with self.subTest(date=date):
                    page.locator('#workDate').fill(date)
                    status = expect(page.locator('#recordStatus'))
                    if saved:
                        status.to_be_hidden()
                    else:
                        status.to_be_visible()
                    page.locator('#startReview').click()
                    expect(page.locator('#confirmReview')).to_be_disabled()
                    page.locator('#cancelReview').click()
                    expect(page.locator('#reviewDialog')).to_be_hidden()
                    self.assertEqual(stored_text(page), FIXTURE_TEXT)

    def test_cancel_and_midnight_abort_queued_clear(self):
        for cancel in (True, False):
            with self.subTest(cancel=cancel), self.app(
                seed=FIXTURE_TEXT, time=NOW.replace(hour=23, minute=58), ticking=True
            ) as (page, _):
                navigate(page, 'dispatch')
                start_review(page, TODAY, 1)
                with hold_write_lock(page):
                    page.locator('#confirmReview').click()
                    wait_for_writes(page, 1)
                    if cancel:
                        page.locator('#cancelReview').click()
                    else:
                        page.clock.fast_forward(125000)
                page.evaluate('key => navigator.locks.request(key, () => {})', KEY)
                expect(page.locator('#reviewDialog')).to_be_hidden()
                expect(page.locator('#workDate')).to_have_value(TODAY if cancel else TOMORROW)
                expect(page.locator('#reviewUndo')).to_be_hidden()
                self.assertEqual(stored_text(page), FIXTURE_TEXT)

    def test_failed_clear_does_not_offer_undo_and_failed_undo_can_retry(self):
        with self.app(seed=FIXTURE_TEXT, init=DENY_WRITES) as (page, _):
            navigate(page, 'dispatch')
            start_review(page, TODAY, 1)
            page.locator('#confirmReview').click()
            expect(page.locator('#reviewDialog')).to_be_hidden()
            warn(page, '本機儲存失敗')
            expect(page.locator('#reviewUndo')).to_be_hidden()
            expect(page.locator('#toast')).to_be_hidden()
            self.assertEqual(stored_text(page), FIXTURE_TEXT)

            page.evaluate('window.rejectWrites = false')
            start_review(page, TODAY, 1)
            clear_checks(page, '全部排組', 1)
            saved = stored_text(page)
            page.evaluate('window.rejectWrites = true')
            page.locator('#undoReview').click()
            warn(page, '本機儲存失敗')
            expect(page.locator('#reviewUndo')).to_be_visible()
            expect(page.locator('#toast')).to_be_hidden()
            self.assertEqual(stored_text(page), saved)
            page.evaluate('window.rejectWrites = false')
            page.locator('#undoReview').click()
            expect(page.locator('#reviewUndo')).to_be_hidden()
            self.assertEqual(persisted(page), FIXTURE)

    def test_new_local_change_invalidates_undo_even_if_values_are_set_back(self):
        with self.app(seed=FIXTURE_TEXT) as (page, _):
            navigate(page, 'dispatch')
            start_review(page, TODAY, 1)
            clear_checks(page, '全部排組', 1)
            cleared = stored_text(page)
            page.locator('[data-check]').check()
            expect(page.locator('#reviewUndo')).to_be_hidden()
            self.assertEqual(persisted(page), FIXTURE)
            page.locator('[data-check]').uncheck()
            page.wait_for_function('([key, text]) => localStorage.getItem(key) === text', arg=[KEY, cleared])
            expect(page.locator('#reviewUndo')).to_be_hidden()

    def test_queued_clear_or_undo_does_not_overwrite_another_tab(self):
        for undo in (False, True):
            with self.subTest(undo=undo), self.app(seed=FIXTURE_TEXT) as (page, context):
                navigate(page, 'dispatch')
                if undo:
                    start_review(page, TODAY, 1)
                    clear_checks(page, '全部排組', 1)
                other = context.new_page()
                other.clock.set_fixed_time(NOW)
                other.goto(self.server.url)
                other.locator('#prevDate').click()
                navigate(other, 'dispatch')
                if not undo:
                    start_review(page, TODAY, 1)
                page.evaluate('''([key, prior]) => {
                    const get = Storage.prototype.getItem;
                    Storage.prototype.getItem = function(name) {
                        return name === key ? prior : get.call(this, name);
                    };
                }''', [KEY, stored_text(page)])
                with hold_write_lock(page):
                    other.locator('[data-check]').click()
                    wait_for_writes(page, 1)
                    page.locator('#undoReview' if undo else '#confirmReview').click()
                    wait_for_writes(page, 2)
                warn(page, '另一個分頁已變更')
                expect(page.locator('#reviewUndo')).to_be_hidden()
                expect(page.locator('#reviewDialog')).to_be_hidden()
                expect(page.locator('#startReview')).to_be_disabled()
                expected = deepcopy(FIXTURE)
                expected['rows'][0]['checked'] = not undo
                expected['history'][YESTERDAY][0]['checked'] = False
                self.assertEqual(persisted(other), expected)

    def test_storage_events_invalidate_undo_if_another_tab_restores_same_value(self):
        with self.app(seed=FIXTURE_TEXT) as (page, context):
            navigate(page, 'dispatch')
            start_review(page, TODAY, 1)
            clear_checks(page, '全部排組', 1)
            cleared = stored_text(page)
            other = context.new_page()
            other.goto(self.server.url)
            other.evaluate('''key => navigator.locks.request(key, () => {
                const saved = localStorage.getItem(key);
                const changed = JSON.parse(saved);
                changed.rows[0].note = '虛構暫時異動';
                localStorage.setItem(key, JSON.stringify(changed));
                localStorage.setItem(key, saved);
            })''', KEY)
            expect(page.locator('#reviewUndo')).to_be_hidden()
            self.assertEqual(stored_text(page), cleared)
