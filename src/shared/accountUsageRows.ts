import { LOCAL_CHAT_MODEL_IDS, type LocalChatRuntime } from './agentChat';
import type { ProviderQuotaWindow, ProviderUsageSnapshot } from './providerUsage';
const CLI_LABELS={codex:'Codex CLI','claude-code':'Claude Code',agy:'Antigravity CLI',opencode:'OpenCode CLI'} as const;
export type AccountUsageRow={id:string;label:string;windows?:readonly ProviderQuotaWindow[];cli?:boolean;requestIds:readonly string[];hint?:string};
/** A shared quota is a single observation, not the sum of transport percentages. */
export function accountUsageRows(snapshot:ProviderUsageSnapshot|null,connected:boolean,providers:readonly {id:string;label:string}[],runtime:LocalChatRuntime|null|undefined):AccountUsageRow[]{
  const rows:AccountUsageRow[]=providers.map(provider=>({id:provider.id,label:provider.label+(['openai','anthropic'].includes(provider.id)?' API':''),requestIds:[provider.id]}));
  const sameAccount=!!snapshot?.codex?.accountKey&&snapshot.codex.accountKey===snapshot.cliAccountKeys?.codex;
  if(connected){const app=snapshot?.codex?.windows??[];rows.unshift({id:'codex',label:'Codex',windows:app.length?app:sameAccount?(snapshot?.cliQuotas?.codex??[]):[],requestIds:sameAccount?['codex',LOCAL_CHAT_MODEL_IDS.codex]:['codex']});}
  for(const cli of Object.keys(CLI_LABELS) as LocalChatRuntime[]){
    if(cli==='codex'&&connected&&sameAccount)continue;
    const id=LOCAL_CHAT_MODEL_IDS[cli],windows=snapshot?.cliQuotas?.[cli];
    if(windows!==undefined||snapshot?.recentRequests[id]||cli===runtime)rows.push({id,label:CLI_LABELS[cli],cli:true,...(cli==='claude-code'&&!windows?.length?{hint:'Claude subscription usage unavailable. Check Claude Code login and subscription access.'}:{}),...(windows!==undefined?{windows}:{}),requestIds:[id]});
  }
  return rows;
}
