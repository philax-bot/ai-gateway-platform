import {OFFICIAL_MODEL_REFERENCE_PRICES,REFERENCE_PRICE_UNITS,type ModelProvider,type ModelReferencePrice} from '@ai-gateway/contracts';
import {useState} from 'react';
import type {FieldSpec,FormValues} from './components';
import type {ServicePriceCurrency,ServicePriceTarget} from '@ai-gateway/contracts';

const tokenFields=[
  ['inputPrice','输入'],
  ['outputPrice','输出'],
  ['cachedInputPrice','缓存命中输入'],
] as const;

const referenceKey=(providerId:string,key:string)=>`reference:${providerId}:${key}`;

export function referencePriceInYuan(quote:ModelReferencePrice,yuanPerDollar?:number|null):ModelReferencePrice|undefined{
  if(quote.currency==='CNY')return quote;
  const legacyDeepSeek=quote.providerId==='deepseek'&&quote.unit==='tokens'
    &&quote.sourceUrl==='https://api-docs.deepseek.com/quick_start/pricing/'&&(
      quote.upstreamModel==='deepseek-flash'&&quote.inputPrice===0.3&&quote.outputPrice===1.2&&quote.cachedInputPrice===0.006
      ||quote.upstreamModel==='deepseek-v4-pro'&&quote.inputPrice===1.32&&quote.outputPrice===3.96&&quote.cachedInputPrice===0.044
    );
  if(legacyDeepSeek)return OFFICIAL_MODEL_REFERENCE_PRICES.find(item=>item.providerId===quote.providerId&&item.upstreamModel===quote.upstreamModel&&item.currency==='CNY');
  if(!yuanPerDollar||!Number.isFinite(yuanPerDollar)||yuanPerDollar<=0)return undefined;
  const convert=(amount:number)=>Math.round(amount*yuanPerDollar*1e6)/1e6;
  return quote.unit==='tokens'
    ?{...quote,currency:'CNY',inputPrice:convert(quote.inputPrice),outputPrice:convert(quote.outputPrice),cachedInputPrice:quote.cachedInputPrice===null?null:convert(quote.cachedInputPrice)}
    :{...quote,currency:'CNY',price:convert(quote.price)};
}

export function referencePriceFields(providers:ModelProvider[],quotes:readonly ModelReferencePrice[],upstreamModel:string,yuanPerDollar?:number|null,keepUnconverted=false){
  const initial:FormValues={},fields:FieldSpec[]=[];
  for(const provider of providers){
    const key=(name:string)=>referenceKey(provider.id,name);
    const group=`官方参考价 · ${provider.name}`;
    const original=quotes.find(item=>item.providerId===provider.id);
    const quote=original&&referencePriceInYuan(original,yuanPerDollar);
    const linked=(values:FormValues)=>!!original||values.providerIds?.includes(provider.id);
    const enabled=(values:FormValues)=>linked(values)&&values[key('enabled')]==='yes';
    const tokens=(values:FormValues)=>enabled(values)&&values[key('unit')]==='tokens';
    const metered=(values:FormValues)=>enabled(values)&&values[key('unit')]!=='tokens';
    fields.push(
      {key:key('enabled'),label:'维护官方参考价（人民币）',group,help:original&&!quote?'尚未配置结算汇率。可直接填写人民币参考价。':undefined,type:'select',show:linked,options:[{value:'no',label:'暂不维护'},{value:'yes',label:'记录参考价'}]},
      {key:key('upstreamModel'),label:'参考价对应的上游模型 ID',group,show:enabled,required:true},
      {key:key('unit'),label:'参考价计价单位',group,type:'select',show:enabled,required:true,options:Object.entries(REFERENCE_PRICE_UNITS).map(([value,label])=>({value,label}))},
      ...tokenFields.map(([name,label]):FieldSpec=>({key:key(name),label:`${label}参考价（元）`,group,type:'number',show:tokens,required:name!=='cachedInputPrice'})),
      {key:key('price'),label:'单位参考价（元）',group,type:'number',show:metered,required:true},
      {key:key('sourceUrl'),label:'官方价格来源',group,show:enabled,required:true,help:'填写官方 HTTPS 定价页面。'},
      {key:key('checkedOn'),label:'参考价核对日期',group,type:'date',show:enabled,required:true},
      {key:key('conditions'),label:'参考价适用条件',group,type:'textarea',show:enabled,help:'如峰谷时段、上下文阶梯、地区或缓存写入另行计费。单一价可留空。'},
    );
    Object.assign(initial,{
      [key('enabled')]:quote?'yes':'no',
      [key('upstreamModel')]:quote?.upstreamModel??upstreamModel,
      [key('unit')]:quote?.unit??'tokens',
      [key('sourceUrl')]:quote?.sourceUrl??'',[key('checkedOn')]:quote?.checkedOn??'',[key('conditions')]:quote?.conditions??'',
      [key('inputPrice')]:quote?.unit==='tokens'?String(quote.inputPrice):'',
      [key('outputPrice')]:quote?.unit==='tokens'?String(quote.outputPrice):'',
      [key('cachedInputPrice')]:quote?.unit==='tokens'?String(quote.cachedInputPrice??''):'',
      [key('price')]:quote&&quote.unit!=='tokens'?String(quote.price):'',
    });
  }
  return {fields,initial,read:(values:FormValues)=>providers.flatMap<Record<string,unknown>>(provider=>{
    const key=(name:string)=>referenceKey(provider.id,name);
    const enabled=values[key('enabled')]==='yes'&&(values.providerIds?.includes(provider.id)||quotes.some(quote=>quote.providerId===provider.id));
    if(!enabled){
      const original=quotes.find(quote=>quote.providerId===provider.id);
      return keepUnconverted&&original&&!referencePriceInYuan(original,yuanPerDollar)?[original]:[];
    }
    const base={
      providerId:provider.id,upstreamModel:values[key('upstreamModel')],currency:'CNY',unit:values[key('unit')],
      sourceUrl:values[key('sourceUrl')],checkedOn:values[key('checkedOn')],conditions:values[key('conditions')],
    };
    return [{...base,...(base.unit==='tokens'?{
      inputPrice:values[key('inputPrice')]===''?null:Number(values[key('inputPrice')]),
      outputPrice:values[key('outputPrice')]===''?null:Number(values[key('outputPrice')]),
      cachedInputPrice:values[key('cachedInputPrice')]===''?null:Number(values[key('cachedInputPrice')]),
    }:{price:values[key('price')]===''?null:Number(values[key('price')])})}];
  })};
}

