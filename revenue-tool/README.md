# BlueOcean 収益ダッシュボード

売上・稼働率・単価（ADR / RevPAR）の分析と、Beds24 の料金の見直しを1つにまとめたツールです。

- **サマリー**：月の売上（予約総額）・稼働率・ADR・RevPAR、前年比・前月比、月次売上の3年推移、予約サイト別構成、施設ランキング、Excel出力
- **料金カレンダー**：施設×日付で「現在価格 → 推奨価格」を表示。根拠（基準価格・曜日・需要・予約ペース・直前）を確認し、選んだものを承認
- **データ・設定**：report5 の取り込み、Beds24 の手動同期、施設ごとの下限/上限価格と集計開始日

構成：Next.js 16（App Router）+ Tailwind CSS 4 を Vercel で公開、データとログインは Supabase（Postgres + Auth）、コードは GitHub。

## 安全のための決まり

- **Beds24 の料金は画面からは書き換わりません。** 画面で「承認」すると承認済みバッチとして保存されるだけです。反映は `npm run apply` で行い、書き込み後に価格を読み戻して一致を確認し、結果を記録します。
- 1回の見直しで変える幅は、現在価格から **±15% まで**（`src/lib/pricing.ts` の `maxStep`）。施設ごとの下限・上限も守ります。
- ゲスト名・メモは保存しません。登録したメールアドレスの人だけがログインして閲覧できます（Supabase の RLS）。

## 数字の定義

| 指標 | 定義 |
|---|---|
| 売上（予約総額） | 予約の価格を泊ごとに按分してその泊の月に計上 ＋ 有料キャンセル（チェックイン月） |
| 稼働率 | 販売泊数 ÷（販売可能泊数 − 売り止め泊数）。売り止め＝オーナー利用・メンテ等（tougou-b / megumi-b で売上0、Beds24 の black） |
| ADR | 宿泊売上 ÷ 販売泊数 |
| RevPAR | 宿泊売上 ÷（販売可能泊数 − 売り止め泊数） |
| 販売可能泊数 | 各施設の「集計開始日」（未設定なら最初の宿泊日）以降の日数 |

データの優先順位：Beds24 の予約が正。report5 は、同じ施設・同じ日程の Beds24 予約が無い場合だけ使います（過去分の補完）。

### 推奨価格の計算（`src/lib/pricing.ts`）

推奨 = 基準価格 × 曜日・祝前日 × 需要 × 予約ペース × 直前割 → ¥100単位に丸め → 下限/上限 → 現在価格±15%

- 基準価格：同じ月の過去3年のADR（直近の年ほど重く：3:2:1）
- 曜日・祝前日：その施設の平日／金曜／土曜・祝前日／繁忙期（年末年始・GW・お盆）のADR比（データが少ないほど1に寄せる）
- 需要：その月の過去の稼働率が85%超なら+5%、50%未満なら−5%
- 予約ペース：今後28日以上の予約済み泊数を前年同時点と比較（Beds24の予約日時が必要）
- 直前割：空室のまま3日以内−12%、7日以内−7%、14日以内−3%

祝日は `src/lib/holidays.ts` に2028年まで入っています。毎年追加してください。

## セットアップ（初回のみ）

### 1. Supabase

1. https://supabase.com で新しいプロジェクトを作成（リージョンは Tokyo 推奨）
2. SQL Editor で `supabase/migrations/20261222000000_init.sql` を実行
3. 利用者を登録：`insert into app_members (email) values ('you@example.com');`
4. Authentication → URL Configuration の Site URL と Redirect URLs に、Vercel の URL（例 `https://xxxx.vercel.app/auth/confirm`）を追加
5. Project Settings → API Keys から URL・Publishable key・Secret key を控える

### 2. Vercel

1. https://vercel.com で GitHub リポジトリをインポート
2. **Root Directory を `revenue-tool`** に設定
3. Environment Variables に `.env.example` の項目を設定（`SUPABASE_SECRET_KEY` と `BEDS24_REFRESH_TOKEN` は Production のみ推奨）
4. デプロイ。毎朝 5:10（JST）に `/api/cron/sync` が自動で Beds24 と同期します（`vercel.json`）

Supabase の値を入れずにデプロイすると、デモデータで動きます。

### 3. Beds24

1. Beds24 → Settings → Account → API で招待コード（invite code）を作成。スコープ：`read:properties` `read:bookings` `read:inventory`（料金反映に `write:inventory`）
2. `POST https://beds24.com/api/v2/authentication/setup`（ヘッダー `code: 招待コード`）で refresh token を取得し、`BEDS24_REFRESH_TOKEN` に設定
3. 「データ・設定」で「過去分も含めて全件を読み直す」にチェックして同期

### 4. 過去3年分の report5（Dropbox）

```bash
cp .env.example .env.local   # 値を入れる
npm run import:dropbox -- --dry-run          # 件数の確認だけ
npm run import:dropbox -- --from 202301      # 取り込み
```

