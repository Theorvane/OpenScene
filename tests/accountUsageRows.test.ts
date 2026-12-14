import { expect,it } from 'vitest';
import { accountUsageRows } from '../src/shared/accountUsageRows';
it('merges matching Codex identities once, chooses a source without adding percentages, and keeps request tokens distinct',()=>{
  const rows=accountUsageRows({codex:{state:'available',accountKey:'same',windows:[{usedPercent:20}]},cliQuotas:{codex:[{usedPercent:21}]},cliAccountKeys:{codex:'same'},recentRequests:{}},true,[],undefined);
  expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({label:'Codex',windows:[{usedPercent:20}]});
});
it('does not combine different or unknown accounts, and falls back to same-account CLI quota on failure',()=>{
  const snapshot={codex:{state:'unavailable' as const,accountKey:'app',windows:[]},cliQuotas:{codex:[{usedPercent:9}]},cliAccountKeys:{codex:'app'},recentRequests:{}};
  expect(accountUsageRows(snapshot,true,[],undefined)).toMatchObject([{windows:[{usedPercent:9}]}]);
  expect(accountUsageRows({...snapshot,cliAccountKeys:{codex:'other'}},true,[],undefined)).toHaveLength(2);
  expect(accountUsageRows({...snapshot,cliAccountKeys:{}},true,[],undefined)).toHaveLength(2);
});
it('shows Claude quota without a selected runtime and never combines API billing with subscription quota',()=>{
  expect(accountUsageRows({codex:null,cliQuotas:{'claude-code':[{usedPercent:35,windowSeconds:18000}]},recentRequests:{}},false,[{id:'anthropic',label:'Anthropic'}],undefined)).toMatchObject([{id:'anthropic'},{label:'Claude Code',windows:[{usedPercent:35}]}]);
});
