// Exercise shared limits and scheduled guarantees using the formal commands in an isolated PostgreSQL schema.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {sharedCapacityLimits} from '../packages/contracts/dist/index.js';

const require=createRequire(resolve('apps/control-plane/package.json'));
const {Pool}=require('pg'),{parse}=require('dotenv');
const connectionString=process.env.DATABASE_URL||parse(readFileSync('apps/control-plane/.env')).DATABASE_URL;
assert.ok(connectionString,'development database configuration is required');
const schema=`agp_check_${randomUUID().replaceAll('-','')}`,admin=new Pool({connectionString,connectionTimeoutMillis:5000});
const group=' deepseek-official ',secondGroup='internal-test-only',operator='operator-demo-001';
let store,created=false,checks=0;
const check=(value,label)=>{assert.ok(value,label);checks++;};
const command=(payload)=>({type:'save.shared-capacity',payload,idempotencyKey:randomUUID()});
try{
  await admin.query(`create schema "${schema}"`);created=true;
  Object.assign(process.env,{DATABASE_URL:connectionString,DATABASE_SCHEMA:schema,REDIS_URL:'',PLATFORM_MODE:'development'});
  const {PostgresStore}=require(resolve('apps/control-plane/dist/store/postgres.store.js'));
  const {WorkspaceRepository}=require(resolve('apps/control-plane/dist/platform/workspace.repository.js'));
  const {PlatformService}=require(resolve('apps/control-plane/dist/platform/platform.service.js'));
  const {capacityResources}=require(resolve('apps/control-plane/dist/platform/capacity.js'));
  store=new PostgresStore();await store.initialize();
  const repo=new WorkspaceRepository(store);await repo.initialize();
  const platform=new PlatformService(repo,store);
  const identity=(await store.getDemoCredential('local-employee-key')).identity;
  const dbTime=async()=>Date.parse((await store.capacityCounters([])).collectedAt);
  const waitForBoundary=async at=>{
    for(let now=await dbTime();now<at;now=await dbTime())await wait(Math.min(1000,at-now+10));
  };
  const leaveTimeInWindow=async()=>{
    const now=await dbTime(),end=Math.floor(now/60000)*60000+60000;
    if(end-now<10000)await waitForBoundary(end);
  };
  // Two model services behind one real upstream quota; every other boundary is explicitly unbounded,
  // so the shared capacity limit is the only thing that can refuse the third call.
  await repo.transact(async tx=>{
    const s=tx.state;
    s.settings.limits={mode:'none'};
    s.services[0].verification='passed';s.services[0].limits={mode:'none'};s.services[0].sharedCapacityId=group;
    Object.assign(s.services[0].mappings[0],{inputPrice:2,outputPrice:3,cachedInputPrice:0.5});
    s.services.push({...structuredClone(s.services[0]),id:'service-second',name:'第二来源'});
    s.pools[0].entries[0].open=true;s.pools[0].entries.push({...s.pools[0].entries[0],serviceId:'service-second'});
    s.pools[0].limits={mode:'none'};
    s.members.find(member=>member.id===identity.subjectId).limits={mode:'none'};
    const plan={id:'shared-plan',version:1,name:'Shared capacity test',range:{poolId:s.pools[0].id,mode:'follow',definitionIds:[]},amount:10,cadence:'once',quotaDays:30,entitlementDays:365,active:true,limits:{mode:'none'}};
    s.plans.push(plan);
    s.entitlements.push({id:'shared-entitlement',memberId:identity.subjectId,planId:plan.id,planVersion:1,planSnapshot:plan,range:plan.range,grantedAt:new Date().toISOString(),expiresAt:'2099-01-01T00:00:00Z',status:'active',futureGrants:true,source:'manual',ruleIds:[],periods:['once']});
    s.keys.push({id:'shared-key',credentialId:identity.credentialId,name:'Shared capacity test',ownerId:identity.subjectId,subjectType:'employee',subjectId:identity.subjectId,purpose:'personal',projectId:null,masked:'test',keyHash:'unit-only',status:'active',createdAt:new Date().toISOString(),expiresAt:'2099-01-01T00:00:00Z',lastUsedAt:null});
  });
  await store.withClient(client=>client.query("update quota_batches set entitlement_id='shared-entitlement',expires_at='2099-01-01',available_amount=10 where id='personal-batch-demo-001'"));

  const registration=command({identifier:group,name:'DeepSeek 官方',active:true,limits:{mode:'custom',rpm:2}});
  const preview=await platform.preview(operator,registration);
  check(preview.impact.sharedCapacity?.before==='继承企业默认保护 · 本级不额外限制','preview reports the limit the group uses before registration');
  check(preview.impact.sharedCapacity?.after==='RPM 2','preview reports the explicit limit that will apply');
  check(preview.impact.sharedCapacity?.serviceCount===2,'preview lists the services already counted in this group');
  await platform.execute(operator,{...registration,previewToken:preview.previewToken});

  const state=await repo.read(),rows=capacityResources(state),sharedRow=rows.find(row=>row.kind==='shared'&&row.resourceId===group);
  check(sharedRow?.name==='DeepSeek 官方'&&sharedRow.inherited===false,'the capacity page reads the registered name and stops inheriting');
  check(sharedRow.limits.rpm===2,'the capacity page shows the same effective limit admission enforces');
  check(sharedCapacityLimits(state.sharedCapacities,group)?.rpm===2,'the resolver returns the configured limit once');
  check(rows.find(row=>row.kind==='service'&&row.resourceId===state.services[0].id)?.limits.mode==='none','service level adds no limit, so only the shared scope can refuse');

  const firstServiceId=state.services[0].id,secondServiceId='service-second';
  function input(preferredServiceId){
    let requestId=randomUUID();
    if(preferredServiceId){
      const otherServiceId=preferredServiceId===firstServiceId?secondServiceId:firstServiceId;
      // Stable routing orders candidate services by the request/service hash.
      const rank=id=>createHash('sha256').update(`${requestId}:${id}`).digest('hex');
      while(rank(preferredServiceId)>=rank(otherServiceId))requestId=randomUUID();
    }
    return {requestId,idempotencyKey:randomUUID(),identity,purpose:'personal',modelId:'test-model',mode:'chat',policyVersion:'shared-capacity-check'};
  }
  await leaveTimeInWindow();
  const first=await store.authorize(input(firstServiceId)),second=await store.authorize(input(secondServiceId)),third=await store.authorize(input());
  check(first.decision==='allow'&&first.admission?.route?.serviceId===firstServiceId,'the first service spends one request from the shared budget');
  check(second.decision==='allow'&&second.admission?.route?.serviceId===secondServiceId,'the second service spends the other request from the shared budget');
  check(third.decision!=='allow'&&third.reasonCode==='rate_limited','the next call over the shared limit is refused as rate limited');
  const scopeId=`${state.tenantId}:shared:${group}`;
  const counter=async()=>(await store.capacityCounters([scopeId])).rows.find(row=>row.scopeId===scopeId);
  const spent=await counter();
  check(spent.requests===2,'one shared counter received both transfers, not one counter per service');
  check(spent.active===2,'both allowed calls reserved against the shared scope');

  // Moving a service to another group must not rewrite what is already held.
  const other=command({identifier:secondGroup,name:'内部测试专用',active:true,limits:{mode:'custom',rpm:10}});
  const otherPreview=await platform.preview(operator,other);
  await platform.execute(operator,{...other,previewToken:otherPreview.previewToken});
  const movingService=(await repo.read()).services.find(service=>service.id===secondServiceId);
  const move={type:'save.service',idempotencyKey:randomUUID(),payload:{...movingService,credentialId:null,sharedCapacityId:secondGroup}};
  const movePreview=await platform.preview(operator,move);
  const impact=movePreview.impact.sharedCapacityMove;
  check(impact?.before==='DeepSeek 官方'&&impact?.after==='内部测试专用'&&impact?.existingHold?.includes('原计数作用域'),'the service command previews the move and explains existing holds');
  await platform.execute(operator,{...move,previewToken:movePreview.previewToken});
  const afterMove=await repo.read();
  const newScopeId=`${state.tenantId}:shared:${secondGroup}`,newReservation=await store.authorize(input(secondServiceId));
  check(newReservation.decision==='allow'&&newReservation.admission?.route?.serviceId===secondServiceId
    && newReservation.admission.scopes.some(scope=>scope.id===newScopeId)
    && !newReservation.admission.scopes.some(scope=>scope.id===scopeId),'new reservations on the moved service count against the new group');
  const keptHolds=await counter();
  check(keptHolds.active===2,'existing holds stay in the original group scope after the service moves');
  check(sharedCapacityLimits(afterMove.sharedCapacities,group)?.rpm===2&&sharedCapacityLimits(afterMove.sharedCapacities,secondGroup)?.rpm===10,'each group keeps its own explicit limit after the move');
  const moved=capacityResources(afterMove).filter(row=>row.kind==='shared');
  check(moved.length===2&&moved.every(row=>!row.inherited),'the capacity page lists both groups with explicit limits');

  // Stopping a group falls back to the enterprise default without losing the group or its counters.
  const stop=command({id:group,name:'DeepSeek 官方',active:false,limits:{mode:'custom',rpm:2}});
  const stopPreview=await platform.preview(operator,stop);
  check(stopPreview.impact.sharedCapacity?.after==='继承企业默认保护 · 本级不额外限制','stopping the group previews the fallback to the enterprise default');
  await platform.execute(operator,{...stop,previewToken:stopPreview.previewToken});
  const stopped=await repo.read(),stoppedRow=capacityResources(stopped).find(row=>row.kind==='shared'&&row.resourceId===group);
  check(sharedCapacityLimits(stopped.sharedCapacities,group)===undefined,'a stopped group resolves to the enterprise default');
  check(stopped.services[0].sharedCapacityId===group&&stoppedRow?.name==='DeepSeek 官方','stopping keeps the group, its name and its service references');
  const fallback=await store.authorize(input(firstServiceId));
  check(fallback.decision==='allow'&&fallback.admission?.route?.serviceId===firstServiceId,'the original service can admit a new request after its group falls back to the enterprise defaults');
  const save=async(type,payload)=>{
    const cmd={type,payload,idempotencyKey:randomUUID()},preview=await platform.preview(operator,cmd);
    const {result}=await platform.execute(operator,{...cmd,previewToken:preview.previewToken});
    return {preview,result};
  };
  // Both pools reference the identical service and mapping through the public save path.
  const groupKey='shared:guarantee',hardScope=`org-demo:${groupKey}`;
  await save('save.shared-capacity',{identifier:'guarantee',name:'Guarantee source',limits:{mode:'custom',rpm:100,concurrency:10}});
  const source=(await repo.read()).services.find(service=>service.id===firstServiceId);
  await save('save.service',{...source,sharedCapacityId:'guarantee'});
  const poolDraft=(name)=>({name,entries:[{definitionId:source.mappings[0].definitionId,serviceId:firstServiceId,open:true}],limits:{mode:'none'}});
  const {result:prodPool}=await save('save.pool',poolDraft('生产池'));
  const {result:testPool}=await save('save.pool',poolDraft('测试池'));
  check(prodPool.id!==testPool.id&&prodPool.entries[0].serviceId===testPool.entries[0].serviceId
    &&prodPool.entries[0].definitionId===testPool.entries[0].definitionId,'formal pool commands bind the same service and model in both pools');
  const bind=poolId=>repo.transact(async tx=>{
    const entitlement=tx.state.entitlements.find(item=>item.id==='shared-entitlement');
    entitlement.range={poolId,mode:'follow',definitionIds:[]};entitlement.planSnapshot.range=entitlement.range;
  });
  const spend=async n=>{
    let allowed=0;
    for(let index=0;index<n;index++)if((await store.authorize(input())).decision==='allow')allowed++;
    return allowed;
  };
  const policy=(pool,guarantee)=>save('save.pool',{...poolDraft(pool.name),id:pool.id,capacities:[{key:groupKey,tier:'reserved',guarantee}]});
  await bind(testPool.id);
  await leaveTimeInWindow();
  check(await spend(5)===5,'legacy calls are active before the first policy is saved');
  const {result:prodPolicy}=await policy(prodPool,{rpm:60,concurrency:4});
  const {result:testPolicy}=await policy(testPool,{rpm:10});
  const activation=prodPolicy.capacities[0].effectiveFrom;
  check(activation===testPolicy.capacities[0].effectiveFrom&&await dbTime()<Date.parse(activation),'both policies are pending for the same next database window');
  console.log('Waiting for the scheduled capacity window (up to one minute)');
  await waitForBoundary(Date.parse(activation));
  const testScope=`org-demo:capacity-pool:${groupKey}:${testPool.id}`,prodScope=`org-demo:capacity-pool:${groupKey}:${prodPool.id}`;
  check((await store.capacityCounters([testScope])).rows[0].active===5,'old reservations count in their original pool at activation');
  check(await spend(1)===1,'test can use the one remaining unreserved concurrency slot');
  const concurrency=(await store.authorize(input())).capacity;
  check(concurrency?.kind==='concurrency_full'&&concurrency.retryAt===undefined,'occupied concurrency has a distinct retry condition without a minute reset');
  await bind(prodPool.id);
  check(await spend(4)===4,'production can still use its four concurrent slots');
  await save('save.shared-capacity',{id:'guarantee',name:'Guarantee source',limits:{mode:'custom',rpm:100,concurrency:200}});
  await bind(testPool.id);
  check(await spend(39)===39,'the test pool spends its 10 guarantee plus the 30 contended RPM including its first request');
  const windowDenial=(await store.authorize(input())).capacity;
  check(windowDenial?.kind==='window_exhausted'&&windowDenial.scopeId===testScope&&windowDenial.retryAfterSeconds>0,'the 41st test request has a minute-window retry hint');
  const {result:next}=await policy(prodPool,{rpm:50,concurrency:4});
  check(next.capacities[0].previous?.guarantee?.rpm===60,'editing a live policy freezes the old guarantee for the rest of the window');
  check((await store.authorize(input())).capacity?.kind==='window_exhausted','editing production does not give its current share to test');
  await bind(prodPool.id);
  check(await spend(56)===56,'production still receives its full 60 RPM including its four prior requests');
  check((await store.authorize(input())).reasonCode==='rate_limited','the hard source cap remains authoritative');
  const perPool=await store.capacityCounters([testScope,prodScope,hardScope]);
  const spentOn=scope=>perPool.rows.find(row=>row.scopeId===scope)?.requests??0;
  check(spentOn(testScope)===40&&spentOn(prodScope)===60&&spentOn(hardScope)===100,'final counters agree in the same database window');
  console.log(`PASS ${checks} shared capacity assertions (isolated PostgreSQL; no model requests)`);
}catch(error){console.error(error instanceof assert.AssertionError||error?.message?.startsWith('CHECK:')?error.message:'Shared capacity check failed; private database details are not logged.');process.exitCode=1;}
finally{
  await store?.onModuleDestroy().catch(()=>undefined);
  if(created&&/^agp_check_[a-f0-9]{32}$/.test(schema)){await admin.query(`drop schema "${schema}" cascade`);console.log('CLEANUP owned shared-capacity schema removed');}
  await admin.end();
}
