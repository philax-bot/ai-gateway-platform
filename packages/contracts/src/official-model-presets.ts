import type {ModelKind} from './model-kinds.js';
import type {ModelReferencePrice} from './model-reference-price.js';

export interface OfficialModelPreset {
  providerId:string;
  upstreamModel:string;
  name:string;
  kind:ModelKind;
  contextTokens:number;
  docsUrl:string;
}

export const OFFICIAL_MODEL_PRESETS:readonly OfficialModelPreset[]=[
  {providerId:'deepseek',upstreamModel:'deepseek-flash',name:'DeepSeek Flash',kind:'chat',contextTokens:1_000_000,docsUrl:'https://api-docs.deepseek.com/quick_start/pricing/'},
  {providerId:'deepseek',upstreamModel:'deepseek-v4-pro',name:'DeepSeek V4 Pro',kind:'chat',contextTokens:1_000_000,docsUrl:'https://api-docs.deepseek.com/quick_start/pricing/'},
  {providerId:'zhipu',upstreamModel:'glm-5.1',name:'GLM-5.1',kind:'chat',contextTokens:200_000,docsUrl:'https://docs.bigmodel.cn/cn/guide/models/text/glm-5.1'},
  {providerId:'zhipu',upstreamModel:'glm-5',name:'GLM-5',kind:'chat',contextTokens:200_000,docsUrl:'https://docs.bigmodel.cn/cn/guide/models/text/glm-5'},
  {providerId:'kimi',upstreamModel:'kimi-k3.1-pro',name:'Kimi K3.1 Pro',kind:'chat',contextTokens:1_048_576,docsUrl:'https://platform.kimi.com/docs/models'},
  {providerId:'kimi',upstreamModel:'kimi-k3',name:'Kimi K3',kind:'chat',contextTokens:1_048_576,docsUrl:'https://platform.kimi.com/docs/models'},
  {providerId:'openai',upstreamModel:'gpt-5.4',name:'GPT-5.4',kind:'chat',contextTokens:1_050_000,docsUrl:'https://developers.openai.com/api/docs/models/gpt-5.4'},
  {providerId:'openai',upstreamModel:'gpt-5.4-mini',name:'GPT-5.4 mini',kind:'chat',contextTokens:400_000,docsUrl:'https://developers.openai.com/api/docs/models/gpt-5.4-mini'},
];

export const officialModelPresetId=(preset:OfficialModelPreset)=>`${preset.providerId}:${preset.upstreamModel}`;

function tokenReference(providerId:string,upstreamModel:string,currency:ModelReferencePrice['currency'],sourceUrl:string,prices:[number,number,number],conditions?:string):ModelReferencePrice{
  const [inputPrice,outputPrice,cachedInputPrice]=prices;
  return {providerId,upstreamModel,currency,sourceUrl,checkedOn:'2026-11-26',conditions,unit:'tokens',inputPrice,outputPrice,cachedInputPrice};
}

const deepseekPricing='https://api-docs.deepseek.com/quick_start/pricing/';
const kimiPricing='https://platform.kimi.com/';
export const OFFICIAL_MODEL_REFERENCE_PRICES:readonly ModelReferencePrice[]=[
  tokenReference('deepseek','deepseek-flash','USD',deepseekPricing,[0.3,1.2,0.006],'高峰价。低峰价为高峰价的一半，时段及节假日按官方说明。'),
  tokenReference('deepseek','deepseek-v4-pro','USD',deepseekPricing,[1.32,3.96,0.044],'高峰价。低峰价为高峰价的一半，时段及节假日按官方说明。'),
  tokenReference('kimi','kimi-k3.1-pro','CNY',kimiPricing,[13,68,1.3],'标准推理。缓存写入 ¥13 / 百万 Token，按厂商缓存规则另计。'),
  tokenReference('kimi','kimi-k3','CNY',kimiPricing,[20,100,2],'标准推理。缓存写入 ¥20 / 百万 Token，按厂商缓存规则另计。'),
  tokenReference('openai','gpt-5.4','USD','https://developers.openai.com/api/docs/models/gpt-5.4',[2.5,15,0.25],'标准文本价。超过 272K 输入的请求、Batch 和区域处理另有口径。'),
  tokenReference('openai','gpt-5.4-mini','USD','https://developers.openai.com/api/docs/models/gpt-5.4-mini',[0.75,4.5,0.075],'标准文本价。Batch 和区域处理另有口径。'),
];
