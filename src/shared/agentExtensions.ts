export const EXTERNAL_MCP_TOOL_NAMES: ReadonlySet<string> = new Set(['listMcpServerTools', 'callMcpServerTool']);

export type AgentExtensionSummary =
  | { readonly id: string; readonly kind: 'skill'; readonly name: string; readonly builtIn?: true; readonly description?: string }
  | { readonly id: string; readonly kind: 'mcp'; readonly name: string; readonly url: string };

export type AgentExtensionAction =
  | { readonly kind: 'list' }
  | { readonly kind: 'import-skill' }
  | { readonly kind: 'add-mcp'; readonly name: string; readonly url: string }
  | { readonly kind: 'remove'; readonly id: string };
