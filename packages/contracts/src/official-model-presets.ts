import type {ModelKind} from './model-kinds.js';
import type {ModelReferencePrice} from './model-reference-price.js';

export interface OfficialModelPreset {
  providerId:string;
  upstreamModel:string;
  name:string;
  kind:ModelKind;
  contextTokens?:number;
  docsUrl:string;
}

type PresetEntry = readonly [upstreamModel:string,name:string,contextTokens:number|undefined,kind?:ModelKind,docsUrl?:string];

function providerPresets(providerId:string,docsUrl:string,entries:readonly PresetEntry[]):OfficialModelPreset[]{
  return entries.map(([upstreamModel,name,contextTokens,kind='chat',source=docsUrl])=>({providerId,upstreamModel,name,kind,contextTokens,docsUrl:source}));
}

const dashscopeChat='https://help.aliyun.com/zh/model-studio/text-generation-model/';
const dashscopeEmbedding='https://help.aliyun.com/en/model-studio/embedding-interfaces-compatible-with-openai';
const tencentModels='https://cloud.tencent.com/document/product/1823/130051';
const tencentPricing='https://cloud.tencent.com/product/tokenhub';
const mimoModels='https://mimo.mi.com/docs/en-US/quick-start/model';
const mimoFlash='https://mimo.mi.com/models/en-US/mimo-v2.6-flash';
const glmFlash='https://docs.bigmodel.cn/cn/guide/models/vlm/glm-5.3-flash';
const arkModels='https://docs.volcengine.com/docs/ark/model-list?lang=zh&redirect=1';

