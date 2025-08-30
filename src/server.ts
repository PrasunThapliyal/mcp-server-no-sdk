import express from "express";
import morgan from "morgan";
import cors from "cors";
import Ajv from "ajv";
import type {
  JSONRPCRequest,
  JSONRPCSuccess,
  JSONRPCError,
  InitializeRequestParams,
  InitializeResult,
  ToolsListParams,
  ToolsListResult,
  ToolsCallParams,
  ToolsCallResult,
  ToolDef
} from "./types.js";

/**
 * CONFIG
 * ------
 * You can change these to align with your environment.
 */
const SERVER_INFO = { name: "ResearchPaperMCP", title: "Research Paper MCP Server", version: "1.0.0" };
// Per spec, server should echo a supported version. We'll accept any and respond with latest we support.
const SUPPORTED_PROTOCOL_VERSION = "2025-06-18"; // tracks spec revision we built against. :contentReference[oaicite:1]{index=1}
const REQUIRE_VERSION_HEADER = false; // If true, require MCP-Protocol-Version header on requests post-initialize.

// ---- Mock “database” of papers ----
type Paper = { title: string; content: string; tags: string[] };
const PAPERS: Paper[] = [
  {
    title: "Advances in Quantum Computing",
    content: "Quantum computing is a rapidly evolving field. This paper surveys near-term algorithms and error mitigation...",
    tags: ["quantum", "algorithms"]
  },
  {
    title: "Efficient Transformers for Long-Context Reasoning",
    content: "We present techniques for scaling transformer context windows to millions of tokens with segment routing...",
    tags: ["transformers", "long context"]
  },
  {
    title: "ArXiv Mining: Trends in Foundation Models",
    content: "An analysis of arXiv submissions indicates accelerating growth in multimodal models and retrieval-augmented methods...",
    tags: ["arxiv", "foundation models"]
  },
  {
    title: "Healthcare Applications of AI",
    content: "We categorize clinical decision support, imaging, and EHR automation use cases, and discuss validation practices...",
    tags: ["healthcare", "ai"]
  }
];

// ---- JSON Schema for the tool’s input and output (MCP requires JSON Schema) ----
// Input: { topic: string }
const searchInputSchema = {
  type: "object",
  properties: {
    topic: { type: "string", description: "Research topic or keywords" }
  },
  required: ["topic"],
  additionalProperties: false
} as const;

// Output (structuredContent): { papers: [{ title: string, summary: string }] }
const searchOutputSchema = {
  type: "object",
  properties: {
    papers: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          summary: { type: "string" }
        },
        required: ["title", "summary"],
        additionalProperties: false
      }
    }
  },
  required: ["papers"],
  additionalProperties: false
} as const;

// Single tool definition exposed to clients
const TOOLS: ToolDef[] = [
  {
    name: "search_and_summarize_papers",
    title: "Search & Summarize Papers",
    description: "Finds up to two matching papers for a topic and returns brief summaries.",
    inputSchema: searchInputSchema,
    outputSchema: searchOutputSchema
  }
];

// Runtime state for initialization negotiation (simple in-memory for demo)
let initialized = false;

// Utility: create JSON-RPC success and error envelopes
function ok(id: number | string, result: Record<string, unknown>): JSONRPCSuccess {
  return { jsonrpc: "2.0", id, result };
}
function err(id: number | string, code: number, message: string, data?: unknown): JSONRPCError {
  return { jsonrpc: "2.0", id, error: { code, message, data } };
}

// Very small search & “summarize” (first sentence) implementation
function searchPapers(topic: string): Paper[] {
  const t = topic.toLowerCase();
  const scored = PAPERS.map(p => {
    const hay = (p.title + " " + p.content + " " + p.tags.join(" ")).toLowerCase();
    const score =
      (p.title.toLowerCase().includes(t) ? 3 : 0) +
      (p.tags.some(tag => tag.includes(t)) ? 2 : 0) +
      (hay.includes(t) ? 1 : 0);
    return { p, score };
  }).sort((a, b) => b.score - a.score);
  return scored.filter(s => s.score > 0).slice(0, 2).map(s => s.p);
}
function summarize(content: string): string {
  const firstSentence = content.split(".")[0]?.trim() || content.slice(0, 120);
  return firstSentence + ".";
}

const ajv = new Ajv({ allErrors: true, strict: false });
const validateSearchInput = ajv.compile(searchInputSchema);
const validateSearchOutput = ajv.compile(searchOutputSchema);

// HTTP server (JSON-RPC over a single endpoint)
const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));
app.use(morgan("dev"));

/**
 * Optional enforcement of the HTTP header after initialization.
 * MCP over HTTP recommends the header MCP-Protocol-Version on subsequent requests. :contentReference[oaicite:2]{index=2}
 */
