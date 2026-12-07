import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Tiny .env loader so the prototype has zero npm dependencies.
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}

const PORT = Number(process.env.PORT || 3000);
const MODEL = process.env.OPENROUTER_MODEL || 'openrouter/free';
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS || 30000);
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
const TAVILY_API_KEY = process.env.TAVILY_API_KEY || '';

function classify(change) {
  if (change >= 20) return 'green';
  if (change <= -20) return 'red';
  return 'yellow';
}

function cleanRows(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 100).map((r) => {
    const prev = Number(r?.prev) || 0;
    const curr = Number(r?.curr) || 0;
    const stock = Number(r?.stock) || 0;
    const price = Number(r?.price) || 0;
    const cost = Number(r?.cost) || 0;
    const change = prev > 0 ? ((curr - prev) / prev) * 100 : curr > 0 ? 100 : 0;
    return {
      product: String(r?.product ?? '').trim().slice(0, 160),
      previousSales: prev,
      currentSales: curr,
      currentStock: stock,
      sellingPrice: price,
      costPrice: cost,
      profitPerUnit: price - cost,
      salesChangePercent: Number(change.toFixed(1)),
      status: classify(change)
    };
  }).filter(r => r.product);
}

const schema = {
  type: 'object',
  properties: {
    marketSummary: { type: 'string' },
    marketItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          product: { type: 'string' },
          market: { type: 'string' },
          demand: { type: 'string' },
          competition: { type: 'string' },
          implication: { type: 'string' }
        },
        required: ['product', 'market', 'demand', 'competition', 'implication']
      }
    },
    businessTakeaway: { type: 'string' },
    orangeProducts: {
      type: 'array',
      minItems: 3,
      maxItems: 5,
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          reason: { type: 'string' },
          risk: { type: 'string' }
        },
        required: ['name', 'reason', 'risk']
      }
    }
  },
  required: ['marketSummary', 'marketItems', 'businessTakeaway', 'orangeProducts']
};

async function fetchWithTimeout(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function tavilySearch(query) {
  const response = await fetchWithTimeout('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: TAVILY_API_KEY,
      query,
      search_depth: 'basic',
      max_results: 3,
      include_answer: false,
      include_raw_content: false
    })
  });
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error(`Tavily returned an invalid response (${response.status}).`); }
  if (!response.ok) throw new Error(data?.detail || data?.error || `Tavily search failed (${response.status}).`);
  return Array.isArray(data?.results) ? data.results : [];
}

