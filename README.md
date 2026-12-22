# EdgeLog

Trading journal and analytics web app for day, swing and prop-firm traders. Multi-user (each user's data is private via Supabase Row Level Security). First data source: MetaTrader 5 (FundedNext) trade history reports plus the user's own MT5 1-minute bar exports.

**Stack:** Next.js 15 (App Router, client components) · React 19 · TypeScript · plain CSS (`src/app/globals.css`, no Tailwind) · Supabase (Postgres, Auth, Storage, supabase-js with the public anon key only) · Vercel (auto-deploys on every push to `main`) · exceljs (server side, in the import API route).

**Repo:** github.com/Yash-25412/Edgelog · **Owner:** Yash (not a developer: give literal, click-by-click steps for GitHub / Supabase / Vercel).

> **AI assistants / new developers: start here.** Read this file top to bottom, then `AGENTS.md` (how to work with the owner, engineering rules, how to verify). Then `supabase/migrations/` in order (the full schema) and `tests/` (the domain rules as executable examples). Update the "Status", "Backlog" and "Decisions" sections in the same commit as any change.

## Status

| Stage | What | State |
|---|---|---|
| 0 | Repo, Supabase, Vercel, email/password login | Done, live |
| 1 | MT5 report import (xlsx), trade engine, schema | Done. Reconciles exactly with MetaTrader's own totals |
| 2 | Dashboard: KPIs, interactive equity curve, calendar, account switcher | Done |
| 3 | Journal + analytics (edge tab) | Done |
| 3b | Per-trade chart | Done. Now the same canvas chart as the Live chart, framed on the trade and built from the `candles` table; the old 100-candle SVG snapshot is only a fallback. Level marking deliberately not built (needs the user's strategy rules first) |
| 3c | **Live chart**: all candles, timeframes 1m-1D, long/short boxes, jump from trades list | Done (needs `0004` SQL) |
| 3d | **Setups list**: editable, grouped, rule notes, several per trade | Done (needs `0004` SQL). Superseded by 3f |
| 3f | **Strategy area** (`/strategy`, replaces `/setups`): strategy summary + core principles, trade workflow, open questions, numbered rules by section (each with a picture), setups with checklist / entry / stop / target / rule links and any number of screenshots (name + description each), glossary; search; import/export as a *strategy pack* (.zip) | Built on branch `strategy-area` (needs `0009` SQL). Tested: build, unit tests, RLS in local Postgres, full import/edit/upload/export flow in Chromium against a mock Supabase. Not yet tested against the real Supabase project |
| 3e | Manual trade entry, delete trade, filters + hover preview on Trades tab, animated dashboard | Done |
| 4 | **MT5 auto-sync**: EdgeLogSync.mq5 expert advisor in the user's terminal posts closed deals + 1-minute candles to `/api/mt5/sync` with a per-account sync key; per-key date-time range; key bound to one MT5 login | Done and live (0005-0008). Compiled and syncing in the owner's MT5 (Dec 2026). Does not work from MT5 mobile apps (they cannot run EAs); a cloud bridge (e.g. MetaApi with the investor password) was discussed for phone-only users, not built |
| 5 | AI coach (explains numbers computed in code; will read the journal, setups, candles and trades) | Not started |
| 6 | X-factor features | Not started |

## Deploying from scratch

1. Supabase SQL Editor: run `supabase/migrations/0001_core.sql`, `0002_journal.sql`, `0003_charts.sql`, `0004_candles_setups.sql`, `0005_mt5_sync.sql`, `0006_sync_key_login.sql`, `0007_sync_dates.sql`, `0008_sync_times.sql`, `0009_strategy.sql`, once each, in order.
2. Vercel environment variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (see `.env.example`). Only the public anon key is used.
3. Supabase Auth > URL configuration: add the Vercel URL. (Turn "Confirm email" back on before real users sign up.)
4. Push to `main`; Vercel builds.

## Using it (user flow)

1. **Import trades**: upload the MT5 `ReportHistory-*.xlsx` (Toolbox > History > Report > Open XML). Re-importing is safe. Choose an existing account or a new one (different MT5 accounts must be separate accounts).
2. **Add price candles**: upload the MT5 1-minute bars export (`Ctrl+U` > Bars > M1 > Export). The whole file is saved per broker day to the `candles` table, and a 100-candle snapshot is built for each trade.
3. **Dashboard** tabs: Overview, Calendar, Edge, Trades. Header buttons: Live chart, Setups, Log a trade, Import trades.
4. **Live chart** (`/chart`, `/chart?trade=<trade id>`): continuous candles, long/short boxes, prev/next trade.
5. **Journal** (`/trades/<id>`): setups (multi-select), tags, mistakes, emotion, notes, screenshots, delete.
6. **Connect MT5** (`/connect`): make a sync key for an account, download `EdgeLogSync.mq5`, allow the site in MT5 (Tools > Options > Expert Advisors > WebRequest), attach the EA to the traded symbol's chart with the key and `<site>/api/mt5/sync`. Every 5 min (and right after a deal) it sends deals since the last sync (2-day overlap, idempotent) plus new M1 candles of that chart.
7. **Strategy** (`/strategy`; the old `/setups` link redirects here): one page per strategy with tabs Overview (summary, principles, workflow, open questions, setups at a glance), Setups (cards with cover screenshot; click for the side panel with every screenshot, its name and description, the checklist, entry/stop/target and the rules it uses; edit, add/reorder/delete screenshots by paste, drop or file), Rules (by section, with pictures and the setups that use each rule), Glossary. **Import pack** loads a strategy pack .zip (re-importing the same strategy refreshes it in place: rules replaced, setups updated by name so tagged trades keep their tags, screenshots with an existing name not duplicated). **Export pack** downloads everything (text + pictures) as a .zip for backup or sharing. Setups made elsewhere (older list, the trade page's quick add) appear under "Setups not in this strategy" with "Add to …". The trade journal's setup picker shows each chosen setup's checklist.

## Layout

- `src/app/` pages: `dashboard`, `chart`, `strategy` (`setups` only redirects there), `connect`, `trades/[id]`, `login`, `api/import` (server route, verifies the bearer token, parses xlsx, upserts), `api/mt5/sync` (EA endpoint: key in `X-EdgeLog-Key`, builds rows, calls the `edgelog_sync` SQL function)
- `public/EdgeLogSync.mq5` - the MT5 expert advisor users download (read-only: never trades)
- `src/components/`: `LiveChart` (canvas, hand-built: pan/zoom/crosshair/boxes), `TradeChart` (per-trade SVG), `EquityCurve`, `Calendar`, `EdgeTab`, `TradesTable`, `SetupPicker`, `SetupsManager` (quick add on the trade page), `SetupPanel` (one setup: gallery, checklist, edit, screenshots), `StrategyParts` (lightbox, list editors, rule chips, image drop), `Fx` (count-up, reveal, ring)
- `src/lib/import/`: `mt5.ts` (report parser, pure), `mt5deals.ts` (trades + ledger from raw EA deals, same Trade shape and position ids as the report; candle grouping), `xlsx.ts` (exceljs reader; converts UTF-16 xlsx parts to UTF-8 first), `bars.ts` (MT5 bars parser)
- `src/lib/engine/` (pure, tested): `stats`, `analytics` (buckets, plan/timing), `rfallback` (R from final stop), `insights` (filters, month summary, plain-language insights), `strategy` (strategy-pack format and validation, rule references, import plan, grouping/search), `chartwindow` (per-trade window rule), `series` (typed-array candles, resample, day packing), `chartmath` (boxes, view framing, ticks)
- `src/lib/`: `db.ts` (row mapping), `charts.ts`, `candlestore.ts` (save candles per day), `journal.ts`, `setups.ts`, `strategy.ts` (load Strategy data, signed picture links, screenshot upload, pack import/export with JSZip), `manual.ts` (manual trade builder), `format.ts`, `supabase.ts` (lazy client)
- `supabase/migrations/` 0001 core, 0002 journal + screenshots bucket, 0003 trade charts, 0004 candles + setups, 0005 sync keys + `edgelog_create_sync_key` / `edgelog_sync` (security definer, key hashed with sha256), 0006-0008 sync key login/dates/times, 0009 strategies + strategy_rules + setup_shots + setup columns
- `tests/` + `tests/fixtures/` (real anonymised FundedNext report, one day of XAUUSD M1)

## Data model (Postgres, all tables RLS: `user_id = auth.uid()`)

`accounts` (platform mt5|manual) · `trades` (unique account_id + external_id) · `ledger_rows` (deal ledger, balances) · `imports` · `trade_journal` (one row per trade; `setup_ids uuid[]`, legacy `setup text`) · `trade_charts` (100-candle window per trade, jsonb) · `candles` (user, symbol, broker day, `bars` jsonb `[minuteOfDay,o,h,l,c,tickVol]`) · `setups` (name, category, note = the short description shown in the picker; since 0009 also `strategy_id`, `conditions text[]` checklist, `entry_rule`/`stop_rule`/`target_rule`, `rule_refs int[]`, `sort_order`; unique per user by lowercase name) · `strategies` (name unique per user, summary, `principles text[]`, `workflow`/`glossary` jsonb `[{title, body, refs}]`, `open_questions text[]`) · `strategy_rules` (strategy, `number` unique per strategy, section, title, body, `points text[]`, `figure_path`, caption) · `setup_shots` (setup, path, name, description, sort order; delete a setup = its shots go too) · `sync_keys` (hash only, optional `sync_from`/`sync_to` broker-time range (timestamps since 0008; a trade is kept if opened >= from and closed <= to) applied by `edgelog_sync` (candles kept 5 days before / 2 after), `bound_login` = the first MT5 login that used it, others refused, account, last sync/login/result; revoke = set `revoked_at`). Storage bucket `trade-screenshots` (private, `<user id>/<trade id>/...`; Strategy pictures in the same bucket under `<user id>/setups/<setup id>/...` and `<user id>/strategy/<strategy id>/...`, covered by the existing owner-folder policies).

## Decisions and domain rules (do not change silently)

- **Times** are kept exactly as the broker reports them (naive broker server time, never shifted). Candle times use the same clock, so trades line up with candles.
- **Statistics are computed in code**; the AI coach only explains them.
- **Import is idempotent** (unique account + position id). Consequence: a trade the user deleted comes back on re-import (a "hidden" list is a backlog idea). Deleting a trade does not change drawdown, which comes from the imported balance ledger.
- **R-multiple**: risk = distance from entry to the stop set when the order was placed. Many trades add the stop after entry (limit orders), so `rfallback.withFinalStopR` falls back to the position's final stop when it is still on the losing side of entry (`rBasis: "final"`). Stops moved to/past break-even give no R. Contract size per symbol is inferred from profit / (move x volume), median per symbol. 80 of 83 trades in the first account have R.
- **"Defined" trades**: a stop or target at any point counts as a defined trade (adding them after a limit fill is normal). The Edge tab shows "Risk plan defined" (stop & target / stop only / ...) and "When the plan was added" (set at entry / added after / never).
- **Per-trade chart window**: smallest timeframe in [1,5,15,30,60,240,1440] where the trade spans <= 40 bars; 100 bars total; 8 candles after the exit; the rest before entry. Alignment guard: entry/exit price must lie inside the 1-minute candle at that time (+-1 min), otherwise the trade is skipped (different price feed / clock).
- **Live chart boxes** use the final stop/target (user's choice); a stop on the wrong side of entry is not drawn. Account-scoped (the account selected on the dashboard; "All accounts" also available). Higher timeframes are resampled in the browser from 1-minute candles, bucketed on the broker clock (midnight aligned).
- **Setups**: a trade may have several (entry setup, structure-level setup, timeframe alignment). The Edge "By setup" table counts a trade under each setup.
- **Starting balance** for the equity curve = balance just before the account's earliest trade deal in `ledger_rows` (`balanceBefore`), not `accounts.starting_balance` (which only a report's first row set, and which went stale when sync brought in older history - that double-counted early profit). `starting_balance` is now only a fallback for accounts with no balance history (manual).
- **One chart engine**: the trade page shows the same canvas chart as the Live chart page (`LiveChart`), built from the `candles` table around the trade (5 days before entry, 2 after exit), with full screen and "save this view" (canvas PNG to the journal). The old 100-candle SVG snapshot (`trade_charts`, `TradeChart`) is only a fallback for trades without saved candles. The Trades tab's Chart ✓ means candles cover the trade's entry and exit days, or a snapshot exists.
- **MT5 sync** never needs a service-role key: `/api/mt5/sync` uses the anon key and the `edgelog_sync` security-definer function, which resolves the key to (user, account) and only inserts (on conflict do nothing) - a synced trade that was already imported from a report is the same row. Balances are computed backwards from the terminal's current balance; deals the EA adds from before `window_from` (to complete a position) are not written to the ledger. Open positions are held back until closed. Synced trades get their snapshot chart built on the trade page from the `candles` table.
- Never fabricate market data. Price comes only from the user's own MT5 exports.
- **A user's strategy is their data, not app code.** The repository is public, so no strategy content (rules, setups, pictures) is committed. Strategies enter through the Strategy page (typing, or importing a *strategy pack*: a .zip holding `strategy.json` in the `edgelog-strategy` v1 format, see `src/lib/engine/strategy.ts`, plus `images/...`). Deleting a strategy deletes its rules and rule pictures but keeps its setups (with screenshots and trade tags).
- **Setups keep their ids** across imports and edits (a same-named setup is updated in place), because `trade_journal.setup_ids` points at them.

## Tests and verification

    npm test          # Node 22.6+, no installs; node:test with --experimental-strip-types (imports use .ts extensions)

Covers the MT5 parser against MetaTrader's own totals, analytics, R fallback, insights/filters, chart windows, series/resampling/boxes, manual trades, candle packing. UI cannot be unit tested without installing packages; the cloud sandbox used so far could not run `npm install` (registry blocked), so UI was checked by bundling components with Bun and screenshotting them in Chromium (Playwright). Anyone with a normal machine can run `npm install && npm run build`.

## Backlog / ideas

- Prop-firm progress card (profit target, daily loss, max drawdown per account) - waiting for the user's FundedNext rules
- Level marking on charts: the strategy's rules are now in the Strategy area (`strategy_rules`), so automatic valid high / confirmed low / A+ / TJL-1 marking can be built from them
- Strategy area next steps: per-setup results (win rate, avg R from tagged trades) on each card; "did this trade meet the checklist" ticks in the journal → plan-adherence stats; open questions in the owner's strategy (bearish RSI divergence, ChoCh definition) to be settled
- Full UI/UX revamp: proposed as a clickable design canvas first (Dec 2026), nothing built yet
- Live chart: load candles lazily in pieces (a year+ of M1 will be slow), drawing tools, indicators, price-axis scaling
- Equity curve replay, month mini equity curve on the calendar
- Hidden/deleted trades list so re-import does not resurrect them
- Stage 5 AI coach (inputs: trades, journal, setups with rule notes, candles); EA field-test in a real MT5 (compile, WebRequest allow-list, first sync); open positions view; Stage 4b other platforms (cTrader, MT4); Stage 6 extras
- Housekeeping: set `ignoreBuildErrors` to false in `next.config.mjs` once `npx tsc --noEmit` is clean (the code was written without ever running a full local build); dashboard drawdown is from closed trades so it differs slightly from MT5's
