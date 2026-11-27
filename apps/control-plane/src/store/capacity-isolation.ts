import {BadRequestException,ConflictException} from '@nestjs/common';
import {
  CAPACITY_USAGE_METRIC,capacityIsolation,capacityKeyFor,capacityPoolScopeId,capacityTracked,decidePoolCapacity,effectiveUsageLimits,poolsOnCapacity,poolCapacityShare,sharedCapacityLimits,
  type AdmissionScope,type CapacityDenial,type CapacityUsage,type PoolCapacityShare,type PoolCapacityTier,type PoolGuarantee,type UsageLimits,type WorkspaceState,
} from '@ai-gateway/contracts';

/** Everything the reserve decision needs, kept as a Pick so both stores and the simulator can pass their own snapshot. */
export type IsolationState=Pick<WorkspaceState,'tenantId'|'pools'|'services'|'settings'|'sharedCapacities'>;
type RoutedAdmission={route:{serviceId:string;poolId:string}|null;estimatedTokens:number;scopes:AdmissionScope[]};
const METRICS=['rpm','tpm','concurrency'] as const;
const TIERS:PoolCapacityTier[]=['reserved','burst','shared'];

/** Start of the next minute window: a saved policy never rewrites the window it was saved in. */
export function nextCapacityWindow(now:number=Date.now()):string {
  return new Date(Math.floor(now/60000)*60000+60000).toISOString();
}
function sourceLimits(state:IsolationState,key:string):UsageLimits|undefined {
  if(key.startsWith('shared:'))return sharedCapacityLimits(state.sharedCapacities,key.slice(7));
  return state.services.find(service=>capacityKeyFor(service)===key)?.limits;
}
/** The total a capacity key may spend: the registered shared limit, else the service limit, else the enterprise default. */
export function capacityTotal(state:IsolationState,key:string):PoolGuarantee|undefined {
  const effective=effectiveUsageLimits(sourceLimits(state,key),state.settings.limits);
  return effective.mode==='custom'?effective:undefined;
}

/** Read-only sibling scopes: they are never locked, because the shared capacity scope already serializes the group. */
export function capacityReadScopeIds(state:IsolationState|undefined,admissions:RoutedAdmission[]):string[] {
  if(!state)return [];
  const ids=new Set<string>();
  for(const admission of admissions){
    const route=admission.route;
    if(!route)continue;
    const service=state.services.find(item=>item.id===route.serviceId);
    if(!service)continue;
    const key=capacityKeyFor(service);
    if(!capacityTracked(state.pools,key))continue;
    for(const pool of poolsOnCapacity(state.services,state.pools,key))ids.add(capacityPoolScopeId(state.tenantId,key,pool.id));
  }
  return [...ids];
}

const emptyUsage={requests:0,tokens:0,active:0};
type CapacityBlock=Omit<CapacityDenial,'retryAt'|'retryAfterSeconds'>;

function isolationBlocks(state:IsolationState|undefined,admission:RoutedAdmission,usage:(scopeId:string)=>CapacityUsage|undefined,now:number,need:CapacityUsage):CapacityBlock[]{
  if(!state||!admission.route)return [];
  const {serviceId,poolId}=admission.route,service=state.services.find(item=>item.id===serviceId);
  if(!service)return [];
  const key=capacityKeyFor(service),scopeId=capacityPoolScopeId(state.tenantId,key,poolId);
  if(!capacityIsolation(state.pools,key,now))return [];
  const shares=poolsOnCapacity(state.services,state.pools,key).map(pool=>{
    const share=poolCapacityShare(pool,key,now);
    return {poolId:pool.id,tier:share?.tier??'burst' as const,guarantee:share?.guarantee,
      used:usage(capacityPoolScopeId(state.tenantId,key,pool.id))??emptyUsage};
  });
  const decision=decidePoolCapacity({shares,total:capacityTotal(state,key),usedTotal:usage(`${state.tenantId}:${key}`),poolId,need});
  return decision.ok?[]:decision.blocks.map(block=>({...block,scopeId}));
}

