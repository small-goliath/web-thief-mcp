import { writeFileSync } from "fs";
import { Readability } from "@mozilla/readability";
import { JSDOM } from "jsdom";
import * as cheerio from "cheerio";

// extractTables: cheerio로 테이블 → Markdown 변환 (smart-fetch.ts의 table 모드 재현)
function extractTables(html, maxChars) {
  const $ = cheerio.load(html);
  const tables = [];
  $("table").each((_, table) => {
    const rows = [];
    $(table).find("tr").each((_, tr) => {
      const cells = [];
      $(tr).find("th, td").each((_, cell) => {
        cells.push($(cell).text().trim().replace(/\s+/g, " "));
      });
      if (cells.length > 0) rows.push(cells);
    });
    if (rows.length === 0) return;
    const header = rows[0];
    const sep = header.map(() => "---");
    const mdRows = [
      `| ${header.join(" | ")} |`,
      `| ${sep.join(" | ")} |`,
      ...rows.slice(1).map((r) => `| ${r.join(" | ")} |`),
    ];
    tables.push(mdRows.join("\n"));
  });
  let result = tables.join("\n\n");
  if (maxChars && result.length > maxChars) result = result.slice(0, maxChars) + "\n...[truncated]";
  return result;
}

// -- 측정할 URL 목록 --
const TARGETS = [
  {
    label: "Wikipedia\n(TypeScript)",
    url: "https://en.wikipedia.org/wiki/TypeScript",
    mode: "article",
  },
  {
    label: "MDN\n(Fetch API)",
    url: "https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API",
    mode: "article",
  },
  {
    label: "Node.js\n(Getting Started)",
    url: "https://nodejs.org/en/learn/getting-started/introduction-to-nodejs",
    mode: "article",
  },
  {
    label: "MDN\n(Array, code)",
    url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array",
    mode: "code",
  },
  {
    label: "Wikipedia\n(TypeScript, table)",
    url: "https://en.wikipedia.org/wiki/TypeScript",
    mode: "table",
  },
  {
    label: "GitHub README\n(Express)",
    url: "https://raw.githubusercontent.com/expressjs/express/master/Readme.md",
    mode: "raw",
  },
];

// smart_fetch 기본값과 동일하게 맞춤
const MAX_CHARS = 5000;

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function fetchHtml(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
      },
      signal: controller.signal,
      redirect: "follow",
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
    return res.text();
  } finally {
    clearTimeout(timer);
  }
}

// --- 실제 smart_fetch와 동일한 추출 로직 ---

function extractArticle(html, url, maxChars) {
  const dom = new JSDOM(html, { url });
  const reader = new Readability(dom.window.document);
  const article = reader.parse();
  if (!article) return null;

  let content = article.textContent.replace(/\n{3,}/g, "\n\n").trim();
  if (maxChars && content.length > maxChars) {
    content = content.slice(0, maxChars) + "\n...[truncated]";
  }
  return { title: article.title, content, length: content.length };
}

function extractCodeBlocks(html, maxChars) {
  const $ = cheerio.load(html);
  const blocks = [];
  $("pre, code").each((_, el) => {
    const text = $(el).text().trim();
    if (text.length > 10) blocks.push(text);
  });
  let result = blocks.join("\n\n---\n\n");
  if (maxChars && result.length > maxChars)
    result = result.slice(0, maxChars) + "\n...[truncated]";
  return result;
}

function extractRaw(html, url, maxChars) {
  // plain text 감지: <html 태그 없거나 GitHub Raw URL 패턴
  const isPlainText =
    !/<html/i.test(html) ||
    /^https?:\/\/raw\.githubusercontent\.com/.test(url);

  if (isPlainText) {
    const text = html.replace(/\r\n/g, "\n").trim();
    if (!maxChars || text.length <= maxChars) return text;
    return text.slice(0, maxChars) + "\n...[truncated]";
  }

  // HTML 문서: Readability 우선, 실패 시 태그 제거 fallback
  const article = extractArticle(html, url, maxChars);
  if (article) return article.content;
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, maxChars);
}

