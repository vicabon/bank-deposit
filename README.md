# 台灣 37 家銀行新臺幣定存瀏覽器（一般牌告 × 優利專案 × 二代健保拆單精算）

專注於**純新臺幣（TWD）**之台灣 37 家銀行定存資訊瀏覽程式，搭配「**雙軌零 Token 優先**」自動化更新引擎，完整託管於 GitHub Pages（全免費、無後端伺服器、僅使用 `gemini` 分支）。

- **線上瀏覽網址**：<https://vicabon.github.io/bank-deposite/>
- **基準總經事件**：台灣央行 2026-12-17 升息半碼（`+0.125%`），重貼現率 `2.125%`（2026-12-18 生效）
- **資料範圍**：37 家台灣銀行純台幣一般牌告利率、大額門檻斷崖／逆勢加碼、現行優利定存專案全條件（不含外幣定存）

---

## 核心功能（4 大分頁・純前端本地運算）

1. **台幣優利定存總覽（預設首頁）**
   - 預設隱藏「**限新戶專屬**」與「**已額滿／已截止**」（可切換開關查看）
   - 高門檻財管（AUM ≥ 300 萬）與特殊資格（55 歲+、專屬名單）以標籤區隔，並提供「一鍵只看一般散戶」篩選
   - 支援天期、免新資金／限新資金、支援月領息、通路（純線上／臨櫃）、銀行類別多維篩選與展開查看完整條件
2. **37 家一般牌告與大額斷崖矩陣**
   - 橫向比較 1M–3Y 一般定存與定期儲蓄存款（固定／機動），自動標亮各天期最高利率
   - 標註每家大額降息斷崖門檻、土銀 2027/02/15 改制公告，以及瑞興 ≥5,000 萬逆勢 2.78%、陽信 ≥1 億 2.10%、台中銀 ≥2,000 萬不降息特例
3. **二代健保（2.11%）× 10% 預扣稅自動拆單精算器**
   - 單次給付利息 **≥ NT$20,000** 扣繳 **2.11% 二代健保補充保費（不可退還）**；**≥ NT$20,010** 預扣 **10% 所得稅**
   - 自動區分「月領息／到期一次（含整存整付複利）」，並為到期一次方案算出安全拆單筆數與金額（建議錯開不同營業日開立）
4. **37 家覆蓋地圖、央行利率史與手動更新中心**
   - Tier A1 / A2 / B / C 排程覆蓋、2027/01/01 銀行合併專區（新光→台新、京城→永豐）
   - 提供 GitHub Actions 手動觸發、IssueOps 指令與選填本地瀏覽器 PAT 觸發

---

## 雙軌零 Token 優先更新架構

| 軌道 | 資料內容 | 機制 | Token 消耗 |
| :--- | :--- | :--- | :---: |
| **Track 1** | 37 家一般牌告利率 | 中央銀行 OpenData API (`cpx.cbc.gov.tw`) / `data.gov.tw` 每日牌告 CSV + 靜態欄位合併 | **永久 0** |
| **Track 2 (Stage 0–4)** | 優利專案效期／額滿／變更 | 每日到期自動掃描、ETag/Last-Modified 304 跳過、額滿關鍵字斷路器、段落 SHA-256 指紋、規則解析器 | **0** |
| **Track 2 (Stage 5)** | 僅限實際變動之 300–800 字微差異 | 可選免費 Micro-Diff 備援鏈 | **極低／可選 0** |

### 免費 Micro-Diff 備援鏈（已排除 2026-07-30 退役之 GitHub Models）

`Gemini 2.5 Flash-Lite` (`GEMINI_API_KEY`) → `Groq` (`GROQ_API_KEY`) → `OpenRouter :free` (`OPENROUTER_API_KEY`) → `Cloudflare Workers AI` (`CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`) → **Zero-API-Key IssueOps**（自動產出差異 Issue 供人工核對）

> 未設定任何 API Key 時，系統仍可完整執行 Track 1 牌告更新、Stage 0 過期清理、額滿斷路器與確定性規則解析。

---

## 手動與定期更新方式

1. **定期自動排程（GitHub Actions）**
   - 每日 00:15（UTC+8）：0-Token 過期專案清理（`expiry_sweep`）
   - 每週一、四 09:30 與每月 1、2 日 10:00（UTC+8）：牌告利率 + Tier A1（16 家高頻優利行）
   - 每週一 10:15（UTC+8）：Tier A2（10 家中頻優利行）
   - 每月 1、15 日 10:30（UTC+8）：Tier B（7 家無常態專案行 0-Token 關鍵字快掃）
2. **手動觸發 `workflow_dispatch`**
   - 前往 `Actions → Update Deposit Data (Zero-Token First) → Run workflow`，選擇 `scope`（`board_rates` / `expiry_sweep` / `tier_a1` / `tier_a2` / `tier_b_scan` / `single_bank` / `all_active` / `validate_only`）與 `llm_mode`。
3. **手機／網頁 IssueOps（免開電腦、0 API Key）**
   - 在任意 Issue 留言：
     - `/update esun --no-llm`：更新單一銀行（零 Token 模式）
     - `/update board_rates`：立即同步 37 家牌告
     - `/mark-full <promo_id>`：立即標記特定優利專案為「已額滿」

---

## 本地開發與測試

```bash
# 1. 驗證資料結構與單元測試
python3 scraper/validator.py
python3 -m unittest discover -s scraper/tests -v

# 2. 啟動前端開發伺服器（自動同步 ../data/*.json 到 web/public/data/）
cd web
npm install
npm run dev

# 3. 建置 GitHub Pages 版本
VITE_BASE_PATH="/bank-deposite/" npm run build
```

> **合規聲明**：更新引擎僅存取公開資訊與開放資料 API，絕不繞過 CAPTCHA、Cloudflare Turnstile、WAF 或登入牆；遇 `403 / 429` 或動態 SPA 阻擋時，會標記為 `blocked_manual_required` 並保留最後一次有效資料。實際利率與承作資格請以各銀行官方網站及當下 App／臨櫃公告為準。
