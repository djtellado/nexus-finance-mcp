#!/usr/bin/env node
/**
 * @nexus-finance/mcp — MCP server for the Nexus Finance API v1.
 *
 * Exposes the following tools to any MCP-compatible host (Claude Desktop,
 * Claude Code, Cursor, etc.):
 *
 *   nexus_analyze          — Run audit/briefing/playbook/commodity analysis
 *   nexus_var_calculator   — Parametric VaR / CVaR (Basel III)
 *   nexus_rwa_calculator   — Portfolio RWA (Standardized Approach)
 *   nexus_market_quote     — Single market quote (equity / fx / commodity)
 *   nexus_bulk_quotes      — Up to 10 quotes in one call
 *   nexus_list_cases       — List compliance cases
 *   nexus_get_case         — Get case detail with findings
 *   nexus_create_case      — Create a new case
 *
 * Configuration (env vars):
 *   NEXUS_FINANCE_API_KEY   — required, must start with nf_
 *   NEXUS_FINANCE_BASE_URL  — optional, default https://app.nexusquantum.finance
 */

import { Server }              from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const API_KEY  = process.env.NEXUS_FINANCE_API_KEY  ?? "";
const BASE_URL = (process.env.NEXUS_FINANCE_BASE_URL ?? "https://app.nexusquantum.finance").replace(/\/$/, "");

if (!API_KEY.startsWith("nf_")) {
  process.stderr.write("ERROR: NEXUS_FINANCE_API_KEY must start with 'nf_'\n");
  process.exit(1);
}

// ---------------------------------------------------------------------------
// HTTP helper
// ---------------------------------------------------------------------------

async function apiRequest(
  method: "GET" | "POST",
  path:   string,
  body?:  unknown,
): Promise<unknown> {
  const url = `${BASE_URL}/api/v1${path}`;
  const res  = await fetch(url, {
    method,
    headers: {
      "Authorization": `Bearer ${API_KEY}`,
      "Content-Type":  "application/json",
      "Accept":        "application/json",
      "User-Agent":    "@nexus-finance/mcp",
    },
    body:   body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });

  const json = await res.json().catch(() => ({ error: "Non-JSON response" }));
  if (!res.ok) {
    const msg = (json as { error?: string }).error ?? `HTTP ${res.status}`;
    throw new Error(`Nexus Finance API error ${res.status}: ${msg}`);
  }
  return json;
}

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

const TOOLS = [
  {
    name:        "nexus_analyze",
    description: "Run a financial analysis (audit, briefing, playbook, or commodity CCC). Returns full LLM output. Not persisted on server (Zero Retention).",
    inputSchema: {
      type: "object",
      properties: {
        type:   { type: "string", enum: ["audit", "briefing", "playbook", "commodity"], description: "Analysis type" },
        tier:   { type: "string", enum: ["qwen-plus","deepseek-v3","kimi-k2","deepseek-r1","claude-sonnet","gemini-3-pro","gpt-5-5","claude-opus"], description: "Model tier" },
        params: { type: "object", description: "Type-specific parameters. audit: {docText, profile, outputLang}. briefing: {commodity, region, timeWindow}. playbook: {counterpartyType, objective, constraints}. commodity: {role, commodity, instrumentType, amount}" },
        caseId: { type: "string", description: "Optional case ID to link this analysis to" },
      },
      required: ["type", "tier", "params"],
    },
  },
  {
    name:        "nexus_var_calculator",
    description: "Compute parametric Value-at-Risk (VaR), Conditional VaR (CVaR), and optional stress test scenarios for a portfolio.",
    inputSchema: {
      type: "object",
      properties: {
        portfolioValue:    { type: "number", description: "Total portfolio value in the given currency" },
        annualVolatility:  { type: "number", description: "Annual volatility as decimal (e.g. 0.18 for 18%)" },
        holdingPeriodDays: { type: "number", description: "Holding period in days (default: 10)" },
        confidenceLevel:   { type: "number", enum: [0.90, 0.95, 0.99], description: "Confidence level (default: 0.95)" },
        currency:          { type: "string", description: "Currency code (default: USD)" },
        includeStress:     { type: "boolean", description: "Include 5-scenario stress test (default: true)" },
        includeMatrix:     { type: "boolean", description: "Include VaR sensitivity matrix (default: false)" },
      },
      required: ["portfolioValue", "annualVolatility"],
    },
  },
  {
    name:        "nexus_rwa_calculator",
    description: "Compute portfolio Risk-Weighted Assets (RWA) using Basel III Standardized Approach. Returns total RWA and capital requirement (8% + buffers = 10.5%).",
    inputSchema: {
      type: "object",
      properties: {
        assets: {
          type: "array",
          items: {
            type: "object",
            properties: {
              assetClass: { type: "string", enum: ["sovereign","bank","corporate","retail","residential_re","commercial_re","equity","off_balance"] },
              exposure:   { type: "number" },
              rating:     { type: "string", enum: ["AAA","AA","A","BBB","BB","B","CCC","unrated"] },
              isListed:   { type: "boolean" },
              ltvRatio:   { type: "number" },
              label:      { type: "string" },
            },
            required: ["assetClass", "exposure"],
          },
          description: "Array of assets with exposure and Basel III asset class",
        },
        availableCapital: { type: "number", description: "Available capital to check adequacy" },
      },
      required: ["assets"],
    },
  },
  {
    name:        "nexus_market_quote",
    description: "Get a real-time market quote for an equity, FX pair, or commodity (powered by Alpha Vantage). Results cached 15 min.",
    inputSchema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Ticker or symbol. Equity: 'AAPL'. FX: 'EUR/USD'. Commodity: 'WTI', 'BRENT', 'GOLD', 'NATGAS'" },
        type:   { type: "string", enum: ["equity", "fx", "commodity"], description: "Quote type (default: equity)" },
      },
      required: ["symbol"],
    },
  },
  {
    name:        "nexus_bulk_quotes",
    description: "Get up to 10 market quotes in a single request (equity, FX, commodity). Results cached 15 min.",
    inputSchema: {
      type: "object",
      properties: {
        requests: {
          type: "array",
          maxItems: 10,
          items: {
            type: "object",
            properties: {
              symbol: { type: "string" },
              type:   { type: "string", enum: ["equity","fx","commodity"] },
            },
            required: ["symbol"],
          },
        },
      },
      required: ["requests"],
    },
  },
  {
    name:        "nexus_list_cases",
    description: "List compliance cases for the authenticated user. Supports pagination and status filter.",
    inputSchema: {
      type: "object",
      properties: {
        limit:  { type: "number", description: "Max results (default: 20, max: 100)" },
        offset: { type: "number", description: "Pagination offset (default: 0)" },
        status: { type: "string", enum: ["open","under_review","closed"], description: "Filter by status" },
      },
    },
  },
  {
    name:        "nexus_get_case",
    description: "Get full case detail including findings and counterparties (no LLM output — Zero Retention).",
    inputSchema: {
      type: "object",
      properties: {
        caseId: { type: "string", description: "Case UUID" },
      },
      required: ["caseId"],
    },
  },
  {
    name:        "nexus_create_case",
    description: "Create a new compliance case.",
    inputSchema: {
      type: "object",
      properties: {
        title:       { type: "string", description: "Case title (max 200 chars)" },
        description: { type: "string", description: "Optional description (max 2000 chars)" },
      },
      required: ["title"],
    },
  },
];

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

