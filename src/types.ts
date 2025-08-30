// Minimal JSON-RPC 2.0 types and MCP structures we need for this server.
// (Shapes match the spec pages cited; we implement only what we use.)

export type JSONRPCId = number | string;

export interface JSONRPCRequest {
  jsonrpc: "2.0";
  id?: JSONRPCId; // omitted for notifications
  method: string;
  params?: Record<string, unknown>;
}

export interface JSONRPCSuccess {
  jsonrpc: "2.0";
  id: JSONRPCId;
  result: Record<string, unknown>;
}

export interface JSONRPCError {
  jsonrpc: "2.0";
  id: JSONRPCId;
  error: { code: number; message: string; data?: unknown };
}

// ---- MCP basics ----
export interface InitializeRequestParams {
  protocolVersion: string; // e.g., "2024-11-05" or "2025-06-18"
  capabilities?: Record<string, unknown>;
  clientInfo?: { name: string; title?: string; version?: string };
  _meta?: Record<string, unknown>;
}

export interface InitializeResult {
  protocolVersion: string;
  capabilities: {
    logging?: Record<string, unknown>;
    prompts?: { listChanged?: boolean };
    resources?: { subscribe?: boolean; listChanged?: boolean };
    tools?: { listChanged?: boolean };
    experimental?: Record<string, unknown>;
  };
  serverInfo: { name: string; title?: string; version?: string };
  instructions?: string;
}

export interface ToolsListParams {
  cursor?: string;
}

export interface ToolDef {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

export interface ToolsListResult {
  tools: ToolDef[];
  nextCursor?: string | null;
}

export interface ToolsCallParams {
  name: string;
  arguments?: Record<string, unknown>;
}

export interface ToolsCallResult {
  content?: Array<
    | { type: "text"; text: string }
    | { type: "image"; data: string; mimeType: string; annotations?: Record<string, unknown> }
    | { type: "audio"; data: string; mimeType: string }
    | { type: "resource_link"; uri: string; name?: string; description?: string; mimeType?: string; annotations?: Record<string, unknown> }
    | { type: "resource"; resource: Record<string, unknown> }
  >;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}
