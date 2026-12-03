import {useEffect,useState} from 'react';
import {ALERT_METRICS,approvalKindLabels,hasPermission} from '@ai-gateway/contracts';
import type {MonitorSnapshot,Notification,PlatformSnapshot} from '@ai-gateway/contracts';
import {api} from './client';
import {date,money,Status,Table} from './components';
import {collectionStages} from './Monitoring';

type Navigate=(page:string,id?:string)=>void;
const sourceNames:Record<string,string>={approval:'申请与审批',entitlement:'个人权益与额度',project:'项目',alert:'运行告警'};
const missing=<p className="secondary">当前无法查看关联事项。原通知仍可查阅。</p>;

function AlertContext({id,onNavigate}:{id:string;onNavigate:Navigate}){
  const [report,setReport]=useState<MonitorSnapshot|null>(null),[error,setError]=useState(false),[retry,setRetry]=useState(0);
  useEffect(()=>{
    let current=true;
    setError(false);
    void api<MonitorSnapshot>('/api/v1/platform/monitoring').then(value=>{if(current)setReport(value);}).catch(()=>{if(current)setError(true);});
    return()=>{current=false;};
  },[id,retry]);
  const alert=report?.events.find(item=>item.id===id),collection=report?.collectionEvents.find(item=>item.id===id),event=alert??collection;
  return <>
    {error?<p role="alert">暂时无法读取告警。 <button className="link-button" onClick={()=>setRetry(value=>value+1)}>重试</button></p>:!report?<p role="status">正在读取关联告警…</p>:!event?missing:<dl className="detail-list">
      <div><dt>当前状态</dt><dd>{event.status==='active'?'待恢复':'已恢复'}</dd></div>
      <div><dt>首次触发</dt><dd>{date(event.openedAt)}</dd></div>
      <div><dt>最近更新</dt><dd>{date(event.updatedAt)}</dd></div>
      {alert&&<><div><dt>规则</dt><dd>{alert.ruleSnapshot.name}</dd></div><div><dt>实际值 / 阈值</dt><dd>{ALERT_METRICS[alert.ruleSnapshot.metric].label} · {alert.reading.value??'未知'} / {alert.ruleSnapshot.threshold}{ALERT_METRICS[alert.ruleSnapshot.metric].unit}</dd></div></>}
      {collection&&<div><dt>采集故障环节</dt><dd>{collectionStages(collection.failedStages)}</dd></div>}
    </dl>}
    <button className="link-button notification-detail-action" onClick={()=>onNavigate('monitoring')}>打开运行监控</button>
  </>;
}

export function NotificationDetails({notice,data,onNavigate}:{notice:Notification;data:PlatformSnapshot;onNavigate:Navigate}){
  const approval=notice.objectType==='approval'?data.approvals.find(item=>item.id===notice.objectId):undefined;
  const project=notice.objectType==='project'?data.projects.find(item=>item.id===notice.objectId):undefined;
  const entitlement=notice.objectType==='entitlement'?data.entitlements.find(item=>item.id===notice.objectId&&item.memberId===data.actor.id):undefined;
  const batches=entitlement?data.quotaBatches.filter(batch=>batch.entitlementId===entitlement.id):[];
  const closed=approval?.closeReason||approval?.failure||approval?.decisionReason;
  return <div className="detail-groups notification-details">
    <section className="detail-group"><h3>通知内容</h3>
      <p className="notification-detail-body">{notice.body||'这条通知没有补充正文。'}</p>
      <dl className="detail-list">
        <div><dt>发送时间</dt><dd>{date(notice.createdAt)}</dd></div>
        <div><dt>来源</dt><dd>{sourceNames[notice.objectType]??'站内通知'}</dd></div>
        <div><dt>阅读状态</dt><dd>{notice.readAt?`已读 · ${date(notice.readAt)}`:'未读'}</dd></div>
      </dl>
    </section>
    {sourceNames[notice.objectType]&&<section className="detail-group"><h3>关联事项</h3>
      {approval?<>
        <dl className="detail-list">
          <div><dt>申请事项</dt><dd>{approvalKindLabels[approval.kind]}</dd></div>
          <div><dt>当前状态</dt><dd><Status value={approval.status}/></dd></div>
          <div><dt>申请用途</dt><dd>{approval.scenario||'未填写'}</dd></div>
          {closed&&closed!==notice.body&&<div><dt>处理说明</dt><dd>{closed}</dd></div>}
        </dl>
        <button className="link-button notification-detail-action" onClick={()=>onNavigate('approvals',approval.id)}>查看审批详情</button>
      </>:project?<>
        <dl className="detail-list"><div><dt>项目</dt><dd>{project.name}</dd></div><div><dt>当前状态</dt><dd><Status value={project.status}/></dd></div>{project.closedAt&&<div><dt>结束时间</dt><dd>{date(project.closedAt)}</dd></div>}{project.closeReason&&<div><dt>结束原因</dt><dd>{project.closeReason}</dd></div>}</dl>
        <button className="link-button notification-detail-action" onClick={()=>onNavigate('projects',project.id)}>查看项目详情</button>
      </>:entitlement?<>
        <dl className="detail-list"><div><dt>开通方案</dt><dd>{entitlement.planSnapshot.name}</dd></div><div><dt>权益有效期</dt><dd>{date(entitlement.expiresAt)}</dd></div></dl>
        <Table headers={['发放额度','当前余额','批次到期']} rows={batches.map(batch=>[money(batch.totalAmount),money(batch.availableAmount),date(batch.expiresAt)])} empty="当前没有关联额度批次。"/>
        <button className="link-button notification-detail-action" onClick={()=>onNavigate('quota',entitlement.id)}>查看我的额度</button>
      </>:notice.objectType==='alert'&&hasPermission(data.actor,'monitoring.read')?<AlertContext key={notice.objectId} id={notice.objectId} onNavigate={onNavigate}/>:missing}
    </section>}
  </div>;
}