画面の「データ・設定」から report5.xlsx を直接アップロードすることもできます。

## 年度推移

- 決算年度（7月〜翌6月。2026年度 = 2026-07〜2027-06）ごとに、会社全体の売上・泊数・稼働率・ADR・RevPAR、銀行のお金の動き、施設ごとの推移を出します。
- 今の年度は今日までの分を、前年度の同じ期間と比べます。データの開始より前から始まる年度は「一部のみ」とし、前年比を出しません。
- Excel出力にも「年度（全体）」「年度（施設別）」のシートが入ります。

### 今期の着地見込み（`src/lib/forecast.ts`）

「年度推移」のいちばん上に、今期末の売上高・会社の取り分・営業利益・当期純利益・現金残高の見込みを幅つきで出す。

- 予約の売上 ＝ 宿泊済み ＋ 予約済み ＋ これからの見込み（前年の同じ日から後の売れ方。予約日の記録が9割に満たない月は前年の稼働率）
- 銀行の実績がない月は、直近12か月の割合（入金・オーナー支払い・変動費）と直近6か月の平均（人件費・固定費・その他）で延ばす
- 決算書の数字には、過去の年度で測った差（売上の割合、営業利益と会社の取り分の差）で合わせる
- 前期の同じ日の時点の情報だけで同じ計算をして実際と比べ（答え合わせ）、今期の幅を少なくともそのずれまで広げる
- 決算での調整、臨時の支出、新しい施設や借入の予定、これからのキャンセルは入っていない

## 経営・試算（銀行データ）

- 月に1回、「経営・試算」タブで銀行のExcel（例：銀行.xlsx）を取り込みます。複数ファイル・年度ごとの全シートを読み、同じ取引は二重に数えません（日付・時刻・入出金・金額・残高で判定）。
- 摘要（振込先の名前）は保存しません。保存するのは日付・時刻・入出金・金額・残高・分類だけです。
- 初回はSupabaseの SQL Editor で `supabase/migrations/20261224000000_bank.sql` を実行してください。
- 分類（I列）は「宿泊の入金・オーナー支払い・変動費・人件費・固定費・借入・返済・その他・集計しない」にまとめます。初期値は分類名から推定し、画面で変更できます。
- 会社の取り分 = 宿泊の入金 − オーナー支払い − 変動費 − 人件費 − 固定費 − その他（借入・返済と「集計しない」は除く）。
- シミュレーションは直近3か月の平均を基準に、予約データの季節の波で24か月先まで計算します。採用（月給＋社会保険）、管理物件の追加、取得・設備投資（元利均等返済）、単価・稼働率の変化を入れられます。

## 料金の反映（承認後）

```bash
npm run apply -- --latest --dry-run     # 承認済みの最新バッチの内容を確認
npm run apply -- --latest --limit 1     # 初回は1件だけ書き込んで確認
npm run apply -- --latest               # 残りを反映
```

## 開発

```bash
npm install
npm run dev        # http://localhost:3000（Supabase未設定ならデモデータ）
npm test           # 指標・推奨価格・report5読み込みのテスト
npm run typecheck && npm run lint && npm run build
```

| 場所 | 内容 |
|---|---|
| `src/lib/metrics.ts` | 売上・稼働率・ADR・RevPAR |
| `src/lib/pricing.ts` | 推奨価格 |
| `src/lib/import/report5.ts` | report5.xlsx / report.csv の読み込み（列は見出し名で判定） |
| `src/lib/beds24.ts` | Beds24 API v2 クライアント |
| `src/lib/sync/jobs.ts` | 取り込み・同期処理 |
| `src/app/(app)/` | 画面（summary / pricing / data） |
| `scripts/` | Dropbox一括取り込み・Beds24同期・料金反映 |
| `supabase/migrations/` | テーブルとアクセス権 |

## 決算書（損益・財務）

- 「経営・試算」の下の「決算書の取り込み」で、税理士から届く決算書のPDFを選ぶ。貸借対照表・損益計算書・販売費及び一般管理費内訳書のページだけを読み、勘定科目内訳書（取引先や個人の名前が入るページ）は読まない
- 読み取った数字は確認表に出る。検算（売上総利益・営業利益・経常利益・当期純利益の段差、資産＝負債＋純資産、販管費の内訳の合計）がすべて一致するのを確かめてから保存する。同じ年度は置き換え
- スキャンした画像のPDFは文字が無いので読めない。その場合は CSV（行＝項目、列＝期。1行目「項目,第9期,…」、`期`・`開始日`・`終了日` の行と、画面と同じ項目名の行、`販管費:科目名` の行）で取り込む
- 結果は「年度推移」の「決算書（損益・財務）」に出る：損益の推移（利益率・前期比）、財務の安全性（自己資本比率・流動比率・借入金÷月商・債務償還年数）と銀行データの期末残高
- 初回だけ Supabase の SQL Editor で `supabase/migrations/20261225000000_statements.sql` を実行する
