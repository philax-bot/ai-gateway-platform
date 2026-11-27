import type {PoolRouting} from '@ai-gateway/contracts';

export const routingGuide:Record<PoolRouting['strategy'],{summary:string;rule:string;scenario:string;example:string}>={
  stable:{
    summary:'按请求编号稳定选择来源',
    rule:'用请求编号和来源生成排序。同一个请求编号在候选相同时有相同顺序。默认不考虑权重。',
    scenario:'来源能力接近，想先使用简单、可重复的分流方式。',
    example:'同编号请求在 A、B 均可用时仍按原顺序选择。其他请求编号可以排出不同顺序。',
  },
  weighted:{
    summary:'按相对权重分配流量',
    rule:'权重越大，长期越容易排在前面。容量、冷却和额度仍会影响实际比例。',
    scenario:'按采购容量分流，或给新接入的来源逐步引流。',
    example:'A 权重 3，B 权重 1。两者条件相同时，A 长期更容易被选中。',
  },
  least_busy:{
    summary:'优先选在途请求较少的来源',
    rule:'取服务、模型入口和共享容量中的最大在途数，再除以权重。数值小者优先。',
    scenario:'请求处理时长差异较大，希望新请求先去较空闲的来源。',
    example:'A 有 8 个在途请求，B 有 12 个。权重相同且两者都可用时，先尝试 A。',
  },
  usage:{
    summary:'优先选剩余容量比例更大的来源',
    rule:'比较来源的 RPM、TPM 和并发占用比例，取最紧的一项排序。未配置上限的指标不参与比较。',
    scenario:'来源规格差异较大，原始请求数不足以判断负载。',
    example:'A 并发 8/10，B 并发 12/30。其余容量指标占用更低时，优先 B。',
  },
  latency:{
    summary:'优先选近期响应更快的来源',
    rule:'比较近十分钟成功调用的平均延迟，优先使用首 Token 时间。少于 3 个样本时使用候选的中位延迟，全部缺样本时按同分规则分流。',
    scenario:'交互延迟优先，且有足够的近期调用样本。',
    example:'A 和 B 的平均首 Token 时间分别为 280 ms 和 620 ms，样本充足时优先 A。',
  },
  priority:{
    summary:'主用优先，可用时再考虑备用',
    rule:'优先级数字越小越靠前，同级再按权重选择。在转发前跳过冷却、容量不足或无法准入的来源。',
    scenario:'有明确主用与备用线路，需要控制日常流量去向。',
    example:'A 优先级 0，B 优先级 10。A 达到容量上限时，本次请求可改选 B。已经转发的请求仍按原线路处理。',
  },
};
