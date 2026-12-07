# Smart Inventory UAE — V4.2

Smart Inventory brings a shop’s sales data together with UAE market and competition research, then presents clear inventory signals for a human decision-maker.

## V4.1 features
- Multi-step flow with a progress indicator and step navigation.
- Data remains in the current session when moving between pages.
- Analysis results are cached in the browser session and reused when the exact same inventory and business inputs are analysed again. Changing the inputs creates a new analysis.
- Independent Tavily research queries run in parallel to reduce waiting time.
- Sales comparison and profit-per-unit charts are generated from the entered data.
- Floating Smart AI assistant answers questions using the current inventory and available analysis context. There are no payment or premium upsell pop-ups in this version.
- API keys stay on the server.

## Setup
1. Set `OPENROUTER_API_KEY` on your hosting service.
2. Set `TAVILY_API_KEY` on your hosting service for live market research.
3. Optionally set `OPENROUTER_MODEL` to a model available to your OpenRouter account. The default is `openrouter/free`.
4. Optionally set `REQUEST_TIMEOUT_MS` (default 90000).
5. Run `npm start`.
6. Open `http://localhost:3000`.

The app has no npm package dependencies. The Excel reader is loaded from a CDN.

## API routes
- `GET /api/health` — reports whether the AI and web-research keys are configured.
- `POST /api/analyze` — calculates inventory signals and performs UAE market research.
- `POST /api/chat` — sends a question plus current inventory and analysis context to the configured OpenRouter model.

## Important notes
- The browser cache lasts only while the page remains open; refreshing the page clears it.
- Free AI models can be rate-limited, slow, or temporarily unavailable. A longer timeout does not guarantee that an external provider will respond.
- The chatbot requires an OpenRouter API key. Live research requires a Tavily API key.
- This version is designed for the UAE market. Review AI-generated research and recommendations before making business decisions.


## V4.1.1 reliability fixes
- Added a visible Back to Research control on the Insights page.
- Added Ask Smart AI shortcuts on Research and Insights, while keeping the fixed chat launcher visible.
- If OpenRouter returns an empty response or the AI/web analysis request fails, the app now shows clearly labelled local inventory calculations and charts instead of blocking the workflow. Live market/competitor claims are not fabricated in this fallback.
- OpenRouter empty-content responses now use the server's local fallback result rather than returning an error.


## V4.1.1 navigation and dashboard update

The user flow now has five numbered pages: 1 Start, 2 Inventory Data, 3 Business Details, 4 Market & Competition Research, and 5 Dashboard. Pages 1–4 use persistent Back/Next controls; Page 5 has Back only. Page 4 Back returns to Page 3, and Page 5 Back returns to Page 4. The dashboard contains product/signal KPI cards plus sales comparison, profit-per-unit, and current-stock charts, inventory status cards, and new-product suggestions. The Smart AI chat launcher remains available across pages.


## V4.2 update
- **Works with zero keys.** If the OpenRouter or Tavily key is missing, the full flow still runs: signals, all dashboard charts and the "New products to try" list come from local calculations. Live market claims are never invented.
- **Smart AI chat never dead-ends.** Each AI call retries once. If the free model is down or rate-limited (or no key is set), the assistant answers common questions offline from the user's own data: restock, reduce, watch, best profit, best seller, a named product, new products.
- **Dashboard (Page 5) analytics added:** revenue, gross profit (each vs previous period), average margin, stock value at cost, a stock-cover chart (stock ÷ current sales), a sales change % chart and a signal mix bar.
- **Fixes:** chart cards no longer overflow the dashboard panel; the analysis request times out after 150s and falls back instead of hanging (helps with Render free-tier cold starts).
- Cost stays at $0: no new dependencies, OpenRouter free model, Tavily free tier, Render free tier.