/**
 * mode에 따라 실제 smart_fetch와 동일한 추출 수행 (MAX_CHARS 적용)
 */
function smartExtract(html, url, mode) {
  switch (mode) {
    case "article": {
      const article = extractArticle(html, url, MAX_CHARS);
      if (!article) return null;
      return `# ${article.title}\n---\n${article.content}`;
    }
    case "code":
      return extractCodeBlocks(html, MAX_CHARS) || null;
    case "table":
      return extractTables(html, MAX_CHARS) || null;
    case "raw":
      return extractRaw(html, url, MAX_CHARS);
    default:
      return null;
  }
}

/**
 * truncate 없이 전체 추출 — Readability 추출 품질 측정용
 */
function smartExtractFull(html, url, mode) {
  switch (mode) {
    case "article": {
      const article = extractArticle(html, url, null);
      if (!article) return null;
      return `# ${article.title}\n---\n${article.content}`;
    }
    case "code":
      return extractCodeBlocks(html, null) || null;
    case "table":
      return extractTables(html, null) || null;
    case "raw":
      return extractRaw(html, url, null);
    default:
      return null;
  }
}

// 토큰 추정: 한국어 ~2chars/token, 텍스트 ~4chars/token, HTML ~3chars/token(특수문자 밀도 반영)
function estimateTokens(text, isHtml = false) {
  const koreanChars = (text.match(/[\uAC00-\uD7AF]/g) || []).length;
  const otherChars = text.length - koreanChars;
  const charsPerToken = isHtml ? 3.0 : 4.0;
  return Math.round(koreanChars / 2 + otherChars / charsPerToken);
}

// --- 측정 실행 ---
console.log("벤치마크 시작...\n");

const results = [];
for (const target of TARGETS) {
  process.stdout.write(`측정 중: ${target.label.replace("\n", " ")}... `);
  try {
    const html = await fetchHtml(target.url);

    // plain text 여부 판단 (estimateTokens의 isHtml 결정)
    const isPlainText =
      !/<html/i.test(html) ||
      /^https?:\/\/raw\.githubusercontent\.com/.test(target.url);

    // (A) MAX_CHARS 적용 — 실제 LLM 전달량 측정용
    const extracted = smartExtract(html, target.url, target.mode);
    if (!extracted) {
      throw new Error(`[${target.mode}] 추출 실패`);
    }

    // (B) truncate 없는 전체 추출 — Readability 추출 품질 측정용
    const fullExtracted = smartExtractFull(html, target.url, target.mode);

    const rawTokens = estimateTokens(html, !isPlainText);
    const fullTokens = fullExtracted ? estimateTokens(fullExtracted) : 0;
    const truncTokens = estimateTokens(extracted);

    // 추출 품질 절약률: truncate 없이 Readability가 얼마나 줄였는지
    const qualitySavings = fullExtracted
      ? Math.round((1 - fullTokens / rawTokens) * 100)
      : 0;
    // 실반환 절약률: MAX_CHARS 적용 후 실제 전달량 기준
    const actualSavings = Math.round((1 - truncTokens / rawTokens) * 100);

    results.push({
      label: target.label,
      mode: target.mode,
      rawChars: html.length,
      rawTokens,
      fullExtractedChars: fullExtracted?.length ?? 0,
      fullTokens,
      truncChars: extracted.length,
      truncTokens,
      qualitySavings,
      actualSavings,
      error: null,
    });
    console.log(
      `✓ [${target.mode}] 원본 ${rawTokens.toLocaleString()} → ` +
      `추출 전체 ${fullTokens.toLocaleString()} (품질 ${qualitySavings}%) → ` +
      `실반환 ${truncTokens.toLocaleString()} (${actualSavings}%) tokens`
    );
  } catch (e) {
    console.log(`✗ 실패: ${e.message}`);
    results.push({
      label: target.label,
      mode: target.mode,
      rawChars: 0,
      rawTokens: 0,
      fullExtractedChars: 0,
      fullTokens: 0,
      truncChars: 0,
      truncTokens: 0,
      qualitySavings: 0,
      actualSavings: 0,
      error: e.message,
    });
  }
}

