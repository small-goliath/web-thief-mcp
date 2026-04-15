# web-thief-mcp

웹 페이지를 가져와 LLM에 필요한 내용만 추출해 반환하는 MCP 서버입니다. 원본 HTML을 그대로 전달하는 대신 Readability/cheerio 기반 추출로 컨텍스트 토큰 소비를 대폭 줄입니다.

## Benchmark

> 원본 HTML(WebFetch) 대비 `smart_fetch` 추출 효율 측정 결과

![benchmark](benchmark/benchmark-full-2026-04-15T06-38-26-457Z.png)

| 지표 | 값 |
|------|----|
| 평균 추출 품질 절약률 | **79%** |
| 평균 실반환 절약률 (max_chars=5000) | **90%** |
| 평균 컨텍스트 효율 | **15x** |

### 상세 결과

| URL | 모드 | 원본 토큰 | 추출 전체 토큰 | 실반환 토큰 | 품질 절약률 | 실반환 절약률 |
|-----|------|----------:|-------------:|----------:|:-----------:|:-----------:|
| Wikipedia (TypeScript) | article | 92,318 | 5,483 | 1,258 | 94% | 99% |
| MDN (Fetch API) | article | 48,454 | 664 | 664 | 99% | 99% |
| Node.js (Getting Started) | article | 20,396 | 869 | 869 | 96% | 96% |
| MDN (Array, code) | code | 78,732 | 6,819 | 1,254 | 91% | 98% |
| Wikipedia (TypeScript) | table | 92,318 | 5,650 | 1,254 | 94% | 99% |
| GitHub README (Express) | raw | 2,541 | 2,540 | 1,254 | 0% | 51% |

- **추출 품질 절약률**: max_chars 제한 없이 Readability/cheerio가 HTML 노이즈를 얼마나 제거했는지
- **실반환 절약률**: max_chars=5000 적용 후 실제 LLM에 전달되는 토큰 기준

벤치마크 재실행: `node benchmark/benchmark.mjs`

## Tools

### `smart_fetch`
웹 페이지를 가져와 모드에 따라 필요한 내용만 추출합니다.

```json
{
  "url": "https://example.com",
  "mode": "article",
  "max_chars": 5000
}
```

| 모드 | 설명 |
|------|------|
| `article` (기본) | Readability로 본문만 추출. nav/광고/사이드바 제거 |
| `code` | `<pre>`, `<code>` 블록만 수집 |
| `table` | `<table>`을 Markdown 테이블로 변환 |
| `raw` | 전체 텍스트 (plain text URL은 Readability 스킵) |

---

### `fetch_structure`
페이지 전체를 읽기 전에 구조(제목, 헤딩 계층)만 확인합니다. ~200 토큰.

```json
{
  "url": "https://example.com"
}
```

반환 예시:
```json
{
  "title": "Page Title",
  "meta_description": "...",
  "estimated_total_chars": 84000,
  "headings": [
    { "level": 1, "text": "Introduction", "id": "intro" },
    { "level": 2, "text": "Installation", "id": "installation" }
  ]
}
```

---

### `fetch_section`
`fetch_structure`로 파악한 섹션 중 필요한 부분만 가져옵니다.

```json
{
  "url": "https://example.com",
  "heading": "Installation",
  "max_chars": 5000
}
```

```json
{
  "url": "https://example.com",
  "selector": "#installation",
  "max_chars": 5000
}
```

---

### `extract_schema`
CSS 셀렉터 스키마로 구조화된 데이터를 추출합니다.

```json
{
  "url": "https://example.com/product",
  "schema": {
    "title": "h1",
    "price": ".price-tag",
    "features": "ul.features li"
  }
}
```

반환:
```json
{
  "title": "Product Name",
  "price": "$99",
  "features": ["Feature A", "Feature B", "Feature C"]
}
```

## Recommended Workflow

```
1. fetch_structure  → 페이지 구조 파악 (~200 tokens)
2. fetch_section    → 필요한 섹션만 추출
   or
   smart_fetch      → 페이지 전체를 모드별로 추출
3. extract_schema   → 반복 구조 데이터가 필요할 때
```

## Installation

```bash
npm install
npm run build
```

### Claude Code에 등록

```bash
claude mcp add --scope user web-thief-mcp node /path/to/web-thief-mcp/dist/index.js
```

## Stack

- [@mozilla/readability](https://github.com/mozilla/readability) — Firefox Reader Mode 기반 본문 추출
- [cheerio](https://cheerio.js.org/) — 서버사이드 DOM 파싱 / 셀렉터
- [jsdom](https://github.com/jsdom/jsdom) — Readability용 DOM 환경
- [@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk) — MCP 서버 프레임워크
