import {describe,expect,it} from 'vitest';
import type {AuthorizeRequest,Plan,RequestIdentity} from '@ai-gateway/contracts';
import {decidePoolCapacity} from '@ai-gateway/contracts';
import {initialWorkspace} from '../platform/seed';
import {DemoStore} from './demo.store';
import {simulatePoolRouting} from '../platform/routing-simulation';

const PROD='pool-prod',TEST='pool-test',DEPTH='shared:deepseek',OTHER='shared:other';

/** Two pools draw on one real upstream (100 RPM). Everything except the shared capacity is explicitly unbounded. */
function harness(){
  const store=new DemoStore(),state=initialWorkspace(),base=store.credentials.get('local-employee-key')!.identity;
  state.members.find(member=>member.id===base.subjectId)!.limits={mode:'none'};
  state.members.push({id:'employee-test-001',name:'测试同事',directoryId:'employee-test',organizationId:'department-engineering',category:'employee',tags:[],roles:['employee'],active:true,validUntil:null,sponsorId:null,limits:{mode:'none'}});
  state.definitions.push({id:'definition-second-model',name:'第二模型',modelId:'test-model-2',contextTokens:32768,description:'',active:true});
  const production=state.services[0];
  production.verification='passed';production.limits={mode:'none'};production.sharedCapacityId='deepseek';
  Object.assign(production.mappings[0],{inputPrice:2,outputPrice:3,cachedInputPrice:0.5});
  const testSource={...structuredClone(production),id:'service-test',name:'测试来源'};
  const otherSource={...structuredClone(production),id:'service-other',name:'另一成本源',sharedCapacityId:'other',mappings:[{...production.mappings[0],definitionId:'definition-second-model'}]};
  state.services.push(testSource,otherSource);
  state.pools=[
    {id:PROD,name:'生产池',entries:[{definitionId:'definition-test-model',serviceId:production.id,open:true}],limits:{mode:'none'},capacities:[{key:DEPTH,tier:'reserved',guarantee:{rpm:60}}]},
    {id:TEST,name:'测试池',entries:[{definitionId:'definition-test-model',serviceId:testSource.id,open:true},{definitionId:'definition-second-model',serviceId:otherSource.id,open:true}],limits:{mode:'none'},capacities:[{key:DEPTH,tier:'reserved',guarantee:{rpm:10}},{key:OTHER,tier:'burst'}]},
  ];
  state.sharedCapacities=[{id:'deepseek',name:'DeepSeek 官方',limits:{mode:'custom',rpm:100},active:true},{id:'other',name:'另一成本源',limits:{mode:'custom',rpm:50},active:true}];
  state.settings.limits={mode:'none'};
  const bind=(subjectId:string,credentialId:string,poolId:string,batchId:string)=>{
    const plan:Plan={id:`plan-${batchId}`,version:1,name:`方案 ${poolId}`,range:{poolId,mode:'follow',definitionIds:[]},amount:10,cadence:'once',quotaDays:30,entitlementDays:365,active:true,limits:{mode:'none'}};
    state.plans.push(plan);
    state.entitlements.push({id:`entitlement-${batchId}`,memberId:subjectId,planId:plan.id,planVersion:1,planSnapshot:plan,range:plan.range,grantedAt:new Date().toISOString(),expiresAt:'2099-01-01T00:00:00Z',status:'active',futureGrants:true,source:'manual',ruleIds:[],periods:['once']});
    store.quotaBatches.set(batchId,{id:batchId,entitlementId:`entitlement-${batchId}`,sourceType:'personal_batch',sourceId:subjectId,organizationId:'org-demo',projectId:null,purpose:'personal',totalAmount:1000,availableAmount:1000,modelIds:['test-model','test-model-2'],expiresAt:'2099-01-01T00:00:00Z'});
    state.keys.push({id:`key-${batchId}`,credentialId,name:`凭据 ${batchId}`,ownerId:subjectId,subjectType:'employee',subjectId,purpose:'personal',projectId:null,masked:'test',keyHash:'unit-only',status:'active',createdAt:new Date().toISOString(),expiresAt:'2099-01-01T00:00:00Z',lastUsedAt:null});
  };
  const identity=(subjectId:string,credentialId:string):RequestIdentity=>({credentialId,subjectType:'employee',subjectId,organizationId:'org-demo',projectId:null});
  bind(base.subjectId,base.credentialId,PROD,'batch-prod');
  bind('employee-test-001','credential-test-001',TEST,'batch-test');
  // The memory store resolves the caller from its own credential map, not from the workspace keys.
  store.credentials.set('credential-test-001',{credentialId:'credential-test-001',apiKey:'credential-test-001',identity:identity('employee-test-001','credential-test-001'),purpose:'personal',active:true,modelIds:['test-model','test-model-2']});
  store.businessState=async()=>structuredClone(state);
  const input=(subjectId:string,credentialId:string,modelId='test-model')=>():AuthorizeRequest=>({requestId:crypto.randomUUID(),idempotencyKey:crypto.randomUUID(),identity:identity(subjectId,credentialId),purpose:'personal',modelId,mode:'chat',estimatedInputTokens:100,maxOutputTokens:200,policyVersion:'capacity-guarantee'});
  return {store,state,test:input('employee-test-001','credential-test-001'),production:input(base.subjectId,base.credentialId),testOther:input('employee-test-001','credential-test-001','test-model-2')};
}

