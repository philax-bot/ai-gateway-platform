import {useEffect,useId,useRef,useState} from 'react';
import type {PlatformCommand} from '@ai-gateway/contracts';
import {ApiError,previewCommand,type Preview} from './client';
import {ChangeSummary,Field,Modal,Status,type Editor,type FieldSpec,type FormValues} from './components';
import {priceCurrencyLabel,servicePriceCurrency} from './model-reference-price';

const steps=['服务连接','选择模型','配置与计价','核对保存'] as const;
const priceGroups=['计费基准价','上游成本价'] as const;
const selectedIds=(values:FormValues)=>Array.isArray(values.definitionIds)?values.definitionIds:[];
const groupFields=(fields:FieldSpec[])=>[...new Set(fields.flatMap(field=>field.group?[field.group]:[]))];
type DraftReview={command:PlatformCommand;preview:Preview};
type PriceReview={definitionId:string;name:string;upstreamModel?:string;afterBase:string;afterCost:string;effective:string;multiplier:number};
type EndpointReview={before:string;after:string;sendsCredential:string};
type SharedCapacityMove={before:string;after:string;appliesTo:string;existingHold:string};

function fieldProblem(field:FieldSpec,values:FormValues){
  const value=values[field.key],empty=Array.isArray(value)?value.length===0:!String(value??'').trim();
  if(empty&&(field.required||field.requiredWhen?.(values)))return `请填写或选择${field.labelWhen?.(values)??field.label}。`;
  if(!empty&&field.suffixWhen){
    const price=Number(value);
    if(!Number.isFinite(price)||price<0||price>1e9||Math.abs(price*1e6-Math.round(price*1e6))>0.001)return `${field.labelWhen?.(values)??field.label}必须是非负数，最多六位小数。`;
  }
  return '';
}

