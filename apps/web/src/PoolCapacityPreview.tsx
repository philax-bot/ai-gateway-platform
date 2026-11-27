import type {PoolCapacityImpact} from '@ai-gateway/contracts';
import {ChangeSummary,date} from './components';

const metricLabels={rpm:'RPM',tpm:'TPM',concurrency:'并发'};

export function PoolCapacityPreview({impact}:{impact:unknown}){
  if(!Array.isArray(impact)||!impact.length)return null;
  return <section aria-label="容量保证变更">
    <h3>容量保证变更</h3>
    {(impact as PoolCapacityImpact[]).map(row=><section className="editor-block" key={row.key}>
      <h4>{row.name}</h4>
      <ChangeSummary label={`${row.name} 的保证份额`} beforeLabel="当前" afterLabel="生效后" items={[{label:'本池策略',before:row.before,after:row.after}]}/>
      {row.metrics.length>0&&<dl className="detail-list">{row.metrics.map(metric=><div key={metric.metric}>
        <dt>{metricLabels[metric.metric]}</dt>
        <dd>总量 {metric.total} · 保证合计 {metric.reserved} · 可争用 {metric.contendable}</dd>
      </div>)}</dl>}
      <p>{row.effectiveFrom?`生效时间 ${date(row.effectiveFrom)}`:'保存后沿用显示的策略'}</p>
      <p className="secondary">{row.note}</p>
    </section>)}
  </section>;
}