const server = new Server(
  { name: "@nexus-finance/mcp", version: "0.1.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;

  try {
    let result: unknown;

    switch (name) {
      case "nexus_analyze": {
        const body: Record<string, unknown> = {
          type:   args.type,
          tier:   args.tier,
          params: args.params ?? {},
        };
        if (args.caseId) body.caseId = args.caseId;
        result = await apiRequest("POST", "/analyze", body);
        // Summarise for the tool caller — output can be very long
        const r = result as { output: string; jobId: string; creditsUsed: number; durationMs: number; killSwitch?: unknown };
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              jobId:       r.jobId,
              creditsUsed: r.creditsUsed,
              durationMs:  r.durationMs,
              killSwitch:  r.killSwitch ?? null,
              outputLength: r.output?.length ?? 0,
              output:      r.output,
            }, null, 2),
          }],
        };
      }

      case "nexus_var_calculator":
        result = await apiRequest("POST", "/risk/var", args);
        break;

      case "nexus_rwa_calculator":
        result = await apiRequest("POST", "/rwa", args);
        break;

      case "nexus_market_quote": {
        const qs = `?symbol=${encodeURIComponent(String(args.symbol))}&type=${encodeURIComponent(String(args.type ?? "equity"))}`;
        result   = await apiRequest("GET", `/market-feeds${qs}`);
        break;
      }

      case "nexus_bulk_quotes":
        result = await apiRequest("POST", "/market-feeds", { requests: args.requests });
        break;

      case "nexus_list_cases": {
        const qs = new URLSearchParams();
        if (args.limit)  qs.set("limit",  String(args.limit));
        if (args.offset) qs.set("offset", String(args.offset));
        if (args.status) qs.set("status", String(args.status));
        result = await apiRequest("GET", `/cases${qs.size ? `?${qs}` : ""}`);
        break;
      }

      case "nexus_get_case":
        result = await apiRequest("GET", `/cases/${encodeURIComponent(String(args.caseId))}`);
        break;

      case "nexus_create_case":
        result = await apiRequest("POST", "/cases", { title: args.title, description: args.description });
        break;

      default:
        return { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true };
    }

    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };

  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { content: [{ type: "text", text: `Error: ${msg}` }], isError: true };
  }
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write("@nexus-finance/mcp server started\n");
}

main().catch((err) => {
  process.stderr.write(`Fatal: ${err}\n`);
  process.exit(1);
});