async function analyze(body) {
  if (!OPENROUTER_API_KEY || OPENROUTER_API_KEY.includes('PASTE_YOUR')) {
    throw new Error('OPENROUTER_API_KEY is not configured. Open the .env file and paste your OpenRouter API key.');
  }
  if (!TAVILY_API_KEY || TAVILY_API_KEY.includes('PASTE_YOUR')) {
    throw new Error('TAVILY_API_KEY is not configured. Open the .env file and paste your Tavily API key.');
  }

  const country = String(body?.country || '').trim();
  const region = String(body?.region || '').trim();
  const field = String(body?.field || '').trim();
  const rows = cleanRows(body?.rows);
  if (!country || !field || !rows.length) throw new Error('Country, business field, and at least one product are required.');
  if (!/united arab emirates|uae/i.test(country)) throw new Error('This Smart Inventory version is UAE-only. Enter United Arab Emirates or UAE as the country.');

  const location = region ? `${region}, United Arab Emirates` : 'United Arab Emirates';
  const productNames = rows.map(r => r.product).join(', ');

  // Four focused searches keep the free search allowance practical while still giving
  // the AI current market, competition, pricing/promotion and product-trend evidence.
  // Keep search queries short so Tavily stays effective (max ~5 product names).
  const shortProducts = rows.slice(0, 5).map(r => r.product).join(', ');
  const queries = [
    `${location} ${field} ${shortProducts} market trends competitors prices promotions`,
    `${location} ${field} new products trends demand opportunities 2026`
  ];

  const searchResults = [];
  for (const q of queries) {
    try {
      const results = await tavilySearch(q);
      searchResults.push(...results.map(r => ({ title: r.title, url: r.url, content: r.content || '' })));
    } catch (err) {
      console.error('Tavily search skipped:', err.message);
    }
  }

  const uniqueSources = [];
  const seen = new Set();
  for (const r of searchResults) {
    if (!r.url || seen.has(r.url)) continue;
    seen.add(r.url);
    uniqueSources.push(r);
  }

  const sales = rows.map(r => ({
    product: r.product, previous_sales: r.previousSales, current_sales: r.currentSales,
    current_stock: r.currentStock, selling_price: r.sellingPrice, cost_price: r.costPrice,
    profit_per_unit: r.profitPerUnit, sales_change_percent: r.salesChangePercent,
    inventory_signal: r.status
  }));

  const webEvidence = uniqueSources.slice(0, 12).map((r, i) =>
    `[SOURCE ${i + 1}] ${r.title}\nURL: ${r.url}\n${r.content}`
  ).join('\n\n');

  const prompt = `You are the research and analysis engine for Smart Inventory, a school innovation prototype.

BUSINESS CONTEXT
Location: ${location}
Business field: ${field}
Products currently sold: ${productNames}

INTERNAL SALES DATA
${JSON.stringify(sales, null, 2)}

CURRENT WEB RESEARCH
The following results were retrieved just before this analysis. Use them as evidence. Do not invent facts, competitors, prices, trends, releases or local conditions that are not supported by the evidence. When evidence is weak or conflicting, say so.
${webEvidence || 'No web results were returned.'}

For every existing product, explain the market situation, current demand signals, competition, and what it means for THIS business. Be specific: mention relevant competitors, pricing/promotions, demand signals, product releases, customer trends, risks and opportunities when supported by the sources. Connect findings to the stated location and products.

Recommend 3 to 5 NEW products worth TESTING based on the business field, location and current research. Do not repeat existing products. These are opportunities to test, not guaranteed winners.

INVENTORY RULES
Green: sales are 20% or more higher -> STOCK MORE.
Yellow: sales change is between -19.9% and +19.9% -> WATCH and keep stock broadly similar.
Red: sales are 20% or more lower -> STOCK LESS / avoid unnecessary restocking.
Orange is only for 3–5 NEW products worth testing, not existing-product sales status.

Return concise, practical JSON matching the requested schema. AI provides evidence and analysis; humans make the final business decision.`;

  const apiResponse = await fetchWithTimeout('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${OPENROUTER_API_KEY}`, 'HTTP-Referer': 'http://localhost:3000', 'X-Title': 'Smart Inventory' },
    body: JSON.stringify({
      model: MODEL,
      messages: [{ role: 'user', content: prompt + '\n\nReturn ONLY a single JSON object. Do not use Markdown fences. Do not add commentary before or after the JSON.' }],
      response_format: { type: 'json_object' }
    })
  });

  const raw = await apiResponse.text();
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error(`OpenRouter returned an invalid response (${apiResponse.status}).`); }
  if (!apiResponse.ok) {
    console.error('OpenRouter error:', data?.error || data);
    return fallbackResult(rows, country, region, field, uniqueSources);
  }

  let output = data?.choices?.[0]?.message?.content ?? '';
  if (Array.isArray(output)) {
    output = output.map(part => typeof part === 'string' ? part : (part?.text || '')).join('');
  }
  const outputText = String(output).trim();
  if (!outputText) throw new Error('OpenRouter returned no analysis. Please try again.');

  // Free models do not always return perfectly clean JSON even when JSON mode is requested.
  // Accept fenced JSON or JSON surrounded by a short explanatory sentence.
  function extractJson(text) {
    let cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    try { return JSON.parse(cleaned); } catch {}
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first !== -1 && last > first) {
      try { return JSON.parse(cleaned.slice(first, last + 1)); } catch {}
    }
    return null;
  }

  const parsed = extractJson(outputText);
  if (!parsed || typeof parsed !== 'object') {
    console.error('OpenRouter raw content:', outputText.slice(0, 4000));
    return fallbackResult(rows, country, region, field, uniqueSources);
  }

  // Never allow a missing/empty AI field to make the Research page look blank.
  const safeSummary = String(parsed.marketSummary || '').trim() ||
    buildResearchSummary(rows, region, field, uniqueSources);
  const safeTakeaway = String(parsed.businessTakeaway || '').trim() ||
    'Use the sales signals together with the UAE research sources below, then review the evidence with the people running the business before making the final stock decision.';

  const byProduct = new Map((Array.isArray(parsed.marketItems) ? parsed.marketItems : []).map(x => [String(x.product || '').toLowerCase(), x]));
  const marketItems = rows.map(r => byProduct.get(r.product.toLowerCase()) || {
    product: r.product,
    market: 'No sufficiently supported product-specific market finding was returned.',
    demand: 'No sufficiently supported demand finding was returned.',
    competition: 'No sufficiently supported competition finding was returned.',
    implication: 'Use the sales signal as the starting point and verify local conditions before acting.'
  });

  let orangeList = (Array.isArray(parsed.orangeProducts) ? parsed.orangeProducts : []).slice(0, 5);
  // Soft fallback so the Orange tab never appears completely empty when the model skips recommendations
  if (!orangeList.length) {
    orangeList = [
      {
        name: `Complementary product for ${field}`,
        reason: `Common add-on or related item that UAE businesses in ${field} often test alongside their main range.`,
        risk: 'Demand can vary by emirate and season — start with a small test quantity.'
      },
      {
        name: `Higher-margin alternative in ${field}`,
        reason: 'Retailers in this category frequently trial slightly premium versions to improve overall margin.',
        risk: 'Higher cost if the item does not sell; check local competitor pricing first.'
      },
      {
        name: `Trending / seasonal item for ${field} in the UAE`,
        reason: 'New or seasonal products in this field regularly appear in UAE market discussions and can create short-term demand.',
        risk: 'Trends can fade quickly — treat as a limited test, not a large stock commitment.'
      }
    ];
  }

  return {
    context: { country, region, field },
    marketSummary: safeSummary,
    marketItems,
    businessTakeaway: safeTakeaway,
    orangeProducts: orangeList,
    analysis: rows,
    sources: uniqueSources.slice(0, 12).map(r => ({ url: r.url, title: r.title }))
  };
}


