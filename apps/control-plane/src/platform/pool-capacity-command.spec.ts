import {afterEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import type {AuthorizeRequest,PlatformCommand,RequestIdentity} from '@ai-gateway/contracts';
import {DemoStore} from '../store/demo.store';
import {WorkspaceRepository} from './workspace.repository';
import {PlatformService} from './platform.service';

const OPERATOR='operator-demo-001',EMPLOYEE='employee-demo-001',TEST_MEMBER='employee-test-001';
const DEFINITION='definition-test-model',SERVICE='service-local-test',KEY='shared:deepseek';
const entry=()=>({definitionId:DEFINITION,serviceId:SERVICE,open:true,weight:1,priority:0});
const routing={strategy:'stable' as const,failureThreshold:0,cooldownSeconds:30};

afterEach(()=>vi.useRealTimers());

/** Both pools hold the same (service, model) — the business case that used to be unreachable through save.pool. */
async function fixture(){
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime('2026-11-27T10:00:20Z');
  const store=new DemoStore(),repo=new WorkspaceRepository(store);await repo.initialize();store.businessState=()=>repo.read();
  const platform=new PlatformService(repo,store);
  await repo.transact(async tx=>{
    const state=tx.state;
    state.settings.limits={mode:'none'};
    state.services[0].verification='passed';state.services[0].limits={mode:'none'};state.services[0].sharedCapacityId='deepseek';
    Object.assign(state.services[0].mappings[0],{inputPrice:2,outputPrice:3,cachedInputPrice:0.5});
    state.members.find(member=>member.id===EMPLOYEE)!.limits={mode:'none'};
    state.members.push({id:TEST_MEMBER,name:'测试同事',directoryId:'employee-test',organizationId:'department-engineering',category:'employee',tags:[],roles:['employee'],active:true,validUntil:null,sponsorId:null,limits:{mode:'none'}});
  });
  const command=async(type:string,payload:Record<string,unknown>)=>{
    const input:PlatformCommand={type,payload,idempotencyKey:randomUUID()},preview=await platform.preview(OPERATOR,input);
    return {preview,result:(await platform.execute(OPERATOR,{...input,previewToken:preview.previewToken})).result as {id:string;name:string}};
  };
  await command('save.shared-capacity',{identifier:'deepseek',name:'DeepSeek 官方',active:true,limits:{mode:'custom',rpm:100}});
  const bind=async(subjectId:string,credentialId:string,poolId:string,batchId:string)=>{
    await repo.transact(async tx=>{
      const state=tx.state,plan={id:`plan-${batchId}`,version:1,name:`方案 ${batchId}`,range:{poolId,mode:'follow' as const,definitionIds:[]},amount:10,cadence:'once' as const,quotaDays:30,entitlementDays:365,active:true,limits:{mode:'none' as const}};
      state.plans.push(plan);
      state.entitlements.push({id:`entitlement-${batchId}`,memberId:subjectId,planId:plan.id,planVersion:1,planSnapshot:plan,range:plan.range,grantedAt:new Date().toISOString(),expiresAt:'2099-01-01T00:00:00Z',status:'active',futureGrants:true,source:'manual',ruleIds:[],periods:['once']});
      state.keys.push({id:`key-${batchId}`,credentialId,name:`凭据 ${batchId}`,ownerId:subjectId,subjectType:'employee',subjectId,purpose:'personal',projectId:null,masked:'test',keyHash:'unit-only',status:'active',createdAt:new Date().toISOString(),expiresAt:'2099-01-01T00:00:00Z',lastUsedAt:null});
    });
    store.quotaBatches.set(batchId,{id:batchId,entitlementId:`entitlement-${batchId}`,sourceType:'personal_batch',sourceId:subjectId,organizationId:'org-demo',projectId:null,purpose:'personal',totalAmount:1000,availableAmount:1000,modelIds:['test-model'],expiresAt:'2099-01-01T00:00:00Z'});
  };
  const identity=(subjectId:string,credentialId:string):RequestIdentity=>({credentialId,subjectType:'employee',subjectId,organizationId:'org-demo',projectId:null});
  const base=store.credentials.get('local-employee-key')!.identity;
  store.credentials.set('credential-test-001',{credentialId:'credential-test-001',apiKey:'credential-test-001',identity:identity(TEST_MEMBER,'credential-test-001'),purpose:'personal',active:true,modelIds:['test-model']});
  const request=(subjectId:string,credentialId:string)=>():AuthorizeRequest=>({requestId:randomUUID(),idempotencyKey:randomUUID(),identity:identity(subjectId,credentialId),purpose:'personal',modelId:'test-model',mode:'chat',estimatedInputTokens:100,maxOutputTokens:200,policyVersion:'pool-capacity-command'});
  return {store,repo,platform,command,bind,base,production:request(base.subjectId,base.credentialId),test:request(TEST_MEMBER,'credential-test-001')};
}

describe('pool capacity through the operator command',()=>{
  it('saves the same service and model into two pools and then keeps 60 RPM for production',async()=>{
    const {store,repo,command,bind,base,production,test}=await fixture();
    const {result:productionPool}=await command('save.pool',{name:'生产池',routing,entries:[entry()],limits:{mode:'none'},capacities:[{key:KEY,tier:'reserved',guarantee:{rpm:60}}]});
    const {result:testPool}=await command('save.pool',{name:'测试池',routing,entries:[entry()],limits:{mode:'none'},capacities:[{key:KEY,tier:'reserved',guarantee:{rpm:10}}]});
    const state=await repo.read();
    const saved=state.pools.filter(pool=>[productionPool.id,testPool.id].includes(pool.id));
    expect(saved.map(pool=>pool.entries[0])).toEqual([
      expect.objectContaining({serviceId:SERVICE,definitionId:DEFINITION}),
      expect.objectContaining({serviceId:SERVICE,definitionId:DEFINITION}),
    ]);
    // A policy binds from the next minute window, so the saving minute keeps the previous policy.
    expect(saved.map(pool=>pool.capacities?.[0]?.effectiveFrom)).toEqual(['2026-11-27T10:01:00.000Z','2026-11-27T10:01:00.000Z']);
    await bind(base.subjectId,base.credentialId,productionPool.id,'batch-prod');
    await bind(TEST_MEMBER,'credential-test-001',testPool.id,'batch-test');
    vi.setSystemTime('2026-11-27T10:01:05Z');
    for(let index=0;index<40;index++)expect((await store.authorize(test())).decision).toBe('allow');
    expect((await store.authorize(test())).reasonCode).toBe('rate_limited');
    for(let index=0;index<60;index++)expect((await store.authorize(production())).decision).toBe('allow');
    expect((await store.authorize(production())).reasonCode).toBe('rate_limited');
  });

  it('starts a guarantee in the next window instead of under-counting the window it was saved in',async()=>{
    const {store,repo,command,bind,base,production,test}=await fixture();
    const {result:productionPool}=await command('save.pool',{name:'生产池',routing,entries:[entry()],limits:{mode:'none'}});
    const {result:testPool}=await command('save.pool',{name:'测试池',routing,entries:[entry()],limits:{mode:'none'}});
    await bind(base.subjectId,base.credentialId,productionPool.id,'batch-prod');
    await bind(TEST_MEMBER,'credential-test-001',testPool.id,'batch-test');
    // The test pool already spent 30 RPM in this window before anyone configured a guarantee.
    for(let index=0;index<30;index++)expect((await store.authorize(test())).decision).toBe('allow');
    const {preview}=await command('save.pool',{id:testPool.id,name:'测试池',routing,entries:[entry()],limits:{mode:'none'},capacities:[{key:KEY,tier:'reserved',guarantee:{rpm:10}}]});
    expect(preview.impact.poolCapacities).toEqual([expect.objectContaining({key:KEY,tier:'reserved',effectiveFrom:'2026-11-27T10:01:00.000Z',totalRpm:100,reservedRpm:10,contendableRpm:90})]);
    await command('save.pool',{id:productionPool.id,name:'生产池',routing,entries:[entry()],limits:{mode:'none'},capacities:[{key:KEY,tier:'reserved',guarantee:{rpm:60}}]});
    const saved=(await repo.read()).pools.find(pool=>pool.id===testPool.id)!;
    expect(saved.capacities?.[0]?.effectiveFrom).toBe('2026-11-27T10:01:00.000Z');
    // Same window: the new policy is not in force yet, so nothing is retroactively re-judged.
    for(let index=0;index<5;index++)expect((await store.authorize(test())).decision).toBe('allow');
    // Next window: the guarantee binds from fresh counters, so 40 + 60 still holds.
    vi.setSystemTime('2026-11-27T10:01:05Z');
    for(let index=0;index<40;index++)expect((await store.authorize(test())).decision).toBe('allow');
    expect((await store.authorize(test())).reasonCode).toBe('rate_limited');
    for(let index=0;index<60;index++)expect((await store.authorize(production())).decision).toBe('allow');
    expect((await store.authorize(production())).reasonCode).toBe('rate_limited');
  });

  it('rejects a guarantee that exceeds the source total or the pool cap',async()=>{
    const {platform}=await fixture();
    const preview=(payload:Record<string,unknown>)=>platform.preview(OPERATOR,{type:'save.pool',payload,idempotencyKey:randomUUID()});
    await expect(preview({name:'过大保证',routing,entries:[entry()],limits:{mode:'none'},capacities:[{key:KEY,tier:'reserved',guarantee:{rpm:150}}]})).rejects.toMatchObject({status:409});
    await expect(preview({name:'超池上限',routing,entries:[entry()],limits:{mode:'custom',rpm:20},capacities:[{key:KEY,tier:'reserved',guarantee:{rpm:30}}]})).rejects.toMatchObject({status:409});
    await expect(preview({name:'无保证的保留',routing,entries:[entry()],limits:{mode:'none'},capacities:[{key:KEY,tier:'reserved'}]})).rejects.toMatchObject({status:400});
    await expect(preview({name:'非法成本源',routing,entries:[entry()],limits:{mode:'none'},capacities:[{key:'shared:absent',tier:'reserved',guarantee:{rpm:10}}]})).rejects.toMatchObject({status:400});
  });

  it('keeps the active guarantee through edits and withdrawals, and rejects a preview from the previous minute',async()=>{
    const {store,platform,command,bind,base,production,test}=await fixture();
    const poolDraft={routing,entries:[entry()],limits:{mode:'none'}};
    const prod={...poolDraft,name:'生产池',capacities:[{key:KEY,tier:'reserved',guarantee:{rpm:60}}]};
    const {result:prodPool}=await command('save.pool',prod);
    const {result:testPool}=await command('save.pool',{...poolDraft,name:'测试池',capacities:[{key:KEY,tier:'reserved',guarantee:{rpm:10}}]});
    await bind(base.subjectId,base.credentialId,prodPool.id,'batch-prod');
    await bind(TEST_MEMBER,'credential-test-001',testPool.id,'batch-test');
    vi.setSystemTime('2026-11-27T10:01:05Z');
    for(let index=0;index<40;index++)expect((await store.authorize(test())).decision).toBe('allow');
    const updated={...prod,id:prodPool.id,capacities:[{key:KEY,tier:'reserved',guarantee:{rpm:50}}]};
    await command('save.pool',updated);
    expect((await store.authorize(test())).capacity).toMatchObject({kind:'window_exhausted',retryAfterSeconds:55});
    const {preview}=await command('save.pool',{...updated,capacities:[]});
    expect(preview.impact.poolCapacities).toEqual([expect.objectContaining({before:'RPM 60',after:'无保证份额',effectiveFrom:'2026-11-27T10:02:00.000Z'})]);
    expect((await store.authorize(test())).reasonCode).toBe('rate_limited');
    for(let index=0;index<60;index++)expect((await store.authorize(production())).decision).toBe('allow');
    const restore:PlatformCommand={type:'save.pool',payload:updated,idempotencyKey:randomUUID()};
    const oldPreview=await platform.preview(OPERATOR,restore);
    vi.setSystemTime('2026-11-27T10:02:01Z');
    await expect(platform.execute(OPERATOR,{...restore,previewToken:oldPreview.previewToken})).rejects.toThrow('preview is stale');
    expect((await store.authorize(test())).decision).toBe('allow');
  });

  it('attributes old in-flight requests to their original pool and only releases contention after settlement',async()=>{
    const {store,command,bind,base,production,test}=await fixture();
    await command('save.shared-capacity',{id:'deepseek',name:'DeepSeek 官方',limits:{mode:'custom',rpm:100,concurrency:10}});
    const draft={routing,entries:[entry()],limits:{mode:'none'}};
    const {result:prodPool}=await command('save.pool',{...draft,name:'生产池'});
    const {result:testPool}=await command('save.pool',{...draft,name:'测试池'});
    await bind(base.subjectId,base.credentialId,prodPool.id,'batch-prod');
    await bind(TEST_MEMBER,'credential-test-001',testPool.id,'batch-test');
    const old=[];
    for(let index=0;index<5;index++)old.push(await store.authorize(test()));
    expect(old.every(result=>result.decision==='allow')).toBe(true);
    await command('save.pool',{...draft,id:prodPool.id,name:'生产池',capacities:[{key:KEY,tier:'reserved',guarantee:{concurrency:4}}]});
    vi.setSystemTime('2026-11-27T10:01:05Z');
    expect((await store.capacityCounters([`org-demo:capacity-pool:${KEY}:${testPool.id}`])).rows[0].active).toBe(5);
    expect((await store.authorize(test())).decision).toBe('allow');
    const blocked=await store.authorize(test());
    expect(blocked.capacity).toMatchObject({metric:'concurrency',kind:'concurrency_full'});
    expect(blocked.capacity?.retryAt).toBeUndefined();
    for(let index=0;index<4;index++)expect((await store.authorize(production())).decision).toBe('allow');
    await store.settle({requestId:old[0].requestId,idempotencyKey:randomUUID(),reservationId:old[0].reservation!.reservationId,
      outcome:'rejected_before_upstream',forwarded:false,usageFinal:true,inputTokens:0,outputTokens:0,completedAt:new Date().toISOString()});
    expect((await store.authorize(test())).decision).toBe('allow');
  });

  it('blocks capacity reductions, source moves and default changes that would invalidate a saved guarantee',async()=>{
    const {repo,platform,command}=await fixture();
    await command('settings.update',{limits:{mode:'custom',rpm:100}});
    const draft={name:'生产池',routing,entries:[entry()],limits:{mode:'inherit'},capacities:[{key:KEY,tier:'reserved',guarantee:{rpm:60}}]};
    const {result:pool}=await command('save.pool',draft);
    const {capacities:_,...withoutPolicy}=draft;
    await command('save.pool',{...withoutPolicy,id:pool.id});
    expect((await repo.read()).pools.find(item=>item.id===pool.id)?.capacities?.[0]?.guarantee?.rpm).toBe(60);
    const source=(await repo.read()).services[0];
    const preview=(type:string,payload:Record<string,unknown>)=>platform.preview(OPERATOR,{type,payload,idempotencyKey:randomUUID()});
    await expect(preview('save.shared-capacity',{id:'deepseek',name:'DeepSeek 官方',limits:{mode:'custom',rpm:50}})).rejects.toMatchObject({status:409});
    await expect(preview('save.shared-capacity',{id:'deepseek',name:'DeepSeek 官方',limits:{mode:'inherit'}})).rejects.toMatchObject({status:409});
    await expect(preview('save.service',{...source,sharedCapacityId:null})).rejects.toMatchObject({status:409});
    await expect(preview('settings.update',{limits:{mode:'custom',rpm:50}})).rejects.toMatchObject({status:409});
  });
});