app.use((req, res, next) => {
  if (REQUIRE_VERSION_HEADER && initialized && !req.header("MCP-Protocol-Version")) {
    return res.status(428).json({ error: "Missing MCP-Protocol-Version header" });
  }
  next();
});

app.post("/mcp", async (req, res) => {
  const body = req.body as JSONRPCRequest | JSONRPCRequest[];
  const handleOne = async (r: JSONRPCRequest) => {
    // Basic JSON-RPC checks
    if (r.jsonrpc !== "2.0" || !r.method) {
      return err(r.id ?? "null", -32600, "Invalid Request");
    }

    try {
      switch (r.method) {
        /**
         * initialize: first message of the session; negotiate protocol and capabilities. :contentReference[oaicite:3]{index=3}
         */
        case "initialize": {
          if (r.id === undefined) return err("null", -32600, "initialize must have an id");
          const params = (r.params || {}) as InitializeRequestParams;
          const clientRequested = params.protocolVersion || SUPPORTED_PROTOCOL_VERSION;

          const result: InitializeResult = {
            protocolVersion: SUPPORTED_PROTOCOL_VERSION, // server responds with what it supports; client can accept or disconnect
            capabilities: {
              logging: {},
              tools: { listChanged: true }
            },
            serverInfo: SERVER_INFO,
            instructions:
              "This server exposes tools for searching and summarizing research papers. Call tools/list, then tools/call."
          };
          initialized = true;
          return ok(r.id, result);
        }

        /**
         * Client notifies it’s ready; we don’t need to respond. :contentReference[oaicite:4]{index=4}
         */
        case "notifications/initialized": {
          // Notification: no response (must not include id). If ID accidentally present, ignore.
          return null;
        }

        /**
         * tools/list: return available tool definitions (with JSON Schemas). :contentReference[oaicite:5]{index=5}
         */
        case "tools/list": {
          if (r.id === undefined) return err("null", -32600, "tools/list must have an id");
          const _params = (r.params || {}) as ToolsListParams;
          const result: ToolsListResult = { tools: TOOLS, nextCursor: "1" };
          return ok(r.id, result);
        }

        /**
         * tools/call: invoke a named tool with arguments and return content (+ optional structuredContent). :contentReference[oaicite:6]{index=6}
         */
        case "tools/call": {
          if (r.id === undefined) return err("null", -32600, "tools/call must have an id");
          const params = (r.params || {}) as ToolsCallParams;
          if (!params.name) return err(r.id, -32602, "Missing tool name");

          if (params.name === "search_and_summarize_papers") {
            const args = params.arguments ?? {};
            const valid = validateSearchInput(args);
            if (!valid) {
              return err(r.id, -32602, "Invalid arguments", { errors: validateSearchInput.errors });
            }
            const { topic } = args as { topic: string };
            const found = searchPapers(topic);

            const papers = found.map(p => ({ title: p.title, summary: summarize(p.content) }));
            const structuredContent = { papers };

            // Validate our structured output against declared outputSchema
            const okOut = validateSearchOutput(structuredContent);
            if (!okOut) {
              return err(r.id, -32603, "Server produced invalid output", { errors: validateSearchOutput.errors });
            }

            const result: ToolsCallResult = {
              content: [
                {
                  type: "text",
                  text:
                    papers.length === 0
                      ? `No papers found for topic: "${topic}".`
                      : `Top ${papers.length} paper(s) for "${topic}":\n` +
                        papers.map((p, i) => `${i + 1}. ${p.title} — ${p.summary}`).join("\n")
                }
              ],
              structuredContent
            };
            return ok(r.id, result);
          }

          return err(r.id, -32602, `Unknown tool: ${params.name}`);
        }

        default:
          // Unknown method => JSON-RPC error
          if (r.id === undefined) return null;
          return err(r.id, -32601, `Method not found: ${r.method}`);
      }
    } catch (e: any) {
      if (r.id === undefined) return null;
      return err(r.id, -32000, "Server error", { message: String(e?.message || e) });
    }
  };

  // Support both single request and batch per JSON-RPC 2.0
  if (Array.isArray(body)) {
    const promises = body.map(handleOne);
    const results = (await Promise.all(promises)).filter(Boolean);
    if (results.length === 0) return res.status(204).end();
    return res.json(results);
  } else {
    const response = await handleOne(body);
    if (!response) return res.status(204).end(); // notification: no body
    return res.json(response);
  }
});

const PORT = process.env.PORT ? Number(process.env.PORT) : 3333;
app.listen(PORT, () => {
  console.log(`✅ MCP server listening on http://localhost:${PORT}/mcp`);
  console.log(`   Implements: initialize, notifications/initialized, tools/list, tools/call`);
});