// 성공한 결과만으로 통계 계산
const successResults = results.filter((r) => !r.error);
const avgQualitySavings =
  successResults.length > 0
    ? Math.round(successResults.reduce((a, r) => a + r.qualitySavings, 0) / successResults.length)
    : 0;
const avgActualSavings =
  successResults.length > 0
    ? Math.round(successResults.reduce((a, r) => a + r.actualSavings, 0) / successResults.length)
    : 0;
const totalRaw = successResults.reduce((a, r) => a + r.rawTokens, 0);
const totalFull = successResults.reduce((a, r) => a + r.fullTokens, 0);
const totalTrunc = successResults.reduce((a, r) => a + r.truncTokens, 0);
const totalSaved = totalRaw - totalTrunc;
// 효율: 원본 대비 추출 전체 기준 (품질 지표)
const efficiency = totalFull > 0 ? Math.round(totalRaw / totalFull) : 0;

console.log("\n그래프 생성 중...");

const labels = JSON.stringify(results.map((r) => r.label));
const rawData = JSON.stringify(results.map((r) => r.rawTokens));
const fullData = JSON.stringify(results.map((r) => r.fullTokens));
const truncData = JSON.stringify(results.map((r) => r.truncTokens));
const qualitySavingsData = JSON.stringify(results.map((r) => r.qualitySavings));
const actualSavingsData = JSON.stringify(results.map((r) => r.actualSavings));
const tableRows = results
  .map(
    (r) => `
  <tr class="${r.error ? "row-error" : ""}">
    <td>${r.label.replace("\n", "<br>")}${r.error ? ' <span class="err-badge">ERROR</span>' : ""}</td>
    <td><span class="badge">${r.mode}</span></td>
    <td>${r.rawTokens.toLocaleString()}</td>
    <td>${r.error ? "—" : r.fullTokens.toLocaleString()}</td>
    <td>${r.error ? "—" : r.truncTokens.toLocaleString()}</td>
    <td class="${r.error ? "low" : r.qualitySavings >= 80 ? "high" : r.qualitySavings >= 50 ? "mid" : "low"}">${r.error ? "—" : r.qualitySavings + "%"}</td>
    <td class="${r.error ? "low" : r.actualSavings >= 80 ? "high" : r.actualSavings >= 50 ? "mid" : "low"}">${r.error ? "—" : r.actualSavings + "%"}</td>
    <td>${r.rawChars.toLocaleString()}</td>
    <td>${r.error ? "—" : r.truncChars.toLocaleString()}</td>
  </tr>`
  )
  .join("");