export function ServiceSetupFlow({editor,onClose,onCreate,returnTo,inPage}:{
  editor:Editor;onClose:(result?:unknown)=>void;onCreate:(field:FieldSpec,values:FormValues)=>void;returnTo?:string;inPage:boolean;
}){
  const pricingOnly=editor.commandType==='pricing.update';
  const firstStep=pricingOnly?2:0;
  const [values,setValues]=useState(editor.initial),[step,setStep]=useState(Math.min(2,Math.max(firstStep,Number(editor.initial.$serviceStep)||0)));
  const [modelId,setModelId]=useState(String(editor.initial.$serviceModel??'')),[review,setReview]=useState<DraftReview|null>(null);
  const [busy,setBusy]=useState(false),[problem,setProblem]=useState(''),[denied,setDenied]=useState(false);
  const heading=useRef<HTMLHeadingElement>(null),modelHeading=useRef<HTMLHeadingElement>(null),formId=useId();
  const fields=editor.fields.filter(spec=>!spec.show||spec.show(values));
  const ids=selectedIds(values);
  const modelFields=ids.map(id=>({id,fields:fields.filter(spec=>spec.section?.id===id)})).filter(item=>item.fields.length);
  const current=modelFields.find(item=>item.id===modelId)??modelFields[0];
  const currentSection=current?.fields[0].section;
  const choice=fields.find(spec=>spec.key==='definitionIds');
  const connection=fields.filter(spec=>!spec.section&&spec.key!=='definitionIds');
  const connectionBlocks=[...new Set(connection.flatMap(spec=>spec.block?[spec.block]:[]))];
  const count=modelFields.filter(item=>!item.fields.some(spec=>fieldProblem(spec,values))).length;
  const settlementRows=review?.preview.impact.servicePricing as PriceReview[]|undefined;
  const endpoint=review?.preview.impact.endpointChange as EndpointReview|undefined;
  const sharedCapacityMove=review?.preview.impact.sharedCapacityMove as SharedCapacityMove|undefined;
  const labelFor=(key:string)=>{
    const spec=fields.find(item=>item.key===key);
    return (spec?.optionsWhen?.(values)??spec?.options)?.find(option=>option.value===values[key])?.label??String(values[key]??'');
  };
  const apply=(patch:FormValues)=>setValues(previous=>({...previous,...patch}));
  const field=(spec:FieldSpec)=><div key={spec.key} data-editor-field={spec.key} className={['multiple','textarea','person'].includes(spec.type??'')?'wide-field':undefined}>
    <Field spec={{...spec,label:spec.labelWhen?.(values)??spec.label,suffix:spec.suffixWhen?.(values),options:spec.optionsWhen?.(values)??spec.options,required:spec.required||spec.requiredWhen?.(values)}}
      value={values[spec.key]??(spec.type==='multiple'?[]:'')} onChange={value=>setValues(previous=>({...previous,...spec.onChange?.(value,previous),[spec.key]:value}))}/>
    {spec.create&&<button type="button" className="link-button field-create" onClick={()=>onCreate(spec,{...values,$serviceStep:String(step),$serviceModel:current?.id??''})}>{spec.create.label}</button>}
  </div>;
  useEffect(()=>{heading.current?.focus();},[step]);

  function move(target:number){
    setStep(target);setReview(null);setProblem('');setDenied(false);
  }
  function selectModel(id:string){
    setModelId(id);setProblem('');
    requestAnimationFrame(()=>modelHeading.current?.focus());
  }
  function jumpToField(id:string,key:string){
    setModelId(id);
    requestAnimationFrame(()=>{
      const form=document.getElementById(formId);
      const control=[...form?.querySelectorAll<HTMLElement>('[data-editor-field]')??[]].find(el=>el.dataset.editorField===key);
      const fold=control?.closest('details');if(fold)fold.open=true;
      control?.querySelector<HTMLElement>('input,select,button,textarea')?.focus();
    });
  }
  async function prepare(){
    const invalid=modelFields.flatMap(item=>item.fields.map(spec=>({item,spec,error:fieldProblem(spec,values)}))).find(entry=>entry.error);
    if(invalid){
      setProblem(`${invalid.spec.section?.title}：${invalid.error}`);
      jumpToField(invalid.item.id,invalid.spec.key);
      return;
    }
    setBusy(true);setProblem('');setDenied(false);
    try{
      const command=editor.review!(values),preview=await previewCommand(command);
      setReview({command:{...command,previewToken:preview.previewToken},preview});setStep(3);
    }catch(error){
      setProblem(error instanceof Error?error.message:'暂时无法生成保存预览，请重试。');
      setDenied(error instanceof ApiError&&error.status===403);
    }finally{setBusy(false);}
  }
  async function save(){
    if(!review)return;
    setBusy(true);setProblem('');
    try{if(await editor.submit(values,review.command))onClose(editor.getResult?.());}
    catch(error){
      const stale=error instanceof ApiError&&error.status===409&&/stale|workspace changed|preview required/i.test(error.message);
      if(stale){move(2);setProblem('工作区配置已更新。请重新核对最新价格后保存。');}
      else setProblem(error instanceof Error?error.message:'保存失败，可以重试。');
      setDenied(error instanceof ApiError&&error.status===403);
    }finally{setBusy(false);}
  }
  function next(){
    if(busy||denied)return;
    if(step===0){
      try{editor.validateConnection?.(values);move(1);}
      catch(error){setProblem(error instanceof Error?error.message:'请检查服务连接。');}
    }else if(step===1){
      if(!modelFields.length){setProblem('请选择至少一个关联模型。');return;}
      move(2);
    }else if(step===2)void prepare();
    else void save();
  }
  const nextText=busy?(step===3?'正在保存…':'正在生成预览…'):step===0?'选择模型':step===1?(ids.length?`配置 ${ids.length} 个模型`:'配置模型'):step===2?'核对保存':editor.submitLabel??'保存';
  const footer=<><button type="button" className="ghost" disabled={busy} onClick={()=>onClose()}>{returnTo?'返回原表单':'取消'}</button>
    {step>firstStep&&<button type="button" className="ghost" disabled={busy} onClick={()=>move(step-1)}>上一步</button>}
    <button type="submit" className="primary" form={formId} disabled={busy||denied||step===1&&!ids.length}>{nextText}</button></>;
  const body=<form id={formId} onSubmit={event=>{event.preventDefault();next();}} onInvalidCapture={event=>{
    const control=event.target;
    if(control instanceof HTMLElement){const fold=control.closest('details');if(fold)fold.open=true;}
  }}>
    {returnTo&&<p className="notice">完成后返回「{returnTo}」，已填内容会保留。</p>}
    <ol className="journey-steps" aria-label="模型服务配置进度">
      {steps.map((label,index)=>index>=firstStep&&<li key={label} aria-current={step===index?'step':undefined}>
        {index<step?<button type="button" className="link-button" disabled={busy} onClick={()=>move(index)}>{index+1}. {label}</button>:<span>{index+1}. {label}</span>}
      </li>)}
    </ol>
    <h3 ref={heading} tabIndex={-1}>{steps[step]}</h3>
    {problem&&<p className="notice danger" role="alert">{problem}</p>}
    <fieldset className="editor-fields" disabled={busy}>
      {step===0&&<>{connectionBlocks.map(block=><section className="editor-block" key={block} aria-label={block}>
        <h4>{block}</h4><div className="form-grid">{connection.filter(spec=>spec.block===block&&!spec.group).map(field)}</div>
      </section>)}
        <details className="disclosure"><summary>高级连接与使用保护</summary>{groupFields(connection).map(group=><section key={group}><h4>{group}</h4><div className="form-grid">{connection.filter(spec=>spec.group===group).map(field)}</div></section>)}</details></>}
      {step===1&&choice&&<><div className="form-grid">{field(choice)}</div>
        {modelFields.length>0&&<ul aria-label="已选模型">{modelFields.map(item=><li key={item.id}>{item.fields[0].section?.title}</li>)}</ul>}
      </>}
      {step===2&&current&&currentSection&&<div className={modelFields.length>1?'split-pane split-pane-editor':undefined}>
        {modelFields.length>1&&<aside className="split-pane-list" aria-label="已选模型">
          <p className="secondary" role="status">必填完成 {count} / {modelFields.length}</p>
          {modelFields.map(item=>{
            const missing=item.fields.find(spec=>fieldProblem(spec,values));
            return <button type="button" className="split-row" key={item.id} aria-pressed={item.id===current.id} onClick={()=>selectModel(item.id)}>
              <span className="split-row-main"><b>{item.fields[0].section?.title}</b>
                <small>{missing?`待处理 · ${missing.group??missing.label}`:'必填已完成'}</small></span>
            </button>;
          })}
        </aside>}
        <section className="editor-model-detail" key={current.id}>
          <h4 ref={modelHeading} tabIndex={-1}>{currentSection.title}</h4>
          <div className="form-grid">{current.fields.filter(spec=>!spec.group).map(field)}</div>
          {currentSection.context?.(values,apply)}
          <div className="editor-price-columns">{priceGroups.map((group,index)=>{
            const items=current.fields.filter(spec=>spec.group===group);if(!items.length)return null;
            const currency=servicePriceCurrency(values,current.id,index===0?'baseline':'cost');
            return <section className="editor-price-column" key={group} aria-label={group}>
              <h4>{group} <Status value={currency==='USD'?'unverified':'active'} label={priceCurrencyLabel(currency)}/></h4>
              {items.map(field)}
              {currentSection.groupContext?.(group,values,apply)}
            </section>;
          })}</div>
          {groupFields(current.fields).filter(group=>!priceGroups.some(title=>title===group)).map(group=>
            <details className="disclosure" key={group}><summary>{group}</summary><div className="form-grid">{current.fields.filter(spec=>spec.group===group).map(field)}</div></details>)}
        </section>
      </div>}
      {step===2&&!current&&<p className="notice warning">请选择模型后再进行配置。</p>}
      {step===3&&review&&<>
        {!pricingOnly&&<section className="editor-block"><div className="section-head"><h4>服务连接</h4><button type="button" className="link-button" onClick={()=>move(0)}>修改连接</button></div>
          <dl className="detail-list"><div><dt>服务名称</dt><dd>{String(values.name)}</dd></div><div><dt>供应商</dt><dd>{labelFor('providerId')}</dd></div><div><dt>服务地址</dt><dd>{String(values.baseUrl)}</dd></div><div><dt>身份验证</dt><dd>{labelFor('credentialMode')}{values.credentialMode==='managed'&&` · ${labelFor('credentialId')}`}</dd></div></dl>
        </section>}
        {endpoint&&<div className="notice warning"><strong>上游服务地址变更</strong><p>{endpoint.before} → {endpoint.after}</p><p>{endpoint.sendsCredential}</p></div>}
        {sharedCapacityMove&&<section className="editor-block">
          <h4>共享容量变更</h4>
          <ChangeSummary label="共享容量变更" beforeLabel="当前" afterLabel="保存后" items={[{label:'共享容量组',before:sharedCapacityMove.before,after:sharedCapacityMove.after}]}/>
          <p className="secondary">{sharedCapacityMove.appliesTo}。{sharedCapacityMove.existingHold}</p>
        </section>}
        {settlementRows?.map(row=><section className="editor-block" key={row.definitionId}>
          <div className="section-head"><h4>{row.name}</h4><button type="button" className="link-button" onClick={()=>{setModelId(row.definitionId);move(2);}}>修改配置</button></div>
          <dl className="detail-list"><div><dt>上游标识</dt><dd>{row.upstreamModel}</dd></div>
            <div><dt>计费基准价</dt><dd>{row.afterBase}</dd></div><div><dt>上游成本价</dt><dd>{row.afterCost}</dd></div>
            {row.multiplier!==1&&<div><dt>实际计费价（倍率 ×{row.multiplier}）</dt><dd>{row.effective}</dd></div>}</dl>
        </section>)}
        <p className="secondary">Token 价格依次为输入、输出和缓存输入。新请求使用保存后的价格，已准入调用按原快照结算。</p>
        {!pricingOnly&&<p className="secondary">保存后，未通过验证的配置会进入连接验证。验证通过后才能完成接入并加入模型池。</p>}
      </>}
    </fieldset>
  </form>;
  return inPage?<section className="panel editor-workflow" aria-label={editor.title}>{body}<div className="actions editor-workflow-actions">{footer}</div></section>:
    <Modal title={editor.title} onClose={()=>{if(!busy)onClose();}} footer={footer}>{body}</Modal>;
}