describe('reserve-first pool capacity',()=>{
  it('charges only the portion of a TPM request above the guarantee to contended capacity',()=>{
    const usage=(tokens:number)=>({requests:0,tokens,active:0});
    const input={
      shares:[{poolId:PROD,tier:'reserved' as const,guarantee:{tpm:600},used:usage(0)},
        {poolId:TEST,tier:'reserved' as const,guarantee:{tpm:100},used:usage(95)}],
      total:{tpm:1000},usedTotal:usage(385),poolId:TEST,
    };
    expect(decidePoolCapacity({...input,need:usage(15)})).toEqual({ok:true});
    expect(decidePoolCapacity({...input,need:usage(16)})).toMatchObject({ok:false,blocks:[{metric:'tpm',kind:'window_exhausted'}]});
  });

  it('keeps 60 RPM for production after the test pool spends its guarantee and the contended remainder',async()=>{
    const {store,state,test,production}=harness();
    for(let index=0;index<40;index++)expect((await store.authorize(test())).decision).toBe('allow');
    const exceeded=await store.authorize(test());
    expect(exceeded.decision).not.toBe('allow');
    expect(exceeded.reasonCode).toBe('rate_limited');
    // 100 − (60 + 10) = 30 contended, so the 41st test request is refused while total usage is still 40.
    // The simulator reaches the same conclusion on the same counters, still before the hard cap is reached.
    const simulated=await simulatePoolRouting(state,store,TEST,{modelId:'test-model'});
    expect(simulated.decision.selectedServiceId).toBeNull();
    expect(simulated.decision.candidates?.some(candidate=>candidate.status==='capacity'&&candidate.blockedScopes.some(id=>id.includes('capacity-pool')))).toBe(true);
    expect((await simulatePoolRouting(state,store,PROD,{modelId:'test-model'})).decision.selectedServiceId).toBe('service-local-test');
    for(let index=0;index<60;index++)expect((await store.authorize(production())).decision).toBe('allow');
    expect((await store.authorize(production())).reasonCode).toBe('rate_limited');
  });

  it('does not let unguaranteed traffic bypass the reserve',async()=>{
    const {store,state,test,production}=harness();
    // A burst pool keeps no guarantee, so it may only contend for 100 − 60 = 40.
    state.pools[1].capacities=[{key:DEPTH,tier:'burst'}];
    for(let index=0;index<40;index++)expect((await store.authorize(test())).decision).toBe('allow');
    expect((await store.authorize(test())).reasonCode).toBe('rate_limited');
    // Production's guarantee is untouched by that traffic.
    for(let index=0;index<60;index++)expect((await store.authorize(production())).decision).toBe('allow');
    expect((await store.authorize(production())).reasonCode).toBe('rate_limited');
  });

  it('never charges usage on one cost source against a guarantee on another',async()=>{
    const {store,test,testOther}=harness();
    for(let index=0;index<20;index++)expect((await store.authorize(testOther())).decision).toBe('allow');
    const counters=await store.capacityCounters([`org-demo:capacity-pool:${DEPTH}:${TEST}`,`org-demo:capacity-pool:${OTHER}:${TEST}`]);
    const requests=(scope:string)=>counters.rows.find(row=>row.scopeId===`org-demo:capacity-pool:${scope}:${TEST}`)?.requests??0;
    expect(requests(OTHER)).toBe(20);
    expect(requests(DEPTH)).toBe(0);
    // The full guarantee on the first cost source is still available.
    for(let index=0;index<10;index++)expect((await store.authorize(test())).decision).toBe('allow');
    expect((await store.capacityCounters([`org-demo:capacity-pool:${DEPTH}:${TEST}`])).rows[0].requests).toBe(10);
  });
});
