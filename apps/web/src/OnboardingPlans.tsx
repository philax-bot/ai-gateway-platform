import {hasPermission} from '@ai-gateway/contracts';
import {money,Panel,RowActions,Status,Table} from './components';
import {availablePlanModels,planReadinessDetail,planRepairResource} from './model-readiness';
import type {PageProps} from './WorkspacePages';

export function OnboardingPlans({data:d,edit}:Pick<PageProps,'data'|'edit'>){
  const canManage=hasPermission(d.actor,'administration.manage');
  const blockedPlans=d.plans.filter(plan=>plan.active&&planReadinessDetail(d,plan).blocked);
  return <Panel title="个人开通方案" actions={<button className="primary" disabled={!canManage} title={!canManage?'需要开通管理权限':undefined} onClick={()=>edit.plan()}>新建方案</button>}>
    <p className="secondary">方案组合模型池、每人额度、发放周期和有效期。保存后可在“为人员开通”中选用。方案使用的模型池必须已经有开放且就绪的模型。</p>
    {blockedPlans.length>0&&<p className="notice warning" role="status">{blockedPlans.length} 个启用中的方案无法开通。</p>}
    <Table headers={['方案 / 版本','模型池与范围','当前可用模型','每人额度 / 周期','有效期','状态与卡点','操作']} actions rows={d.plans.map(plan=>{
      const detail=planReadinessDetail(d,plan),models=availablePlanModels(d,plan),pool=d.pools.find(p=>p.id===plan.range.poolId);
      const editAction={label:'编辑方案',onClick:()=>edit.plan(plan),disabled:!canManage,hint:canManage?undefined:'无权限'};
      const grantAction={label:'开通给人员',onClick:()=>edit.grantPlan(plan.id),disabled:!canManage||detail.blocked,hint:!canManage?'无权限':detail.blocked?detail.summary??'方案暂不可用':undefined};
      const resource=planRepairResource(d,detail.fix);
      const fixAvailable=!!resource||detail.fix?.kind==='plan'&&canManage;
      const fixAction=detail.fix&&fixAvailable
        ?<button type="button" className="link-button" onClick={()=>resource?edit.repairResource(resource):edit.plan(plan)}>{detail.fix.label}</button>
        :detail.fix&&<small className="cell-help">请联系有权限的运营人员处理。</small>;
      return [
        <>{plan.name}<small className="cell-help">v{plan.version}</small></>,
        <>{pool?.name??'模型池已不存在'}<small className="cell-help">{plan.range.mode==='follow'?'跟随模型池':'仅指定模型'}</small></>,
        models.join('、')||'暂无可用模型',
        <>{money(plan.amount)}<small className="cell-help">{plan.cadence==='monthly'?'每月发放':'一次性发放'}</small></>,
        <>{plan.cadence==='monthly'?'当月额度月底到期':`额度 ${plan.quotaDays} 天`}<small className="cell-help">权益最长 {plan.entitlementDays} 天</small></>,
        <>
          <Status value={!plan.active?'disabled':detail.blocked?'pending':'active'} label={!plan.active?'已停用':detail.blocked?'无法开通':'可开通'}/>
          {detail.summary&&<small className="cell-help">{detail.summary}</small>}
          {fixAction}
          {detail.nodes.length>1&&<details className="disclosure"><summary>查看 {detail.nodes.length} 个来源的原因</summary>
            {detail.nodes.map(node=><small className="cell-help" key={`${node.serviceId}:${node.modelId}`}>{node.model} · {node.service} · {node.reason}</small>)}
          </details>}
        </>,
        <RowActions name={plan.name} primary={editAction} groups={[{label:'人员开通',items:[grantAction]}]}/>,
      ];
    })} empty="尚未创建开通方案。点击“新建方案”，选择模型池并设置额度与有效期。"/>
    <p className="secondary">调整方案产生新版本，已开通人员保留原版本；需要变更存量权益时，在“为人员开通”的已开通权益中预览迁移。</p>
  </Panel>;
}
