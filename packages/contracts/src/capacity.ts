import type { ModelPool, ModelService, PoolCapacityShare, PoolCapacityTier, PoolGuarantee, SharedCapacity, UsageLimits } from './platform.js';

/** Same inheritance rule as admission; monitoring must never invent a second limit. */
export function effectiveUsageLimits(value:UsageLimits|undefined,defaults:UsageLimits):UsageLimits {
  return !value||value.mode==='inherit'?defaults:value;
}
/** One resolver for admission, the capacity page and command previews: an unregistered identifier, a stopped group and an inherited limit all fall back to the enterprise default. */
export function sharedCapacityLimits(capacities:SharedCapacity[]|undefined,id:string|null|undefined):UsageLimits|undefined {
  if(!id)return undefined;
  const registered=capacities?.find(capacity=>capacity.id===id&&capacity.active);
  return registered&&registered.limits.mode!=='inherit'?registered.limits:undefined;
}
export interface SharedCapacityGroup {id:string;name:string;registered:boolean;active:boolean;limits:UsageLimits|undefined;serviceIds:string[];serviceNames:string[]}
/** Groups follow the identifiers in use, so historical identifiers stay visible without a migration. */
export function sharedCapacityGroups(services:{id:string;name:string;active:boolean;sharedCapacityId:string|null}[],capacities:SharedCapacity[]|undefined):SharedCapacityGroup[] {
  const ids=new Set<string>([...(capacities??[]).map(capacity=>capacity.id),...services.flatMap(service=>service.sharedCapacityId?[service.sharedCapacityId]:[])]);
  return [...ids].map(id=>{
    const registered=capacities?.find(capacity=>capacity.id===id),members=services.filter(service=>service.sharedCapacityId===id);
    return {id,name:registered?.name??id,registered:!!registered,active:registered?registered.active:true,
      limits:sharedCapacityLimits(capacities,id),serviceIds:members.map(service=>service.id),serviceNames:members.map(service=>service.name)};
  }).sort((left,right)=>Number(right.registered)-Number(left.registered)||left.name.localeCompare(right.name,'zh-CN'));
}
export interface CapacityCounter {scopeId:string;requests:number;tokens:number;active:number}
export interface CapacityUsage {requests:number;tokens:number;active:number}
/** Isolation is aligned to the real cost source, never to one service record. */
export function capacityKeyFor(service:{id:string;sharedCapacityId:string|null}):string {
  return service.sharedCapacityId?`shared:${service.sharedCapacityId}`:`service:${service.id}`;
}
export const CAPACITY_USAGE_METRIC={rpm:'requests',tpm:'tokens',concurrency:'active'} as const;
export type PoolCapacityMetric=keyof typeof CAPACITY_USAGE_METRIC;
export interface PoolCapacityImpact {
  key:string;name:string;tier:PoolCapacityTier;before:string;after:string;effectiveFrom:string|null;note:string;
  metrics:{metric:PoolCapacityMetric;total:number;reserved:number;contendable:number}[];
}
const CAPACITY_METRICS=['rpm','tpm','concurrency'] as const satisfies readonly PoolCapacityMetric[];
/** One identifier builder so admission, both stores and the simulator can never disagree. */
export function capacityPoolScopeId(tenantId:string,key:string,poolId:string):string {
  return `${tenantId}:capacity-pool:${key}:${poolId}`;
}
/** A share only binds from the minute window it was saved for; earlier windows keep the previous policy. */
export function shareInForce(share:PoolCapacityShare,now:number=Date.now()):boolean {
  return !share.effectiveFrom||Date.parse(share.effectiveFrom)<=now;
}
export function poolCapacityShare(pool:ModelPool,key:string,now:number=Date.now()):PoolCapacityShare|undefined {
  const share=pool.capacities?.find(item=>item.key===key);
  if(!share||shareInForce(share,now))return share;
  return share.previous?{key,...share.previous}:undefined;
}
export function capacityTracked(pools:ModelPool[],key:string,now=Date.now()):boolean {
  return pools.some(pool=>pool.capacities?.some(share=>share.key===key&&(share.tier!=='shared'||share.previous&&!shareInForce(share,now))));
}
/** Resolve the original hard scope for a pool counter, including pre-isolation reservations. */
export function poolCounterSource(id:string):{id:string;parent:string;poolId:string}|undefined {
  const match=/^([^:]+):capacity-pool:((?:shared|service):[\s\S]+):([^:]+)$/.exec(id);
  return match?{id,parent:`${match[1]}:${match[2]}`,poolId:match[3]}:undefined;
}
/** A capacity key is isolated once any pool declares a tier other than the default on it, inside the current window. */
export function capacityIsolation(pools:ModelPool[],key:string,now:number=Date.now()):boolean {
  return pools.some(pool=>{const tier=poolCapacityShare(pool,key,now)?.tier;return tier!==undefined&&tier!=='shared';});
}
/** Pools whose sources draw on the same cost source, regardless of which service record they use. */
export function poolsOnCapacity(services:Pick<ModelService,'id'|'sharedCapacityId'>[],pools:ModelPool[],key:string):ModelPool[] {
  const serviceIds=new Set(services.filter(service=>capacityKeyFor(service)===key).map(service=>service.id));
  return pools.filter(pool=>pool.entries.some(entry=>serviceIds.has(entry.serviceId)));
}
export interface CapacityDenial {
  scopeId:string;
  metric:PoolCapacityMetric;
  reason:'guarantee_exhausted'|'capacity_exhausted';
  kind:'window_exhausted'|'concurrency_full'|'request_exceeds_limit';
  /** Absolute time keeps idempotent authorization replays from restarting the delay. */
  retryAt?:string;
  retryAfterSeconds?:number;
}
export type PoolCapacityDecision={ok:true}|{ok:false;blocks:Omit<CapacityDenial,'scopeId'|'retryAt'>[]};
/**
 * Reserve-first decision for one metric-bearing request.
 *
 * Reserves are frozen for the whole minute window because consumed usage cannot be reclaimed:
 * `R` is what remains after every reserved pool's guarantee, so an unguaranteed pool can only
 * ever contend for `R`. Only the part of a request that crosses the guarantee line consumes `R`.
 */
