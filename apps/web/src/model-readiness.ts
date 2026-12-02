import {hasPermission,modelProviders} from '@ai-gateway/contracts';
import type { ModelPool, Plan, PlatformSnapshot } from '@ai-gateway/contracts';
import type {RelatedResource} from './components';

/** 一个模型与来源卡在哪一步：文案直接给运营看，code 决定去哪儿修。 */
export type ReadinessFix='pool'|'service'|'catalog'|'provider'|'pricing';
export interface EntryBlock {reason:string;fix:ReadinessFix}

export function entryBlock(d:PlatformSnapshot,entry:ModelPool['entries'][number]):EntryBlock|null{
  const definition=d.definitions.find(m=>m.id===entry.definitionId),service=d.services.find(s=>s.id===entry.serviceId),mapping=service?.mappings.find(m=>m.definitionId===entry.definitionId);
  if(!definition)return {reason:'模型已不存在',fix:'pool'};
  if(!definition.active)return {reason:'模型已停用',fix:'catalog'};
  if(!service)return {reason:'来源服务已不存在',fix:'pool'};
  if(!service.active)return {reason:'来源服务已停用',fix:'service'};
  const provider=modelProviders(d.providers).find(p=>p.id===(service.providerId??'openai-compatible'));
  if(!provider)return {reason:'来源供应商已不存在',fix:'service'};
  if(!provider.active)return {reason:'供应商已停用',fix:'provider'};
  if(!provider.kinds.includes(definition.kind??'chat'))return {reason:'供应商未配置该模型类型',fix:'provider'};
  if(service.verification!=='passed')return {reason:'来源连接尚未验证通过',fix:'service'};
  if(!mapping)return {reason:'来源没有提供该模型',fix:'service'};
  if(!mapping.meter&&(['image','asr','tts','video'].includes(definition.kind??'chat')||[mapping.inputPrice,mapping.outputPrice,mapping.cachedInputPrice].some(p=>p===null)))return {reason:'模型价格尚未确认完整',fix:'pricing'};
  if(!entry.open)return {reason:'尚未开放使用',fix:'pool'};
  return null;
}

export function entryReadiness(d:PlatformSnapshot,entry:ModelPool['entries'][number]):string|null{
  return entryBlock(d,entry)?.reason??null;
}

export function availablePlanModels(d:PlatformSnapshot,plan:Plan):string[]{
  return [...new Set((d.pools.find(p=>p.id===plan.range.poolId)?.entries??[])
    .filter(e=>!entryBlock(d,e)&&(plan.range.mode==='follow'||plan.range.definitionIds.includes(e.definitionId)))
    .map(e=>d.definitions.find(m=>m.id===e.definitionId)!.name))];
}

export interface ReadinessNode {
  modelId:string;model:string;serviceId:string;service:string;reason:string;fix:ReadinessFix;
}
export interface ReadinessTarget {kind:ReadinessFix|'plan';label:string;poolId?:string;serviceId?:string;definitionId?:string}
export interface PlanReadiness {
  blocked:boolean;
  /** 一句话说清卡在哪个池、哪几个模型；可直接放进表格状态列。 */
  summary:string|null;
  /** 逐条来源明细，每条点名服务与模型，运营不必回模型池自己找。 */
  nodes:ReadinessNode[];
  /** 最直接的修复入口：按卡点数量最多的那一类给出。 */
  fix:ReadinessTarget|null;
  pool?:ModelPool;
}

export function planRepairResource(d:PlatformSnapshot,fix:ReadinessTarget|null):RelatedResource|undefined{
  if(!fix||fix.kind==='plan'||!hasPermission(d.actor,fix.kind==='pricing'?'pricing.write':'models.write'))return;
  const label=fix.label;
  if(fix.kind==='pool'&&fix.poolId)return {kind:'pool',label,targetId:fix.poolId,
    openSource:fix.serviceId&&fix.definitionId?{serviceId:fix.serviceId,definitionId:fix.definitionId}:undefined};
  const service=d.services.find(item=>item.id===fix.serviceId);
  if((fix.kind==='service'||fix.kind==='pricing')&&service)return {kind:fix.kind,label,targetId:service.id};
  if(fix.kind==='provider'&&service)return {kind:'provider',label,targetId:service.providerId??'openai-compatible'};
  if(fix.kind==='catalog'&&fix.definitionId)return {kind:'definition',label,targetId:fix.definitionId};
}

const modelName=(d:PlatformSnapshot,id:string)=>d.definitions.find(m=>m.id===id)?.name??id;
const serviceName=(d:PlatformSnapshot,id:string)=>d.services.find(s=>s.id===id)?.name??id;
const unique=(items:string[])=>[...new Set(items)];

function fixTarget(kind:ReadinessFix|'plan',target:{poolId:string;nodes:ReadinessNode[]}):ReadinessTarget{
  const first=target.nodes[0];
  if(kind==='plan')return {kind:'plan',label:'调整方案范围'};
  if(kind==='pool')return first?.reason==='尚未开放使用'
    ?{kind:'pool',label:'开放模型',poolId:target.poolId,serviceId:first.serviceId,definitionId:first.modelId}
    :{kind:'pool',label:'调整模型池来源',poolId:target.poolId};
  if(kind==='service')return {kind:'service',label:'修复来源服务',serviceId:first?.serviceId};
  if(kind==='provider')return {kind:'provider',label:'修复来源供应商',serviceId:first?.serviceId};
  if(kind==='pricing')return {kind:'pricing',label:'补齐模型价格',serviceId:first?.serviceId};
  return {kind:'catalog',label:'修复模型登记',definitionId:first?.modelId};
}