export function capacityDecision(state:IsolationState|undefined,admission:RoutedAdmission,usage:(scopeId:string)=>CapacityUsage|undefined,now:number):{blockedScopes:string[];denial?:CapacityDenial} {
  const need={requests:1,tokens:admission.estimatedTokens,active:1},blocks:CapacityBlock[]=[];
  for(const scope of admission.scopes){
    const used=usage(scope.id)??emptyUsage;
    for(const metric of METRICS){
      const cap=scope[metric],usageKey=CAPACITY_USAGE_METRIC[metric];
      if(cap===undefined||used[usageKey]+need[usageKey]<=cap)continue;
      blocks.push({scopeId:scope.id,metric,reason:'capacity_exhausted',
        kind:need[usageKey]>cap?'request_exceeds_limit':metric==='concurrency'?'concurrency_full':'window_exhausted'});
    }
  }
  blocks.push(...isolationBlocks(state,admission,usage,now,need));
  const primary=blocks.find(block=>block.kind==='request_exceeds_limit')??blocks.find(block=>block.kind==='concurrency_full')??blocks[0];
  if(!primary)return {blockedScopes:[]};
  const nextWindow=nextCapacityWindow(now);
  const retryAt=primary.kind==='window_exhausted'
    && isolationBlocks(state,admission,()=>emptyUsage,Date.parse(nextWindow),need).every(block=>block.kind!=='request_exceeds_limit')
    ?nextWindow:undefined;
  return {blockedScopes:[...new Set(blocks.map(block=>block.scopeId))],
    denial:{...primary,...(retryAt?{retryAt,retryAfterSeconds:Math.ceil((Date.parse(retryAt)-now)/1000)}:{})}};
}

/** Any transient route makes the overall request retryable; a fixed window gives the clearest retry time. */
export function preferredCapacityDenial(current:CapacityDenial|undefined,next:CapacityDenial):CapacityDenial {
  const priority=(denial:CapacityDenial)=>denial.retryAt?0:denial.kind==='concurrency_full'?1:denial.kind==='window_exhausted'?2:3;
  return !current||priority(next)<priority(current)?next:current;
}

export function capacityDenialMessage(denial:CapacityDenial):string {
  if(denial.kind==='request_exceeds_limit')return '单次请求超过可用容量上限，等待重试无效，请减少请求用量或调整配置';
  if(denial.kind==='concurrency_full')return '并发容量暂满，请等待在途请求结束后重试';
  const message=denial.reason==='guarantee_exhausted'?'本池保证份额和可争用额度已用完':'当前分钟可用容量已用完';
  return denial.retryAt?`${message}，请在下一分钟窗口重试`:`${message}，下一窗口的配置仍无法满足该请求`;
}

/**
 * Validate and normalise the operator's per-capacity policy for one pool.
 *
 * A policy starts in the next minute window: the window it is saved in keeps the previous policy, so
 * usage already spent there can never be hidden from the guarantee it is now counted against.
 */
export function preparePoolCapacities(state:IsolationState,poolId:string|null,raw:unknown,entries:{serviceId:string}[],now=Date.now()):PoolCapacityShare[] {
  const pool=state.pools.find(item=>item.id===poolId),existing=pool?.capacities??[];
  if(raw===undefined)return existing;
  if(!Array.isArray(raw))throw new BadRequestException('invalid pool capacities');
  const keys=new Set(entries.flatMap(entry=>{const service=state.services.find(item=>item.id===entry.serviceId);return service?[capacityKeyFor(service)]:[];}));
  const effectiveFrom=nextCapacityWindow(now),seen=new Set<string>();
  const requested:PoolCapacityShare[]=raw.map(value=>{
    if(!value||typeof value!=='object'||Array.isArray(value))throw new BadRequestException('invalid pool capacity share');
    const share=value as Record<string,unknown>,key=String(share.key??''),tier=String(share.tier??'shared') as PoolCapacityTier;
    if(!keys.has(key))throw new BadRequestException('pool capacity key is not offered by any source in this pool');
    if(!TIERS.includes(tier))throw new BadRequestException('invalid pool capacity tier');
    if(seen.has(key))throw new BadRequestException('duplicate pool capacity key');
    seen.add(key);
    const guarantee=readGuarantee(share.guarantee);
    if(tier==='reserved'&&!METRICS.some(metric=>(guarantee?.[metric]??0)>0))throw new BadRequestException('a reserved share requires a guarantee above zero');
    if(tier!=='reserved'&&guarantee!==undefined)throw new BadRequestException('only a reserved share carries a guarantee');
    return {key,tier,...(guarantee?{guarantee}:{})};
  });
  for(const share of existing)if(!seen.has(share.key))requested.push({key:share.key,tier:'shared'});
  const same=(left:PoolCapacityShare|undefined,right:PoolCapacityShare)=>(left?.tier??'shared')===right.tier
    && METRICS.every(metric=>left?.guarantee?.[metric]===right.guarantee?.[metric]);
  return requested.flatMap(share=>{
    const saved=existing.find(item=>item.key===share.key),active=pool&&poolCapacityShare(pool,share.key,now);
    if(same(active,share)&&share.tier==='shared')return [];
    if(saved&&same(saved,share))return [saved];
    if(same(active,share))return [share];
    return [{...share,effectiveFrom,...(active?{previous:{tier:active.tier,guarantee:active.guarantee}}:{})}];
  });
}

