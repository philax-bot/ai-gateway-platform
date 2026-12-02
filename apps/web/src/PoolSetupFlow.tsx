import {useEffect,useId,useRef,useState} from 'react';
import {ROUTING_STRATEGIES,type ModelPool,type PlatformCommand,type PlatformSnapshot,type PoolRouting} from '@ai-gateway/contracts';
import {ApiError,previewCommand} from './client';
import {Field,Modal,Status,Table,type Editor,type FieldSpec,type FormValues} from './components';
import {entryReadiness} from './model-readiness';
import {routingGuide} from './routing-strategy-guide';
import {PoolCapacityPreview} from './PoolCapacityPreview';
import {poolModelSelectionProblem,selectedPoolMappings} from './pool-source-selection';

const steps=['模型池与来源','选择路由策略','核对并创建'] as const;
const choices=Object.entries(ROUTING_STRATEGIES).map(([value,label])=>({
  value,label:value==='stable'?`${label} · 推荐`:label,detail:routingGuide[value as PoolRouting['strategy']].summary,
}));
const settingBounds:Record<string,[number,number]>={weight:[1,1000],priority:[0,100],failureThreshold:[0,20],cooldownSeconds:[1,3600]};
const entryKey=(field:string,entry:ModelPool['entries'][number])=>`${field}:${entry.serviceId}:${entry.definitionId}`;