export function planReadinessDetail(d:PlatformSnapshot,plan:Pick<Plan,'active'|'range'>):PlanReadiness{
  const pool=d.pools.find(p=>p.id===plan.range.poolId);
  const poolLabel=pool?`模型池「${pool.name}」`:'引用的模型池';
  if(!plan.active)return {blocked:true,summary:'方案已停用，无法为人员开通。',nodes:[],fix:{kind:'plan',label:'调整方案状态'},pool};
  if(!pool)return {blocked:true,summary:'方案引用的模型池已不存在，需要改选模型池。',nodes:[],fix:{kind:'plan',label:'重新选择模型池'}};
  if(!pool.entries.length)return {blocked:true,summary:`${poolLabel}还没有纳入任何模型服务，方案无法开通。`,nodes:[],fix:{kind:'pool',label:'纳入模型服务',poolId:pool.id},pool};
  const inRange=pool.entries.filter(e=>plan.range.mode==='follow'||plan.range.definitionIds.includes(e.definitionId));
  if(!inRange.length)return {blocked:true,summary:plan.range.definitionIds.length?`方案指定的模型已不在${poolLabel}中，需要调整范围。`:`方案还没有指定${poolLabel}中的模型。`,nodes:[],fix:{kind:'plan',label:'调整方案范围'},pool};
  const nodes:ReadinessNode[]=inRange.flatMap(entry=>{
    const block=entryBlock(d,entry);
    return block?[{modelId:entry.definitionId,model:modelName(d,entry.definitionId),serviceId:entry.serviceId,service:serviceName(d,entry.serviceId),reason:block.reason,fix:block.fix}]:[];
  });
  if(!nodes.length)return {blocked:false,summary:null,nodes:[],fix:null,pool};
  const openCount=inRange.length-nodes.length;
  const reasons=unique(nodes.map(node=>node.reason));
  const summary=openCount
    ?`${poolLabel}有 ${nodes.length} 个来源不可用（${reasons.join('、')}），其余 ${openCount} 个仍可开通。`
    :nodes.length===1
      ?`${poolLabel}中，模型「${nodes[0].model}」的来源「${nodes[0].service}」：${nodes[0].reason}。`
      :`${poolLabel}的 ${nodes.length} 个来源均不可用于开通（${reasons.join('、')}）。`;
  if(openCount)return {blocked:false,summary,nodes,fix:null,pool};
  /* 选择卡点最多的那一类作为主入口，避免把运营送进修不好的页面。 */
  const ranking:ReadinessFix[]=['pool','service','pricing','provider','catalog'];
  const dominant=ranking.reduce((best,kind)=>nodes.filter(node=>node.fix===kind).length>nodes.filter(node=>node.fix===best).length?kind:best,ranking[0]);
  return {blocked:true,summary,nodes,fix:fixTarget(dominant,{poolId:pool.id,nodes:[...nodes].sort((a,b)=>Number(b.fix===dominant)-Number(a.fix===dominant))}),pool};
}

export function planReadiness(d:PlatformSnapshot,plan:Plan):string|null{
  const detail=planReadinessDetail(d,plan);
  return detail.blocked?detail.summary:null;
}

/** 模型池层面：这个池现在能不能支撑开通方案 / 项目 / 应用。 */
export function poolOpenSummary(d:PlatformSnapshot,pool:ModelPool){
  const open=pool.entries.filter(entry=>entry.open),ready=pool.entries.filter(entry=>!entryBlock(d,entry));
  return {open:open.length,ready:ready.length,closed:pool.entries.length-open.length,blocked:open.filter(entry=>entryBlock(d,entry))};
}

/** 方案编辑器：把「选中的池与范围到底能不能开通」变成一条可执行的具体结论。 */
export function rangeProblem(d:PlatformSnapshot,poolId:string,mode:string,definitionIds:string[]):string|null{
  const pool=d.pools.find(p=>p.id===poolId);
  if(!pool)return '请选择模型池。';
  if(!pool.entries.length)return `模型池「${pool.name}」还没有纳入任何模型服务。先在模型池纳入并开放模型。`;
  const inRange=mode==='specific'?pool.entries.filter(entry=>definitionIds.includes(entry.definitionId)):pool.entries;
  if(mode==='specific'&&(!definitionIds.length||definitionIds.some(id=>!inRange.some(entry=>entry.definitionId===id))))return `请从模型池「${pool.name}」选择指定模型。`;
  if(inRange.some(entry=>!entryBlock(d,entry)))return null;
  const detail=inRange.map(entry=>`${modelName(d,entry.definitionId)} / ${serviceName(d,entry.serviceId)}（${entryBlock(d,entry)!.reason}）`).join('、');
  return `模型池「${pool.name}」没有可开通的模型：${detail}。请处理对应配置，或改选模型池和范围。`;
}