export const OFFICIAL_MODEL_PRESETS:readonly OfficialModelPreset[]=[
  {providerId:'deepseek',upstreamModel:'deepseek-flash',name:'DeepSeek Flash',kind:'chat',contextTokens:1_000_000,docsUrl:'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/'},
  {providerId:'deepseek',upstreamModel:'deepseek-v4-pro',name:'DeepSeek V4 Pro',kind:'chat',contextTokens:1_000_000,docsUrl:'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/'},
  {providerId:'zhipu',upstreamModel:'glm-5.1',name:'GLM-5.1',kind:'chat',contextTokens:200_000,docsUrl:'https://docs.bigmodel.cn/cn/guide/models/text/glm-5.1'},
  {providerId:'zhipu',upstreamModel:'glm-5',name:'GLM-5',kind:'chat',contextTokens:200_000,docsUrl:'https://docs.bigmodel.cn/cn/guide/models/text/glm-5'},
  {providerId:'kimi',upstreamModel:'kimi-k3.1-pro',name:'Kimi K3.1 Pro',kind:'chat',contextTokens:1_048_576,docsUrl:'https://platform.kimi.com/docs/models'},
  {providerId:'kimi',upstreamModel:'kimi-k3',name:'Kimi K3',kind:'chat',contextTokens:1_048_576,docsUrl:'https://platform.kimi.com/docs/models'},
  {providerId:'kimi',upstreamModel:'kimi-k3.1-pro-highspeed',name:'Kimi K3.1 Pro 高速版',kind:'chat',contextTokens:1_048_576,docsUrl:'https://platform.kimi.com/docs/models'},
  ...providerPresets('zhipu',glmFlash,[
    ['glm-5.4','GLM-5.4',1_000_000,'chat','https://docs.bigmodel.cn/cn/guide/models/glm-5.4'],
    ['glm-5.3','GLM-5.3',1_000_000,'chat','https://docs.bigmodel.cn/cn/guide/models/text/glm-5.3'],
    ['glm-5.3-flash','GLM-5.3-Flash',1_000_000],
    ['glm-5.3-flashx','GLM-5.3-FlashX',1_000_000],
    ['glm-5.3-flashx-legal','GLM-5.3-FlashX Legal',1_000_000],
    ['glm-5.2','GLM-5.2',1_000_000,'chat','https://docs.bigmodel.cn/cn/guide/models/text/glm-5.2'],
    ['embedding-3','智谱 Embedding-3',3_072,'embeddings','https://docs.bigmodel.cn/cn/guide/models/embedding/embedding-3'],
  ]),
  ...providerPresets('aliyun',dashscopeChat,[
    ['qwen4-max','Qwen4 Max',1_000_000],
    ['qwen3.8-max','Qwen3.8 Max',1_000_000],
    ['qwen3.8-flash','Qwen3.8 Flash',1_000_000],
    ['qwen3.8-2.4t-a95b','Qwen3.8 2.4T A95B',1_000_000,'chat','https://help.aliyun.com/en/model-studio/qwen3-8-2-4t-a95b'],
    ['qwen3.8-27b','Qwen3.8 27B',1_000_000,'chat','https://help.aliyun.com/zh/model-studio/qwen3-8-27b'],
    ['qwen3.7-max','Qwen3.7 Max',1_000_000],
    ['qwen3.7-plus','Qwen3.7 Plus',1_000_000],
    ['qwen3.7-flash','Qwen3.7 Flash',1_000_000],
    ['qwen3.6-plus','Qwen3.6 Plus',1_000_000],
    ['qwen3.6-flash','Qwen3.6 Flash',1_000_000],
    ['qwen3.6-35b-a3b','Qwen3.6 35B A3B',256_000],
    ['qwen3.5-27b','Qwen3.5 27B',256_000],
    ['deepseek-v4.1-flash-1017','百炼 DeepSeek V4.1 Flash',1_000_000],
    ['glm-5.3','百炼 GLM-5.3',1_000_000],
    ['qwen3.7-text-embedding','Qwen3.7 文本向量',128_000,'embeddings',dashscopeEmbedding],
    ['qwen3.7-text-embedding-flash','Qwen3.7 文本向量 Flash',128_000,'embeddings','https://help.aliyun.com/zh/model-studio/text-embedding-synchronous-api/'],
    ['text-embedding-v4','百炼 Text Embedding V4',8_192,'embeddings',dashscopeEmbedding],
    ['text-embedding-v3','百炼 Text Embedding V3',8_192,'embeddings',dashscopeEmbedding],
  ]),
  ...providerPresets('volcengine',arkModels,[
    ['doubao-seed-evolving','豆包 Seed Evolving',1_024_000],
    ['doubao-seed-2-1-pro-260915','豆包 Seed 2.1 Pro',1_024_000],
    ['doubao-seed-2-1-lite-260915','豆包 Seed 2.1 Lite',1_024_000],
    ['doubao-seed-2-1-turbo-260628','豆包 Seed 2.1 Turbo',256_000],
    ['doubao-seed-2-0-lite-260428','豆包 Seed 2.0 Lite LTS',256_000],
    ['doubao-seed-2-0-mini-260428','豆包 Seed 2.0 Mini LTS',256_000],
    ['doubao-seedream-5-5-261028','豆包 Seedream 5.5',undefined,'image'],
    ['doubao-seedream-5-0-pro-260628','豆包 Seedream 5.0 Pro',undefined,'image'],
    ['doubao-seedance-2-5-260628','豆包 Seedance 2.5',undefined,'video'],
    ['doubao-seedance-2-5-flash-261115','豆包 Seedance 2.5 Flash',undefined,'video'],
    ['doubao-seedance-2-0-260128','豆包 Seedance 2.0',undefined,'video'],
    ['doubao-seedance-2-0-fast-260128','豆包 Seedance 2.0 Fast',undefined,'video'],
    ['doubao-seedance-2-0-mini-260615','豆包 Seedance 2.0 Mini',undefined,'video'],
  ]),
  ...providerPresets('tencent',tencentModels,[
    ['hy4','腾讯混元 Hy4',1_024_000],
    ['hy4-flash','腾讯混元 Hy4 Flash',1_024_000],
    ['hy3','腾讯混元 Hy3',256_000],
    ['hy-mt3-pro','混元翻译 Hy-MT3 Pro',8_000],
    ['hy-mt3-plus','混元翻译 Hy-MT3 Plus',8_000],
    ['hy-mt3-lite','混元翻译 Hy-MT3 Lite',8_000],
  ]),
  ...providerPresets('baidu','https://intl.cloud.baidu.com/en/doc/qianfan/s/7m95lyy43-intl-en',[
    ['ernie-5.5-flash-preview','文心 ERNIE 5.5 Flash Preview',1_000_000],
    ['ernie-5.1','文心 ERNIE 5.1',undefined,'chat','https://cloud.baidu.com/doc/qianfan-api/s/5mwsodmx3'],
    ['ernie-light-dt-1.0','文心 ERNIE Light DT 1.0',1_000_000],
    ['deepseek-v4.1-flash-1017','千帆 DeepSeek V4.1 Flash',1_000_000],
    ['deepseek-v4-pro-0813','千帆 DeepSeek V4 Pro 0813',1_000_000],
    ['deepseek-v4-pro','千帆 DeepSeek V4 Pro',1_000_000],
  ]),
  ...providerPresets('minimax','https://platform.minimax.cn/docs/guides/models-intro',[
    ['MiniMax-M3.1-Flash','MiniMax M3.1 Flash',1_000_000],
    ['MiniMax-M3','MiniMax M3',1_000_000],
  ]),
  ...providerPresets('xiaomi',mimoModels,[
    ['mimo-v2.6-pro','MiMo V2.6 Pro',1_000_000],
    ['mimo-v2.6-flash','MiMo V2.6 Flash',1_000_000],
    ['mimo-v2.6-pro-ultraspeed','MiMo V2.6 Pro UltraSpeed',1_000_000],
  ]),
  ...providerPresets('iflytek','https://www.xfyun.cn/doc/spark/Spark-X2.5%E6%A8%A1%E5%9E%8B%E4%BB%8B%E7%BB%8D.html',[
    ['spark-x2.5','讯飞星火 X2.5',256_000],
    ['spark-x2.5-4b','讯飞星火 X2.5 4B',1_000_000],
    ['spark-x2.5-1.7b','讯飞星火 X2.5 1.7B',1_000_000],
  ]),
  ...providerPresets('stepfun','https://platform.stepfun.com/',[
    ['step-5-preview','Step 5 Preview',1_000_000],
    ['step-3.7-flash','Step 3.7 Flash',256_000,'chat','https://huggingface.co/stepfun-ai/Step-3.7-Flash'],
    ['step-3.5-flash','Step 3.5 Flash',256_000,'chat','https://huggingface.co/stepfun-ai/Step-3.5-Flash'],
  ]),
  ...providerPresets('siliconflow','https://docs.siliconflow.cn/docs/usercases/use-siliconcloud-in-lazycraft',[
    ['BAAI/bge-m3','BGE-M3',8_192,'embeddings'],
    ['Qwen/Qwen3-Embedding-8B','Qwen3 Embedding 8B',32_768,'embeddings'],
    ['BAAI/bge-reranker-v2-m3','BGE Reranker V2 M3',8_192,'rerank'],
    ['Qwen/Qwen3-Reranker-8B','Qwen3 Reranker 8B',32_768,'rerank'],
    ['Qwen/Qwen-Image','Qwen Image',undefined,'image'],
    ['Kwai-Kolors/Kolors','可图 Kolors',undefined,'image'],
  ]),
  {providerId:'openai',upstreamModel:'gpt-5.4',name:'GPT-5.4',kind:'chat',contextTokens:1_050_000,docsUrl:'https://developers.openai.com/api/docs/models/gpt-5.4'},
  {providerId:'openai',upstreamModel:'gpt-5.4-mini',name:'GPT-5.4 mini',kind:'chat',contextTokens:400_000,docsUrl:'https://developers.openai.com/api/docs/models/gpt-5.4-mini'},
];

