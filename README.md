# NBA Fantasy 聯盟分析

這是本機唯讀網頁。可以直接開啟 index.html 按「查看範例」。

## 連結正式 Yahoo 聯盟

1. 安裝 Node.js 22 或以上。此專案不用安裝套件。
2. 到 Yahoo Developer Network 建立應用程式並取得 Fantasy Sports Read 的授權。Yahoo 若要求額外審核，需先完成這一步。將 OAuth callback 設為你的確切回呼網址，路徑使用 /callback。
3. 在 PowerShell 工作階段設定 YAHOO_CLIENT_ID、YAHOO_CLIENT_SECRET 與 YAHOO_REDIRECT_URI，再執行 node server.mjs，從 http://localhost:8787 開啟網頁。請勿把密鑰貼到聊天或提交到 Git。
4. 如果 Yahoo 接受 http://localhost:8787/callback，回呼可直接使用本機網址。如果該應用程式要求 HTTPS 網域，需先設定由你掌控的 HTTPS 反向代理，將同一受保護的 HTTPS 網址指向本機 8787。用該 HTTPS 網址開啟網頁並登入，讓 OAuth 的狀態 Cookie 與 callback 使用相同來源。此專案的授權是單人使用，若轉發到遠端，代理必須有使用者驗證，不要把服務直接公開。
5. 按「連結 Yahoo Fantasy」，在 Yahoo 授權頁完成登入，回到網頁選聯盟。OAuth Token 保存在本機 .yahoo-token.json。刪除本機 Token 之前，先關閉服務。也可在 Yahoo 帳戶撤銷授權。

PowerShell 啟動範例：

    $env:YAHOO_CLIENT_ID = '你的 Client ID'
    $env:YAHOO_CLIENT_SECRET = '你的 Client Secret'
    $env:YAHOO_REDIRECT_URI = '你在 Yahoo 登記的完整回呼網址'
    node server.mjs

## 更新與排行

- 伺服器開著且 Yahoo 授權有效時，每天台灣時間 21:00 左右會查各聯盟的自由球員和待認領球員。程式每五分鐘檢查時段，失敗重試。每天第一次開頁也會更新，並有「重新查詢」按鈕。伺服器停止時不會背景更新。
- Yahoo Fantasy Players 頁的 Adds 欄位可貼入網頁，格式為每行「球員全名、Tab、數字」。當天匯入的數字優先排行。沒有當天匯入資料時，以 Yahoo API 返回的近期聯盟交易計算 ADD 排序，並在介面顯示來源。自由球員清單本身仍向 Yahoo API 查詢。
- 展開球員可看近 8 場 ESPN 例行賽實際出賽。補強與交易分析會比較同聯盟陣容及當前自由球員，分類制估算近期短板，積分制在 Yahoo 回傳完整計分權重時比較。球員數據缺漏及可評估人數會顯示在分析區。交易建議是用近期數據提出的討論起點。

資料文件　
- https://sports.yahoo.com/developer/docs/
- https://developer.yahoo.com/oauth2/guide/
- https://sportsdataverse-py.sportsdataverse.org/docs/0.2.0/nba/reference/web