export function decidePoolCapacity(input:{shares:{poolId:string;tier:PoolCapacityTier;guarantee?:PoolGuarantee;used:CapacityUsage}[];total:PoolGuarantee|undefined;usedTotal?:CapacityUsage;poolId:string;need:CapacityUsage}):PoolCapacityDecision {
  const total=input.total;
  if(!total)return {ok:true};
  const blocks:Omit<CapacityDenial,'scopeId'|'retryAt'>[]=[];
  for(const metric of CAPACITY_METRICS){
    const capacity=total[metric];
    if(capacity===undefined)continue;
    const usageKey=CAPACITY_USAGE_METRIC[metric],guaranteed=(share:{tier:PoolCapacityTier;guarantee?:PoolGuarantee})=>share.tier==='reserved'?share.guarantee?.[metric]??0:0;
    const reserved=input.shares.reduce((sum,share)=>sum+guaranteed(share),0),contendable=Math.max(0,capacity-reserved);
    const usedTotal=input.usedTotal?.[usageKey]??input.shares.reduce((sum,share)=>sum+share.used[usageKey],0);
    const covered=input.shares.reduce((sum,share)=>sum+Math.min(share.used[usageKey],guaranteed(share)),0);
    const contended=Math.max(0,usedTotal-covered);
    const self=input.shares.find(share=>share.poolId===input.poolId),own=guaranteed(self??{tier:'shared'}),used=self?.used[usageKey]??0;
    const inside=Math.max(0,Math.min(input.need[usageKey],own-used)),overflow=Math.max(0,input.need[usageKey]-inside);
    if(overflow>0&&contended+overflow>contendable)blocks.push({
      metric,reason:own>0?'guarantee_exhausted':'capacity_exhausted',
      kind:input.need[usageKey]>own+contendable?'request_exceeds_limit':metric==='concurrency'?'concurrency_full':'window_exhausted',
    });
  }
  return blocks.length?{ok:false,blocks}:{ok:true};
}
export interface CapacityCounters {collectedAt:string;windowStart:string;windowEnd:string;rows:CapacityCounter[]}
export interface CapacityMetric {used:number;limit:number|null;percent:number|null}
export interface CapacityRow {
  scopeId:string;kind:'service'|'service_model'|'pool'|'shared';resourceId:string;name:string;modelId:string|null;
  poolIds?:string[];
  inherited:boolean;enabled:boolean;rpm:CapacityMetric;tpm:CapacityMetric;concurrency:CapacityMetric;
}
export interface CapacitySnapshot {
  collectedAt:string;windowStart:string;windowEnd:string;quality:'collected'|'collection_failed';rows:CapacityRow[];
}