function buildResearchSummary(rows, region, field, sources) {
  const place = region ? `${region}, UAE` : 'the UAE';
  const productList = rows.slice(0, 8).map(r => r.product).join(', ');
  if (sources.length) {
    return `UAE market research was retrieved for ${field} in ${place}, covering the products ${productList}. The sources below should be used to compare current demand, competition, pricing, promotions and product trends. The inventory signals are calculated from your own sales data; final decisions should be made by the business team after reviewing the evidence.`;
  }
  return `This analysis is scoped to ${place} and the ${field} business. No usable live research sources were returned, so the inventory recommendations are based on the sales data you entered. Verify local UAE competition, prices and demand before making purchasing decisions.`;
}

function fallbackResult(rows, country, region, field, sources) {
  const marketItems = rows.map(r => ({
    product: r.product,
    market: sources.length ? `Live UAE research was retrieved for ${r.product}, but the AI summary was unavailable. Review the linked sources before making a decision.` : `No live research result was available for ${r.product}.`,
    demand: r.salesChangePercent >= 20 ? 'Your sales data shows strong growth; external demand evidence should be checked before increasing stock.' : r.salesChangePercent <= -20 ? 'Your sales data shows a decline; check whether local demand is also weakening.' : 'Your sales data shows only a small change; monitor the next period for a clearer demand signal.',
    competition: sources.length ? 'Competition evidence is available in the research sources. Compare local sellers, pricing and promotions before changing stock.' : 'Competition could not be verified because web research returned no usable results.',
    implication: r.status === 'green' ? 'Sales are rising strongly, so consider more stock after checking local demand and available margin.' : r.status === 'red' ? 'Sales are falling strongly, so avoid unnecessary restocking and monitor remaining stock.' : 'Sales are relatively stable, so keep stock broadly similar and watch the next period.'
  }));
  return {
    context: { country: 'United Arab Emirates', region, field },
    marketSummary: `UAE-focused analysis for ${field}. The inventory signals below are calculated directly from your sales data. ${sources.length ? 'Live UAE research was also retrieved, but the AI summary could not be parsed, so the site is showing a safe fallback instead of leaving the results blank.' : 'Live research was unavailable, so the site is showing a safe data-based fallback.'}`,
    marketItems,
    businessTakeaway: 'Use the sales signals as the starting point and verify local UAE prices, competitors and demand before making the final decision.',
    orangeProducts: [
      {
        name: `Complementary product for ${field}`,
        reason: `Common add-on or related item that UAE businesses in ${field} often test alongside their main range.`,
        risk: 'Demand can vary by emirate and season — start with a small test quantity.'
      },
      {
        name: `Higher-margin alternative in ${field}`,
        reason: 'Retailers in this category frequently trial slightly premium versions to improve overall margin.',
        risk: 'Higher cost if the item does not sell; check local competitor pricing first.'
      },
      {
        name: `Trending / seasonal item for ${field} in the UAE`,
        reason: 'New or seasonal products in this field regularly appear in UAE market discussions and can create short-term demand.',
        risk: 'Trends can fade quickly — treat as a limited test, not a large stock commitment.'
      }
    ],
    analysis: rows,
    sources: sources.slice(0, 12).map(r => ({ url: r.url, title: r.title }))
  };
}

