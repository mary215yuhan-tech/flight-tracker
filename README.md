# 盯票 ✈️

每天自動查機票價格，降價寄 Email 通知。

- 網站：GitHub Pages（index.html、app.js、style.css）
- 每天查價：GitHub Actions（.github/workflows/check-prices.yml，台灣時間早上 7:17）
- 要盯的航線：routes.json
- 價格紀錄：data/prices.json（機器人自動更新，不用改）

## 需要的 Secrets（Settings → Secrets and variables → Actions）

| 名稱 | 內容 |
|---|---|
| GMAIL_USER | 你的 Gmail 地址 |
| GMAIL_APP_PASSWORD | Gmail 應用程式密碼（16 碼） |
| NOTIFY_TO | 通知要寄到哪（可不填，預設寄給 GMAIL_USER） |
| SERPAPI_KEY | SerpApi 金鑰（可不填，fast-flights 壞掉時的備援） |

## 什麼時候會寄信

最低價低於目標價，或是近 30 天最低價時寄一封；之後要再更低才會再寄，價格回升超過 5% 會重新計算。
