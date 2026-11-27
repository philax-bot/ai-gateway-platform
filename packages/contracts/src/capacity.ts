import type { SharedCapacity, UsageLimits } from './platform.js';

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