function sendJson(res, status, value) {
  const text = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(text);
}

function serveStatic(req, res) {
  let urlPath = new URL(req.url, 'http://localhost').pathname;
  if (urlPath === '/') urlPath = '/index.html';
  const safePath = path.normalize(urlPath).replace(/^([.][.][/\\])+/, '');
  const filePath = path.join(__dirname, safePath);
  if (!filePath.startsWith(__dirname)) return sendJson(res, 403, { error: 'Forbidden' });

  fs.readFile(filePath, (err, file) => {
    if (err) return sendJson(res, 404, { error: 'Not found' });
    const ext = path.extname(filePath).toLowerCase();
    const types = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.txt': 'text/plain; charset=utf-8'
    };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
    res.end(file);
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url.startsWith('/api/health')) {
    return sendJson(res, 200, {
      ok: true,
      aiConfigured: Boolean(OPENROUTER_API_KEY && !OPENROUTER_API_KEY.includes('PASTE_YOUR')),
      provider: 'OpenRouter free AI + Tavily web search',
      model: MODEL,
      webSearchConfigured: Boolean(TAVILY_API_KEY && !TAVILY_API_KEY.includes('PASTE_YOUR'))
    });
  }

  if (req.method === 'POST' && req.url.startsWith('/api/analyze')) {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 1_500_000) req.destroy();
    });
    req.on('end', async () => {
      try {
        const parsed = JSON.parse(body || '{}');
        const result = await analyze(parsed);
        sendJson(res, 200, result);
      } catch (e) {
        console.error(e);
        sendJson(res, 500, { error: e.message || 'Analysis failed.' });
      }
    });
    return;
  }

  if (req.method === 'GET') return serveStatic(req, res);
  sendJson(res, 405, { error: 'Method not allowed' });
});

server.listen(PORT, () => console.log(`Smart Inventory running at http://localhost:${PORT}`));
