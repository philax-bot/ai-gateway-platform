import type {AuthorizeResponse} from '@ai-gateway/contracts';

export function authorizationDenial(decision:AuthorizeResponse,now=Date.now()){
  const capacity=decision.reasonCode==='rate_limited'?decision.capacity:undefined;
  const permanent=capacity?.kind==='request_exceeds_limit';
  const status=permanent||decision.reasonCode==='request_limit_exceeded'?400:decision.reasonCode==='rate_limited'?429:decision.reasonCode==='price_unconfigured'?503:403;
  const retryAt=capacity?.kind==='window_exhausted'?Date.parse(capacity.retryAt??''):NaN;
  const retryAfter=retryAt>now?Math.ceil((retryAt-now)/1000):undefined;
  const error={
    type:decision.reasonCode==='safety_policy_violation'?'safety_policy_violation':permanent?'invalid_request_error':'policy_denied',
    code:decision.reasonCode==='safety_policy_violation'?'sensitive_input':permanent?'request_limit_exceeded':decision.reasonCode,
    message:decision.reasonMessage,
    ...(capacity?{details:{capacity:{kind:capacity.kind,metric:capacity.metric,reason:capacity.reason,...(retryAfter?{retryAfterSeconds:retryAfter}:{})}}}
      :decision.requestLimits?{details:{requestLimits:decision.requestLimits}}:{}),
  };
  return {status,error,retryAfter};
}