function readGuarantee(value:unknown):PoolGuarantee|undefined {
  if(value===undefined||value===null)return undefined;
  if(typeof value!=='object'||Array.isArray(value))throw new BadRequestException('invalid pool guarantee');
  const raw=value as Record<string,unknown>,guarantee:PoolGuarantee={};
  for(const metric of METRICS){
    const metricValue=raw[metric];
    if(metricValue===undefined||metricValue===null)continue;
    if(!Number.isSafeInteger(metricValue)||(metricValue as number)<=0)throw new BadRequestException('guarantee must be a positive integer');
    guarantee[metric]=metricValue as number;
  }
  return Object.keys(guarantee).length?guarantee:undefined;
}

/** Re-checked inside the transaction: guarantees may not exceed the pool cap, nor the total the key actually has. */
export function assertCapacityConfiguration(state:IsolationState,now=Date.now()):void {
  const times=new Set([now]);
  for(const pool of state.pools)for(const share of pool.capacities??[]){
    if(share.effectiveFrom&&Date.parse(share.effectiveFrom)>now)times.add(Date.parse(share.effectiveFrom));
  }
  for(const time of times){
    const totals=new Map<string,PoolGuarantee>();
    for(const pool of state.pools){
      const sum:PoolGuarantee={},poolLimit=effectiveUsageLimits(pool.limits,state.settings.limits);
      for(const saved of pool.capacities??[]){
        const share=poolCapacityShare(pool,saved.key,time);
        if(share?.tier!=='reserved')continue;
        if(!poolsOnCapacity(state.services,[pool],share.key).length)
          throw new ConflictException(`模型池“${pool.name}”须先取消 ${share.key} 的保证并等待生效，再移除该来源`);
        const source=sourceLimits(state,share.key);
        if(source?.mode!=='custom')throw new ConflictException(`成本源 ${share.key} 尚未设置显式总量，无法配置保证份额`);
        const total=totals.get(share.key)??{};
        for(const metric of METRICS){
          const guarantee=share.guarantee?.[metric];
          if(guarantee===undefined)continue;
          const cap=source[metric];
          if(cap===undefined)throw new ConflictException(`成本源 ${share.key} 未设置 ${metric} 总量`);
          total[metric]=(total[metric]??0)+guarantee;
          if(total[metric]>cap)throw new ConflictException(`成本源 ${share.key} 的保证合计 ${total[metric]} 超过 ${metric} 总量 ${cap}`);
          sum[metric]=(sum[metric]??0)+guarantee;
          const poolCap=poolLimit.mode==='custom'?poolLimit[metric]:undefined;
          if(poolCap!==undefined&&sum[metric]>poolCap)
            throw new ConflictException(`模型池“${pool.name}”的 ${metric} 保证合计 ${sum[metric]} 超过模型池本级上限 ${poolCap}`);
        }
        totals.set(share.key,total);
      }
    }
  }
}
