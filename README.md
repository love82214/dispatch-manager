# 每日派車管理

本機資料專用 PWA，透過 GitHub Pages 發布。固定使用[正式網站](https://love82214.github.io/dispatch-manager/)。

## 匯入文字名單

在「派車」貼上名單並先辨識預覽。可使用正式排組「其他」，自訂名稱可寫成「排組：名稱」。預覽會列出各組車數與待確認項目。

「複製派車結果」和「匯出文字」提供易讀的名單，貼回程式後可核對辨識預覽。要保留特殊規則等原始欄位，請在「紀錄」使用「匯出單日完整資料」，並將檔案全文貼上。舊版完整名單也可匯入。只更新選定日期時，選擇「只更換選定日期名單」。所有日期的備份與還原由「設定」管理。

「設定 → 顯示 → 報表模式」提供精簡明細版、完整明細版和純數量統計版。精簡版的狀態及任務分類各自按排組列車，並依分類計算各車種數量。下方只列正常派車且未指定任務的車輛。重新匯入時，請貼上包含分類、排組、列管總數和上下兩區的全文。程式從分類標題還原狀態及任務，同一車號的一致資料會合併。欄位衝突或統計不符時須人工核對。未確認名單的範圍為正常派車且未確認的車輛。複製與文字匯出前會核對車號、分類數量及排組車種小計。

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
