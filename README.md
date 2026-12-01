# 每日派車管理

本機資料專用 PWA，透過 GitHub Pages 發布。固定使用[正式網站](https://love82214.github.io/dispatch-manager/)。

## 匯入文字名單

在「派車」貼上名單並先辨識預覽。可使用正式排組「其他」，自訂名稱可寫成「排組：名稱」。預覽會列出各組車數與待確認項目。

「複製派車結果」和「匯出文字」可貼回程式核對。完整報表會核對列管、分類及排組數量。也可貼上含部分分類或排組的文字，以合併方式套用。若節錄保留了完整報表的標題與總計，可選「辨識為片段合併」。

未標示的派遣狀態預設沿用同車號原值，也可按排組或分類批次指定。可選擇保留既有勾選或重新核對，並決定是否清空此次輸入未填寫的人員及任務。辨識預覽會列出待確認車輛及差異。

要保留所有原始欄位，請在「紀錄」使用「匯出單日完整資料」，再貼上檔案全文。派車頁的匯入會套用至所選日期。所有日期的備份與還原由「設定」管理。

## 固定名單

「設定 → 固定名單管理」可查看、新增、編輯及刪除固定車輛。固定名單修改預設只儲存固定編組，可明確選擇同步今日的異動。已儲存的其他日期可透過「套用至指定日期」獨立更新。合併及完整更換之前會顯示新增、移除及欄位異動。

複製與匯出的固定名單可在同一區域重新匯入。還原檔案時會先檢查內容並顯示差異。撤銷上一次修改會還原固定名單，已套用的日期紀錄會保留。

## 報表格式與車種

「設定 → 報表格式管理」提供精簡明細版、完整明細版及純數量統計版，可即時預覽或儲存常用格式。精簡明細版的每輛車依任務、特殊派遣狀態、一般派車的順序歸類一次。上方的小計預設顯示輕戰、中戰、悍馬，下方一般派車列出全部車種。各種文字輸出會檢查其範圍、車號、分類數量及車種小計。未確認名單以正常派車且未確認的車輛為範圍。

「設定 → 車種管理」可調整車號前綴的顯示名稱及排序。對照變更自當日生效，較早的作業日期使用當時的對照。新增或修改車輛時會自動辨識車種，也可手動指定。報表格式、車種對照與版本通知閱讀狀態保存在本機。

「設定 → 常用任務管理」可新增、改名、排序、停用或重新啟用選項。編輯車輛時成功儲存的新任務也會加入選單。新名稱供之後選用，已儲存的任務維持原名。完整備份包括常用任務設定，舊版備份可與本機已儲存的選項合併。

在「派車」使用「重新核對派車」，確認日期、清除範圍及勾選數量後，可一次取消勾選。畫面會提供撤銷，直到本機派車資料再次變更或頁面重新載入。

## 測試

需要 Python 3.12、Node.js 24、Git 與 Playwright。GitHub Actions 在 PR 及 `main` 執行同一套檢查。

```sh
git fetch origin main --tags
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r tests/requirements.txt
python -m playwright install chromium webkit
python -m tests.static_checks --base origin/main
python -m unittest tests.test_release -v
UPGRADE_BASE_REF=origin/main BROWSER=chromium python -m unittest tests.test_browser tests.test_storage tests.test_history tests.test_roster tests.test_review -v
UPGRADE_BASE_REF=origin/main BROWSER=webkit python -m unittest tests.test_browser tests.test_storage tests.test_history tests.test_roster tests.test_review -v
```

Linux 缺少瀏覽器系統套件時，依 Playwright 指示安裝依賴。若環境已有相容的 Chromium，可為 Chromium 命令設定 `CHROMIUM_EXECUTABLE`。WebKit 檢查需使用 Playwright 提供的瀏覽器。測試啟動暫時的本機網站，使用虛構資料、隔離瀏覽器與前版標籤，涵蓋手機尺寸、資料安全、跨日、舊版升級、離線及不支援 Web Locks 的行為。WebKit 測試不等同實體 iPhone 驗收。

開發規範見 [AGENTS.md](AGENTS.md)。版本資訊見 [VERSION.json](VERSION.json)、[CHANGELOG.md](CHANGELOG.md) 及 [發布與回復手冊](RELEASING.md)。