const html = `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8">
  <title>web-thief MCP 토큰 절약 벤치마크</title>
  <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js"></script>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      background: #0f1117;
      color: #e2e8f0;
      padding: 32px;
      min-height: 100vh;
    }
    h1 {
      font-size: 1.6rem;
      font-weight: 700;
      margin-bottom: 4px;
      color: #f8fafc;
    }
    .subtitle {
      color: #94a3b8;
      font-size: 0.9rem;
      margin-bottom: 32px;
    }
    .grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 24px;
      margin-bottom: 24px;
    }
    .card {
      background: #1e2330;
      border: 1px solid #2d3748;
      border-radius: 12px;
      padding: 24px;
    }
    .card.full { grid-column: 1 / -1; }
    .card-title {
      font-size: 0.85rem;
      font-weight: 600;
      color: #94a3b8;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin-bottom: 16px;
    }
    .chart-wrap { position: relative; height: 280px; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }
    th {
      text-align: left;
      padding: 8px 12px;
      color: #64748b;
      font-weight: 600;
      border-bottom: 1px solid #2d3748;
      font-size: 0.78rem;
      text-transform: uppercase;
    }
    td {
      padding: 10px 12px;
      border-bottom: 1px solid #1a2235;
      color: #cbd5e1;
    }
    tr:last-child td { border-bottom: none; }
    tr:hover td { background: #252d3d; }
    tr.row-error td { opacity: 0.5; }
    td:first-child { font-weight: 500; color: #e2e8f0; }
    td:nth-child(3), td:nth-child(4), td:nth-child(5) { font-family: monospace; }
    .high { color: #4ade80; font-weight: 700; }
    .mid  { color: #fbbf24; font-weight: 700; }
    .low  { color: #f87171; font-weight: 700; }
    .badge {
      display: inline-block;
      font-size: 0.7rem;
      padding: 2px 7px;
      border-radius: 99px;
      background: #2d3748;
      color: #94a3b8;
      font-weight: 600;
      text-transform: uppercase;
    }
    .err-badge {
      display: inline-block;
      font-size: 0.65rem;
      padding: 2px 6px;
      border-radius: 4px;
      background: #7f1d1d;
      color: #fca5a5;
      font-weight: 700;
      margin-left: 6px;
    }
    .stat-row {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 16px;
      margin-bottom: 24px;
    }
    .stat {
      background: #1e2330;
      border: 1px solid #2d3748;
      border-radius: 12px;
      padding: 20px 24px;
      text-align: center;
    }
    .stat-value {
      font-size: 2rem;
      font-weight: 800;
      color: #6366f1;
      line-height: 1;
      margin-bottom: 6px;
    }
    .stat-label { font-size: 0.8rem; color: #64748b; }
    .note { color: #475569; font-size: 0.75rem; margin-top: 16px; text-align: center; }
    .desc {
      margin-top: 16px;
      padding-top: 14px;
      border-top: 1px solid #2d3748;
      font-size: 0.8rem;
      color: #64748b;
      line-height: 1.6;
    }
    .desc strong { color: #94a3b8; font-weight: 600; }
    .desc .legend-dot {
      display: inline-block;
      width: 10px; height: 10px;
      border-radius: 2px;
      margin-right: 4px;
      vertical-align: middle;
    }
    .desc ul { padding-left: 4px; list-style: none; }
    .desc ul li { margin-bottom: 4px; }
    .col-label {
      display: inline-block;
      font-size: 0.7rem;
      padding: 1px 6px;
      border-radius: 4px;
      background: #2d3748;
      color: #94a3b8;
      font-family: monospace;
      margin-right: 2px;
    }
  </style>
</head>
<body>
  <h1>web-thief MCP — 토큰 절약 벤치마크</h1>
  <p class="subtitle">WebFetch(원본 HTML) vs smart_fetch 실제 추출 비교 · max_chars=${MAX_CHARS} · 성공 ${successResults.length}/${results.length}건 기준 통계</p>

  <!-- 요약 통계 -->
  <div class="stat-row">
    <div class="stat"><div class="stat-value">${avgQualitySavings}%</div><div class="stat-label">추출 품질 절약률 (truncate 전 기준)</div></div>
    <div class="stat"><div class="stat-value">${avgActualSavings}%</div><div class="stat-label">실반환 절약률 (MAX_CHARS=${MAX_CHARS} 적용)</div></div>
    <div class="stat"><div class="stat-value">${efficiency}x</div><div class="stat-label">평균 컨텍스트 효율 (추출 품질 기준)</div></div>
  </div>

  <!-- 차트 2개 -->
  <div class="grid">
    <div class="card">
      <div class="card-title">토큰 비교 (원본 vs 추출 전체 vs 실반환)</div>
      <div class="chart-wrap">
        <canvas id="barChart"></canvas>
      </div>
      <div class="desc">
        같은 URL에서 3단계의 토큰 수를 비교합니다.
        <ul>
          <li><span class="legend-dot" style="background:rgb(239,68,68)"></span><strong>원본 HTML</strong> — WebFetch로 받은 그대로의 HTML 전체. 토큰 추정 시 HTML 특수문자 밀도를 반영해 ~3chars/token 적용.</li>
          <li><span class="legend-dot" style="background:rgb(251,191,36)"></span><strong>추출 전체</strong> — Readability/cheerio가 HTML에서 뽑아낸 순수 텍스트 전체 (max_chars 제한 없음). 막대가 원본보다 낮을수록 불필요한 HTML을 잘 걸러낸 것.</li>
          <li><span class="legend-dot" style="background:rgb(99,102,241)"></span><strong>실반환</strong> — max_chars=${MAX_CHARS} 적용 후 LLM에 실제 전달되는 양. 추출 전체보다 작으면 truncate가 발생한 것.</li>
        </ul>
      </div>
    </div>
    <div class="card">
      <div class="card-title">토큰 절약률 (%)</div>
      <div class="chart-wrap">
        <canvas id="savingsChart"></canvas>
      </div>
      <div class="desc">
        <ul>
          <li><span class="legend-dot" style="background:rgb(74,222,128)"></span><strong>추출 품질 절약률</strong> (색상 막대) — <em>추출 전체 토큰 ÷ 원본 토큰</em>을 1에서 뺀 값. max_chars 설정과 무관하게 Readability/cheerio의 순수 추출 능력을 측정. 높을수록 HTML 노이즈(nav, 광고, 스크립트)를 잘 제거한 것.</li>
          <li><span class="legend-dot" style="background:rgba(99,102,241,0.5)"></span><strong>실반환 절약률</strong> (반투명 막대) — <em>실반환 토큰 ÷ 원본 토큰</em>을 1에서 뺀 값. max_chars 절단 효과가 포함된 운용 수치로, 추출 품질 절약률보다 항상 높거나 같음.</li>
        </ul>
        색상 기준: <span style="color:#4ade80;font-weight:700">초록 ≥ 80%</span> · <span style="color:#fbbf24;font-weight:700">노랑 ≥ 50%</span> · <span style="color:#f87171;font-weight:700">빨강 &lt; 50%</span>
      </div>
    </div>
    <div class="card full">
      <div class="card-title">상세 데이터</div>
      <table>
        <thead>
          <tr>
            <th>URL</th>
            <th>모드</th>
            <th>원본 토큰 (HTML 기준)</th>
            <th>추출 전체 토큰</th>
            <th>실반환 토큰 (MAX_CHARS)</th>
            <th>추출 품질 절약률</th>
            <th>실반환 절약률</th>
            <th>원본 크기 (chars)</th>
            <th>실반환 크기 (chars)</th>
          </tr>
        </thead>
        <tbody>${tableRows}</tbody>
      </table>
      <div class="desc">
        <strong>컬럼 설명</strong>
        <ul>
          <li><span class="col-label">원본 토큰</span> WebFetch 원본 HTML 전체의 추정 토큰 수. HTML 특수문자 밀도를 반영해 ~3chars/token 기준 적용.</li>
          <li><span class="col-label">추출 전체 토큰</span> Readability/cheerio가 HTML 노이즈를 제거하고 뽑아낸 순수 텍스트의 전체 토큰 수 (max_chars 제한 없음). <strong>추출 품질 절약률의 분모.</strong></li>
          <li><span class="col-label">실반환 토큰</span> max_chars=${MAX_CHARS} 적용 후 LLM에 실제 전달되는 토큰 수. 추출 전체 ≤ max_chars이면 추출 전체와 동일.</li>
          <li><span class="col-label">추출 품질 절약률</span> <code>(1 − 추출전체토큰 ÷ 원본토큰) × 100</code>. max_chars 설정과 무관하게 도구의 순수 추출 능력을 나타냄.</li>
          <li><span class="col-label">실반환 절약률</span> <code>(1 − 실반환토큰 ÷ 원본토큰) × 100</code>. truncate 효과 포함. 실제 LLM 컨텍스트 절약 수치.</li>
        </ul>
        토큰 추정 기준: 원본 HTML ~3chars/token · 추출 텍스트 ~4chars/token · 한국어 ~2chars/token · 추출 로직은 실제 @mozilla/readability + cheerio 사용
      </div>
    </div>
  </div>

<script>
const labels = ${labels};
const rawData = ${rawData};
const fullData = ${fullData};
const truncData = ${truncData};
const qualitySavingsData = ${qualitySavingsData};
const actualSavingsData = ${actualSavingsData};
const hasError = ${JSON.stringify(results.map((r) => !!r.error))};

Chart.defaults.color = '#94a3b8';
Chart.defaults.borderColor = '#2d3748';

new Chart(document.getElementById('barChart'), {
  type: 'bar',
  data: {
    labels,
    datasets: [
      {
        label: 'WebFetch 원본 (tokens)',
        data: rawData,
        backgroundColor: 'rgba(239,68,68,0.8)',
        borderColor: 'rgb(239,68,68)',
        borderWidth: 1,
        borderRadius: 4,
      },
      {
        label: '추출 전체 (tokens, 품질 지표)',
        data: fullData,
        backgroundColor: 'rgba(251,191,36,0.8)',
        borderColor: 'rgb(251,191,36)',
        borderWidth: 1,
        borderRadius: 4,
      },
      {
        label: '실반환 (tokens, MAX_CHARS 적용)',
        data: truncData,
        backgroundColor: 'rgba(99,102,241,0.8)',
        borderColor: 'rgb(99,102,241)',
        borderWidth: 1,
        borderRadius: 4,
      },
    ],
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { position: 'bottom', labels: { padding: 16, font: { size: 11 } } },
      tooltip: {
        callbacks: {
          label: ctx => \` \${ctx.dataset.label}: \${ctx.parsed.y.toLocaleString()} tokens\`,
        },
      },
    },
    scales: {
      x: { ticks: { font: { size: 11 } } },
      y: {
        ticks: { callback: v => v >= 1000 ? (v/1000).toFixed(0)+'K' : v },
        title: { display: true, text: 'Tokens (추정)', font: { size: 11 } },
      },
    },
  },
});

new Chart(document.getElementById('savingsChart'), {
  type: 'bar',
  data: {
    labels,
    datasets: [
      {
        label: '추출 품질 절약률 (%)',
        data: qualitySavingsData,
        backgroundColor: qualitySavingsData.map((v, i) =>
          hasError[i] ? 'rgba(100,100,100,0.3)' :
          v >= 80 ? 'rgba(74,222,128,0.8)' :
          v >= 50 ? 'rgba(251,191,36,0.8)' : 'rgba(248,113,113,0.8)'
        ),
        borderColor: qualitySavingsData.map((v, i) =>
          hasError[i] ? 'rgba(100,100,100,0.5)' :
          v >= 80 ? 'rgb(74,222,128)' :
          v >= 50 ? 'rgb(251,191,36)' : 'rgb(248,113,113)'
        ),
        borderWidth: 1,
        borderRadius: 4,
      },
      {
        label: '실반환 절약률 (%)',
        data: actualSavingsData,
        backgroundColor: 'rgba(99,102,241,0.3)',
        borderColor: 'rgba(99,102,241,0.7)',
        borderWidth: 1,
        borderRadius: 4,
      },
    ],
  },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { position: 'bottom', labels: { padding: 12, font: { size: 11 } } },
      tooltip: {
        callbacks: {
          label: ctx => hasError[ctx.dataIndex] ? ' 측정 실패' : \` \${ctx.dataset.label}: \${ctx.parsed.y}%\`,
        },
      },
    },
    scales: {
      x: { ticks: { font: { size: 11 } } },
      y: {
        min: 0, max: 100,
        ticks: { callback: v => v + '%' },
        title: { display: true, text: '절약률 (%)', font: { size: 11 } },
      },
    },
  },
});
</script>
</body>
</html>`;

const outPath = new URL("./benchmark-result.html", import.meta.url).pathname;
writeFileSync(outPath, html, "utf-8");
console.log(`\n✅ 그래프 생성 완료: ${outPath}`);
console.log("브라우저에서 열려면:");
console.log(`  open ${outPath}`);