export function ReferencePriceDetails({quote}:{quote:ModelReferencePrice}){
  return <>
    <div><strong>官方参考价</strong> · {quote.currency} / {REFERENCE_PRICE_UNITS[quote.unit]}</div>
    <div>{quote.unit==='tokens'?tokenFields.map(([key,label])=>`${label} ${quote[key]??'未维护'}`).join(' · '):`单价 ${quote.price}`}</div>
    {quote.conditions&&<div>{quote.conditions}</div>}
    <small>{quote.checkedOn} 核对 · <a href={quote.sourceUrl} target="_blank" rel="noreferrer">官方价格来源</a></small>
  </>;
}

export const servicePriceCurrencyKey=(id:string,target:ServicePriceTarget)=>`priceCurrency:${target}:${id}`;
export const servicePriceCurrency=(values:FormValues,id:string,target:ServicePriceTarget):ServicePriceCurrency=>
  values[servicePriceCurrencyKey(id,target)]==='USD'?'USD':'CNY';
export const priceCurrencyLabel=(currency:ServicePriceCurrency)=>currency==='USD'?'美元 USD':'人民币 CNY';

export function ServiceReferenceFill({quote,values,definitionId,apply,target}:{
  quote:ModelReferencePrice;values:FormValues;definitionId:string;apply:(patch:FormValues)=>void;target:ServicePriceTarget;
}){
  const [pending,setPending]=useState(false),[notice,setNotice]=useState('');
  const cost=target==='cost',name=cost?'上游成本价':'计费基准价',current=servicePriceCurrency(values,definitionId,target);
  const changesCurrency=current!==quote.currency;
  const prices=quote.unit==='tokens'
    ? tokenFields.map(([key])=>[`${cost?`cost:${key}`:key.slice(0,-5)}:${definitionId}`,quote[key]] as const)
    : [[`meter:${cost?'costPrice':'price'}:${definitionId}`,quote.price]] as const;
  const blanks=prices.filter(([key,price])=>!String(values[key]??'').trim()&&price!==null);
  const needsConfirmation=changesCurrency&&prices.some(([key])=>String(values[key]??'').trim());
  const fill=(replace=false)=>{
    const patch:FormValues=Object.fromEntries((replace?prices:blanks).map(([key,price])=>[key,price===null?'':String(price)]));
    patch[servicePriceCurrencyKey(definitionId,target)]=quote.currency;
    apply(patch);setPending(false);
    setNotice(changesCurrency?`${name}已切换为${priceCurrencyLabel(quote.currency)}，并填入参考价。`:`已将参考价填入${name}的空白项。`);
  };
  return <>
    <div className="actions compact"><button type="button" className="ghost" disabled={!changesCurrency&&!blanks.length}
      onClick={()=>needsConfirmation?setPending(true):fill()}>{cost?'按参考价填入成本':'用参考价填入基准价'}</button></div>
    {pending&&needsConfirmation&&<div className="notice warning" role="group" aria-label={`确认替换${name}`}>
      <p>{name}已有{priceCurrencyLabel(current)}金额。替换后整栏采用{priceCurrencyLabel(quote.currency)}参考价。</p>
      <div className="actions compact"><button type="button" className="ghost" onClick={()=>setPending(false)}>保留已填价格</button>
        <button type="button" className="ghost" onClick={()=>fill(true)}>替换为{priceCurrencyLabel(quote.currency)}参考价</button></div>
    </div>}
    <div role="status">{notice&&<p className="notice">{notice}</p>}</div>
  </>;
}

export function serviceReferenceGroup(quote:ModelReferencePrice|undefined,values:FormValues,definitionId:string,apply:(patch:FormValues)=>void,target:ServicePriceTarget){
  if(!quote||quote.unit!==values[`unit:${definitionId}`])return null;
  return <ServiceReferenceFill key={`${definitionId}:${quote.providerId}:${quote.upstreamModel}:${quote.unit}:${target}`} quote={quote} values={values} definitionId={definitionId} apply={apply} target={target}/>;
}

export function serviceReferencePrice(quote:ModelReferencePrice|undefined,values:FormValues,definitionId:string){
  if(!quote)return <p className="secondary">暂无与当前供应商和上游标识匹配的官方参考价。可以手填价格，也可以在「模型登记」中补充参考价。</p>;
  return <div className="notice">
    <ReferencePriceDetails quote={quote}/>
    {quote.unit!==values[`unit:${definitionId}`]?<p>参考价与服务计价单位不同，请按服务单位手动填写。</p>:
      quote.conditions&&<p>服务使用固定价格，请先核对报价适用条件。</p>}
  </div>;
}