export function PoolSetupFlow({editor,data,onCreate,onClose,returnTo,inPage}:{
  editor:Editor;data:PlatformSnapshot;onCreate:(field:FieldSpec,values:FormValues)=>void;onClose:(result?:unknown)=>void;returnTo?:string;inPage:boolean;
}){
  const [values,setValues]=useState(editor.initial),[step,setStep]=useState(Number(editor.initial.$poolStep)===1?1:0);
  const [review,setReview]=useState<{command:PlatformCommand;capacities:unknown}|null>(null),[busy,setBusy]=useState(false),[problem,setProblem]=useState(''),[denied,setDenied]=useState(false);
  const formId=useId(),heading=useRef<HTMLHeadingElement>(null);
  const strategy=String(values.strategy??'') as PoolRouting['strategy'],guide=Object.hasOwn(routingGuide,strategy)?routingGuide[strategy]:undefined;
  const selected=Array.isArray(values.serviceIds)?values.serviceIds:[];
  const fields=editor.fields.filter(field=>!field.show||field.show(values));
  const byKey=new Map(fields.map(spec=>[spec.key,spec]));
  const modelName=(id:string)=>data.definitions.find(model=>model.id===id)?.name??id;
  const options=byKey.get('serviceIds')?.options??[];
  const services=data.services.filter(service=>selected.includes(service.id));
  const sources=services.flatMap(service=>selectedPoolMappings(service,values).map(mapping=>{
    const entry={serviceId:service.id,definitionId:mapping.definitionId,open:true};
    return {entry,service,readiness:entryReadiness(data,entry),open:values[entryKey('open',entry)]==='yes'};
  }));
  const models=[...new Set(sources.map(row=>row.entry.definitionId))].map(id=>({
    id,name:data.definitions.find(model=>model.id===id)?.name??id,sources:sources.filter(row=>row.entry.definitionId===id),
  }));
  const openModels=models.filter(model=>model.sources.some(row=>row.open)).length;
  const rankedBy=strategy==='priority'?'priority':strategy==='weighted'||strategy==='least_busy'?'weight':undefined;
  const isolation=Number(values.failureThreshold)>0;
  const modelFields=fields.filter(spec=>spec.block==='纳入模型');
  const openFields=fields.filter(spec=>spec.block==='模型开放状态');
  const closedModels=models.filter(model=>!model.sources.some(row=>row.open));
  const protection=fields.filter(spec=>spec.key.startsWith('pool:'));
  const capacities=fields.filter(spec=>spec.key.startsWith('share:'));

  useEffect(()=>{heading.current?.focus();},[step]);

  function setField(spec:FieldSpec,value:string|string[]){
    setValues(previous=>({...previous,...spec.onChange?.(value,previous),[spec.key]:value}));
    setProblem('');setReview(null);
  }
  function field(spec:FieldSpec|undefined){
    if(!spec)return null;
    const bounds=settingBounds[spec.key.split(':')[0]];
    return <div key={spec.key} data-editor-field={spec.key} className={spec.type==='multiple'?'wide-field':undefined}>
      <Field spec={{...spec,...(bounds?{step:'1',min:bounds[0],max:bounds[1]}:{})}} value={values[spec.key]??(spec.type==='multiple'?[]:'')} onChange={value=>setField(spec,value)}/>
      {spec.create&&<button type="button" className="link-button field-create" onClick={()=>onCreate(spec,{...values,$poolStep:String(step)})}>{spec.create.label}</button>}
    </div>;
  }
  function move(index:number){setStep(index);setReview(null);setProblem('');}
  function validateSources(){
    if(!String(values.name??'').trim())throw new Error('请填写模型池名称。');
    if(!selected.length)throw new Error('请至少选择一个模型服务。');
    if(selected.some(id=>!options.some(option=>option.value===id)||!services.some(service=>service.id===id))){
      throw new Error('有来源已被移除，请返回第一步重新选择。');
    }
    const missing=services.find(service=>!selectedPoolMappings(service,values).length);
    if(missing)throw new Error(poolModelSelectionProblem(missing));
    /* 开放决定就放在选来源这一步：没开放模型时不允许进入下一步，不留到方案里去报错。 */
    const cannotOpen=sources.filter(row=>row.open&&row.readiness);
    if(cannotOpen.length){
      throw new Error(`这些来源还没达到开放条件，请改为暂不开放或先修复：${cannotOpen.map(row=>`${modelName(row.entry.definitionId)}（${row.readiness}）`).join('、')}。`);
    }
    if(!sources.some(row=>row.open)){
      throw new Error(sources.length
        ?`至少要开放一个模型，否则这个模型池无法被任何开通方案、项目或应用选用。请在“开放使用范围”中把 ${sources.map(row=>modelName(row.entry.definitionId)).join('、')} 中至少一个改为“开放使用”。`
        :'请先选择要纳入的模型。');
    }
  }
  async function prepare(){
    setBusy(true);setProblem('');
    try{
      validateSources();
      if(!guide)throw new Error('请选择一种路由策略。');
      if(sources.some(row=>row.open&&row.readiness))throw new Error('有来源未达到开放条件。请改为暂不开放，或先修复对应来源。');
      const command=editor.review!(values),result=await previewCommand(command);
      setReview({command:{...command,previewToken:result.previewToken},capacities:result.impact.poolCapacities});setStep(2);
    }catch(error){
      setProblem(error instanceof Error?error.message:'无法生成创建预览，请重试。');
      setDenied(error instanceof ApiError&&error.status===403);
    }finally{setBusy(false);}
  }
  async function save(){
    if(!review)return;
    setBusy(true);setProblem('');
    try{if(await editor.submit(values,review.command))onClose(editor.getResult?.());}
    catch(error){
      if(error instanceof ApiError&&error.status===409&&/stale|workspace changed|preview required/i.test(error.message)){
        setReview(null);setProblem('工作区配置已更新，请重新核对后创建。');
      }else setProblem(error instanceof Error?error.message:'创建失败，请重试。');
      setDenied(error instanceof ApiError&&error.status===403);
    }finally{setBusy(false);}
  }
  function submit(){
    if(busy||denied)return;
    if(step===0){
      try{validateSources();move(1);}catch(error){setProblem((error as Error).message);}
    }else if(step===1||!review)void prepare();
    else void save();
  }
  const nextLabel=busy?(step===2&&review?'正在创建…':'正在核对…'):step===0?'下一步：选择路由策略':step===1?'下一步：核对并创建':review?'创建模型池':'更新核对';
  const footer=<>
    <button type="button" className="ghost" disabled={busy} onClick={()=>onClose()}>{returnTo?'返回原表单':'取消'}</button>
    {step>0&&<button type="button" className="ghost" disabled={busy} onClick={()=>move(step-1)}>上一步</button>}
    <button type="submit" className="primary" form={formId} disabled={busy||denied||step===0&&!options.length||step===1&&!guide}>{nextLabel}</button>
  </>;
  const body=<form id={formId} onSubmit={event=>{event.preventDefault();submit();}} onInvalidCapture={event=>{
    if(event.target instanceof HTMLElement){const fold=event.target.closest('details');if(fold)fold.open=true;}
  }}>
    {returnTo&&<p className="notice">完成后返回「{returnTo}」，已填写的内容会保留。</p>}
    <ol className="journey-steps" aria-label="模型池创建进度">
      {steps.map((label,index)=><li key={label} aria-current={step===index?'step':undefined}>
        {index<step?<button type="button" className="link-button" disabled={busy} onClick={()=>move(index)}>{index+1}. {label}</button>:<span>{index+1}. {label}</span>}
      </li>)}
    </ol>
    <h3 ref={heading} tabIndex={-1}>{steps[step]}</h3>
    {problem&&<p className="notice danger" role="alert">{problem}</p>}
    <fieldset className="editor-fields" disabled={busy||denied}>
      {step===0&&<>
        <div className="form-grid">{field(byKey.get('name'))}{field(byKey.get('serviceIds'))}{modelFields.map(field)}</div>
        {openFields.length>0&&<section className="editor-block" aria-label="开放使用范围">
          <h4>开放使用范围 · 创建后立即生效</h4>
          <p className="secondary">{openModels} / {models.length} 个模型将开放使用。至少开放一个就绪模型，方案才能选择这个模型池。</p>
          <div className="form-grid">{openFields.map(spec=>{
            const row=sources.find(item=>entryKey('open',item.entry)===spec.key);
            return row?.readiness
              ?field({...spec,options:spec.options?.filter(option=>option.value==='no'),help:`${row.readiness}：暂不能开放，请先修复来源。`})
              :field(spec);
          })}</div>
          {sources.length>0&&!openModels&&<p className="notice warning" role="status">{sources.some(row=>!row.readiness)?'请选择一个就绪来源，将其设为“开放使用”后继续。':'所选来源均未就绪。请根据字段提示修复来源，或改选可开放的模型。'}</p>}
        </section>}
        {models.length>0&&<section className="editor-block">
          <h4>{models.length} 个模型 · {new Set(sources.map(row=>row.entry.serviceId)).size} 个来源服务</h4>
          <Table headers={['模型','已纳入来源','具备开放条件']} rows={models.map(model=>[
            model.name,model.sources.length,model.sources.filter(row=>!row.readiness).length,
          ])}/>
        </section>}
        <details className="disclosure"><summary>使用保护（按需调整）</summary><div className="form-grid">{protection.map(field)}</div></details>
         {capacities.length>0&&<details className="disclosure"><summary>容量保证（按成本源）</summary><div className="form-grid">{capacities.map(field)}</div></details>}
      </>}
      {step===1&&<>
        <div className="split-pane">
          <div className="split-pane-list">
            <Field spec={{key:'strategy',label:'路由策略',type:'choice',required:true,options:choices}} value={strategy} onChange={value=>setField({key:'strategy',label:'路由策略'},value)}/>
          </div>
          <section className="editor-model-detail" aria-label="策略说明">
            {guide?<div aria-live="polite">
              <h4>{ROUTING_STRATEGIES[strategy]}</h4>
              <dl className="detail-list"><div><dt>怎么选</dt><dd>{guide.rule}</dd></div><div><dt>适用场景</dt><dd>{guide.scenario}</dd></div><div><dt>示例</dt><dd>{guide.example}</dd></div></dl>
            </div>:<p className="notice">选择一种策略，查看规则和适用场景。</p>}
            {!models.some(model=>model.sources.filter(row=>!row.readiness).length>1)&&<p className="secondary">当前没有同一模型的多个就绪来源。策略差异会在该模型有多个可用来源后体现。</p>}
            {rankedBy&&sources.length>0&&<section>
              <h4>{rankedBy==='priority'?'配置来源优先级':'配置来源权重'}</h4>
              {models.map(model=><section className="editor-block" key={model.id} aria-label={model.name}>
                <strong>{model.name}</strong>
                <div className="form-grid">{model.sources.map(row=>field(byKey.get(entryKey(rankedBy,row.entry))))}</div>
              </section>)}
            </section>}
            {strategy==='priority'&&models.some(model=>{
              const priorities=model.sources.filter(row=>!row.readiness).map(row=>String(values[entryKey('priority',row.entry)]));
              return priorities.length>1&&new Set(priorities).size===1;
            })&&<p className="notice warning">同一模型的来源优先级相同。设置不同数字才能区分主用与备用。</p>}
          </section>
        </div>
        <details className="disclosure"><summary>故障隔离（可选）</summary>
          <div className="form-grid">{field(byKey.get('failureThreshold'))}{isolation&&field(byKey.get('cooldownSeconds'))}</div>
        </details>
      </>}
      {step===2&&<>
        <dl className="detail-lead">
          <div><dt>模型池名称</dt><dd>{String(values.name)}</dd></div>
          <div><dt>路由策略</dt><dd>{ROUTING_STRATEGIES[strategy]}</dd></div>
          <div><dt>创建后开放模型</dt><dd>{openModels} / {models.length}</dd></div>
          <div><dt>故障隔离</dt><dd>{isolation?`${values.failureThreshold} 次 / ${values.cooldownSeconds} 秒`:'关闭'}</dd></div>
        </dl>
        <Table headers={['模型','来源服务',rankedBy==='priority'?'优先级':rankedBy==='weight'?'权重':'连接状态','创建后开放状态']} rows={models.flatMap(model=>model.sources.map(row=>[
          model.name,row.service.name,rankedBy?String(values[entryKey(rankedBy,row.entry)]):row.readiness??'就绪',
          row.open?<Status value="active" label="开放使用"/>:<Status value="pending" label="暂不开放"/>,
        ]))}/>
        <PoolCapacityPreview impact={review?.capacities}/>
        {closedModels.length>0&&<p className="notice">{closedModels.map(model=>`「${model.name}」`).join('、')}保持暂不开放，创建后不会出现在任何方案或项目里。<button type="button" className="link-button" onClick={()=>move(0)}>返回第一步调整开放范围</button></p>}
        {!review&&<p className="secondary" role="status">配置已调整，请更新核对结果。</p>}
      </>}
    </fieldset>
  </form>;
  return inPage?<section className="panel editor-workflow" aria-label={editor.title}>{body}<div className="actions editor-workflow-actions">{footer}</div></section>:
    <Modal title={editor.title} onClose={()=>{if(!busy)onClose();}} footer={footer}>{body}</Modal>;
}
