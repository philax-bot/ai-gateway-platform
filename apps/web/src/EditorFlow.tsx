import {useEffect,useRef,useState} from 'react';
import {hasPermission,type ModelService,type PlatformSnapshot} from '@ai-gateway/contracts';
import {api,ApiError} from './client';
import {EditorDialog,Modal,type Editor,type FieldSpec,type FormValues} from './components';
import {makeEditors,type RunCommand} from './editors';
import {ServiceSetupFlow} from './ServiceSetupFlow';
import {PoolSetupFlow} from './PoolSetupFlow';

interface Frame {id:number;editor:Editor;draft:FormValues;parentField?:FieldSpec;openedRevision:number}
export function EditorFlow({editor,data,run,refresh,onClose,onServiceVerification,inPage=false}:{editor:Editor;data:PlatformSnapshot;run:RunCommand;refresh:()=>Promise<boolean>;onClose:()=>void;onServiceVerification:(name:string,passed:boolean)=>void;inPage?:boolean}){
  const sequence=useRef(1),[frames,setFrames]=useState<Frame[]>([{id:1,editor,draft:editor.initial,openedRevision:data.revision}]);
  const [returning,setReturning]=useState<{result?:unknown}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [pendingService,setPendingService]=useState<ModelService|null>(null),[verified,setVerified]=useState(false);
  const verificationHeading=useRef<HTMLHeadingElement>(null);
  const current=frames[frames.length-1],parent=frames[frames.length-2];
  function create(field:FieldSpec,draft:FormValues){
    if(!field.create)return;
    const permission=field.create.kind==='pricing'?'pricing.write':field.create.kind==='upstreamCredential'?'credentials.write':['definition','service','pool','provider'].includes(field.create.kind)?'models.write':'administration.manage';
    if(!hasPermission(data.actor,permission))return;
    const open=(child:Editor)=>setFrames(previous=>[...previous.slice(0,-1),{...previous[previous.length-1],draft},{id:++sequence.current,editor:child,draft:child.initial,parentField:field,openedRevision:data.revision}]);
    const next=makeEditors(data,run,open);
    if(field.create.targetId)return next.repairResource(field.create);
    if(field.create.kind==='service')next.service(undefined,field.create.definitionId);
    else if(field.create.kind==='upstreamCredential')next.upstreamCredential(undefined,String(draft.providerId));
    else if(field.create.kind==='definition')next.definition(undefined,undefined,String(draft.providerId??''));
    else if(field.create.kind!=='pricing'&&field.create.kind!=='provider')next[field.create.kind]();
  }
  function finish(result?:unknown){
    setError('');
    if(result&&current.editor.commandType==='save.service'&&(result as ModelService).verification!=='passed'){
      setPendingService(result as ModelService);setVerified(false);return;
    }
    if(frames.length===1){onClose();return;}
    setReturning({result});
  }
  useEffect(()=>{if(pendingService)verificationHeading.current?.focus();},[pendingService]);
  useEffect(()=>{
    if(!returning)return;
    // A successful creation must be reflected in the refreshed workspace before rebuilding the parent.
    if(returning.result&&data.revision<=current.openedRevision)return;
    if(!parent){onClose();return;}
    try{
      const rebuilt=parent.editor.rebuild?.(data)??parent.editor,draft={...rebuilt.initial,...parent.draft},field=current.parentField;
      const result=returning.result as {id?:unknown}|undefined;
      const updatedField=rebuilt.fields.find(spec=>spec.key===field?.key);
      const options=updatedField?.optionsWhen?.(draft)??(field?.create?.kind==='service'?updatedField?.options:undefined);
      if(field&&!field.create?.targetId&&result&&typeof result.id==='string'&&(!options||options.some(option=>option.value===result.id))){
        draft[field.key]=field.type==='multiple'||field.person?.multiple?[...new Set([...(Array.isArray(draft[field.key])?draft[field.key] as string[]:[]),result.id])]:result.id;
      }
      setFrames(previous=>[...previous.slice(0,-2),{...parent,editor:rebuilt,draft}]);setReturning(null);setError('');
    }catch(e){setError(e instanceof Error?e.message:'返回原表单失败');}
  },[returning,data]);
  async function verify(){
    if(!pendingService||busy)return;
    setBusy(true);setError('');
    try{
      if(!verified){
        const result=await api<ModelService&{verificationApplied:boolean}>(`/api/v1/platform/services/${encodeURIComponent(pendingService.id)}/verify`,{expectedConfigVersion:pendingService.configVersion});
        if(!result.verificationApplied||result.configVersion!==pendingService.configVersion){
          await refresh();
          throw new Error('本次验证结果未能应用到当前配置。请核对最新配置后重新验证。');
        }
        if(result.verification!=='passed'){
          await refresh();
          throw new Error(result.verificationMessage||'连接未通过验证，请检查服务地址、模型标识和凭据。');
        }
        setVerified(true);
      }
      if(!await refresh())throw new Error('连接已验证通过，工作空间刷新失败。请重新读取。');
      setPendingService(null);
      if(parent)setReturning({result:pendingService});
      else{onServiceVerification(pendingService.name,true);onClose();}
    }catch(e){
      if(e instanceof ApiError&&e.status===409)await refresh();
      setError(e instanceof Error?e.message:'连接验证未通过');
    }finally{setBusy(false);}
  }
  if(pendingService){
    const service=data.services.find(s=>s.id===pendingService.id)??pendingService;
    const title='验证模型服务连接';
    function exit(){
      if(busy)return;
      if(!parent)onServiceVerification(service.name,verified);
      setPendingService(null);finish();
    }
    function editService(){
      makeEditors(data,run,next=>setFrames(previous=>[...previous.slice(0,-1),{...current,id:++sequence.current,editor:next,draft:next.initial}])).service(service);
      setPendingService(null);setError('');
    }
    const footer=<><button className="ghost" disabled={busy} onClick={exit}>{parent?'返回原表单':'退出接入'}</button>
      {!verified&&<button className="ghost" disabled={busy} onClick={editService}>修改服务配置</button>}
      <button className="primary" disabled={busy} onClick={()=>void verify()}>{busy?(verified?'正在读取…':'正在验证…'):verified?'重新读取':error?'重新验证':'验证连接'}</button></>;
    const body=<>
      <h3 ref={verificationHeading} tabIndex={-1}>{inPage&&!parent?title:service.name}</h3>
      <p>{inPage&&!parent?`${service.name}的配置已保存。`:'配置已保存。'}验证通过后才完成接入，并可作为新增模型池来源。</p>
      <p className="secondary">验证会向上游发出诊断请求，可能产生上游费用。{parent?'退出时保留原表单草稿，待验证服务不会回填。':'退出时保留配置，可在模型服务列表继续验证。'}</p>
      {busy&&<p role="status">{verified?'正在读取验证结果…':'正在检查上游连接与模型映射…'}</p>}
      {error&&<p className="notice danger" role="alert">{error}</p>}
    </>;
    return inPage&&!parent?<section className="panel editor-workflow" aria-label={title}>{body}<div className="actions editor-workflow-actions">{footer}</div></section>:<Modal title={title} onClose={exit} footer={footer}>{body}</Modal>;
  }
  if(returning)return <Modal title={error?'暂时无法恢复原表单':'正在返回原表单'} onClose={onClose}><p role="status">{error||'正在更新选项并恢复已填写的内容…'}</p><button className="ghost" disabled={busy} onClick={()=>{setBusy(true);void refresh().finally(()=>setBusy(false));}}>重新读取并返回</button>{error&&<p className="secondary">补充创建的对象已经保存。原对象删除或权限变化时不能继续编辑；关闭任务会放弃尚未保存的父表单草稿。</p>}</Modal>;
  if(current.editor.review&&current.editor.commandType==='save.pool')return <PoolSetupFlow key={current.id} editor={{...current.editor,initial:current.draft}} data={data} returnTo={parent?.editor.title} onCreate={create} onClose={finish} inPage={inPage&&!parent}/>;
  if(current.editor.review)return <ServiceSetupFlow key={current.id} editor={{...current.editor,initial:current.draft}} returnTo={parent?.editor.title} onCreate={create} onClose={finish} inPage={inPage&&!parent}/>;
  return <EditorDialog key={current.id} editor={{...current.editor,initial:current.draft}} returnTo={parent?.editor.title} onCreate={create} onClose={finish}/>;
}