export const officialModelPresetId=(preset:OfficialModelPreset)=>`${preset.providerId}:${preset.upstreamModel}`;

function tokenReference(providerId:string,upstreamModel:string,currency:ModelReferencePrice['currency'],sourceUrl:string,prices:[number,number,number],conditions?:string,checkedOn='2026-11-26'):ModelReferencePrice{
  const [inputPrice,outputPrice,cachedInputPrice]=prices;
  return {providerId,upstreamModel,currency,sourceUrl,checkedOn,conditions,unit:'tokens',inputPrice,outputPrice,cachedInputPrice};
}

const deepseekPricing='https://api-docs.deepseek.com/zh-cn/quick_start/pricing/';
const kimiPricing='https://platform.kimi.com/';
export const OFFICIAL_MODEL_REFERENCE_PRICES:readonly ModelReferencePrice[]=[
  tokenReference('deepseek','deepseek-flash','CNY',deepseekPricing,[2,8,0.04],'高峰价。空闲时段为高峰价的一半。','2026-12-03'),
  tokenReference('deepseek','deepseek-v4-pro','CNY',deepseekPricing,[9,27,0.3],'高峰价。空闲时段为高峰价的一半。','2026-12-03'),
  tokenReference('kimi','kimi-k3.1-pro','CNY',kimiPricing,[13,68,1.3],'标准推理。缓存写入 ¥13 / 百万 Token，按厂商缓存规则另计。'),
  tokenReference('kimi','kimi-k3','CNY',kimiPricing,[20,100,2],'标准推理。缓存写入 ¥20 / 百万 Token，按厂商缓存规则另计。'),
  tokenReference('openai','gpt-5.4','USD','https://developers.openai.com/api/docs/models/gpt-5.4',[2.5,15,0.25],'标准文本价。超过 272K 输入的请求、Batch 和区域处理另有口径。'),
  tokenReference('openai','gpt-5.4-mini','USD','https://developers.openai.com/api/docs/models/gpt-5.4-mini',[0.75,4.5,0.075],'标准文本价。Batch 和区域处理另有口径。'),
  tokenReference('tencent','hy4','CNY',tencentPricing,[6,18,0.3],'广州地区在线推理按需价格。','2026-12-03'),
  tokenReference('tencent','hy4-flash','CNY',tencentPricing,[0.5,2,0.02],'广州地区在线推理按需价格。','2026-12-03'),
  tokenReference('tencent','hy3','CNY',tencentPricing,[1,4,0.25],'广州地区在线推理按需价格。','2026-12-03'),
  tokenReference('xiaomi','mimo-v2.6-flash','CNY',mimoFlash,[1,2,0.02],'按量 API 文本价。','2026-12-03'),
];
