import {BadRequestException} from '@nestjs/common';
import {REFERENCE_PRICE_CURRENCIES,REFERENCE_PRICE_UNITS,type ModelKind,type ModelReferencePrice,type ModelService,type ServicePriceAmounts,type ServicePriceTarget} from '@ai-gateway/contracts';
import {isDeepStrictEqual} from 'node:util';
import {meterPrice} from './model-configuration';
import {text} from './validation';

type Mapping=ModelService['mappings'][number];

export function referencePrices(raw:unknown,providerIds:readonly string[]):ModelReferencePrice[]{
  if(!Array.isArray(raw)||raw.length>providerIds.length)throw new BadRequestException('参考价必须按供应商逐项配置。');
  const seen=new Set<string>();
  return raw.map(item=>{
    if(!item||typeof item!=='object'||Array.isArray(item))throw new BadRequestException('无效的官方参考价。');
    const quote=item as ModelReferencePrice;
    const providerId=text(quote.providerId,'providerId',120);
    if(!providerIds.includes(providerId)||seen.has(providerId))throw new BadRequestException('参考价供应商无效或重复。');
    seen.add(providerId);
    const upstreamModel=text(quote.upstreamModel,'upstreamModel',120);
    const sourceUrl=text(quote.sourceUrl,'sourceUrl',1000);
    let url:URL;
    try{url=new URL(sourceUrl);}catch{throw new BadRequestException('请填写有效的 HTTPS 参考价来源。');}
    if(url.protocol!=='https:'||url.username||url.password)throw new BadRequestException('请填写有效的 HTTPS 参考价来源。');
    const checkedOn=text(quote.checkedOn,'checkedOn',10),date=new Date(checkedOn);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(checkedOn)||!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==checkedOn)throw new BadRequestException('请填写有效的参考价核对日期。');
    if(!REFERENCE_PRICE_CURRENCIES.includes(quote.currency)||!Object.hasOwn(REFERENCE_PRICE_UNITS,quote.unit))throw new BadRequestException('参考价币种或单位无效。');
    const base={providerId,upstreamModel,currency:quote.currency,sourceUrl,checkedOn,conditions:quote.conditions?text(quote.conditions,'conditions',400):undefined};
    if(quote.unit==='tokens'){
      const inputPrice=tokenPrice(quote.inputPrice),outputPrice=tokenPrice(quote.outputPrice);
      if(inputPrice===null||outputPrice===null)throw new BadRequestException('请填写输入和输出参考价。');
      return {...base,unit:quote.unit,inputPrice,outputPrice,cachedInputPrice:tokenPrice(quote.cachedInputPrice)};
    }
    const price=tokenPrice(quote.price);
    if(price===null)throw new BadRequestException('请填写单位参考价。');
    return {...base,unit:quote.unit,price};
  });
}

export function tokenPrice(value:unknown):number|null {
  if(value===null||value===undefined)return null;
  if(typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1e9&&Math.abs(value*1e6-Math.round(value*1e6))<=0.001)return value;
  throw new BadRequestException('price must be nonnegative with at most six decimals, or explicitly unknown');
}

export function modelMultiplier(value:unknown):number {
  if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>100||Math.abs(value*1e6-Math.round(value*1e6))>0.001)throw new BadRequestException('billingMultiplier must be 0 to 100 with up to six decimals');
  return value;
}

const tokenKeys=['inputPrice','outputPrice','cachedInputPrice'] as const;

function groupAmounts(mapping:Pick<Mapping,'meter'|'costPrice'|typeof tokenKeys[number]>|undefined,target:ServicePriceTarget):ServicePriceAmounts|undefined{
  if(!mapping)return;
  if(mapping.meter){
    const amount=target==='baseline'?mapping.meter.price:mapping.meter.costPrice;
    return amount==null?undefined:{price:amount};
  }
  if(target==='cost')return mapping.costPrice??undefined;
  const {inputPrice,outputPrice,cachedInputPrice}=mapping;
  return {inputPrice,outputPrice,cachedInputPrice};
}

export function mappingPrices(raw:Record<string,unknown>,current:Mapping|undefined,kind:ModelKind,yuanPerDollar?:number|null) {
  const meter=meterPrice(raw.meter===undefined?current?.meter:raw.meter,kind);
  const suppliedCost=raw.costPrice===undefined?current?.costPrice:raw.costPrice;
  let costPrice:Mapping['costPrice']=null;
  if(suppliedCost!==null&&suppliedCost!==undefined){
    if(typeof suppliedCost!=='object'||Array.isArray(suppliedCost))throw new BadRequestException('invalid cost price');
    const cost=suppliedCost as Record<string,unknown>;
    const inputPrice=tokenPrice(cost.inputPrice),outputPrice=tokenPrice(cost.outputPrice),cachedInputPrice=tokenPrice(cost.cachedInputPrice);
    if(inputPrice===null||outputPrice===null||cachedInputPrice===null)throw new BadRequestException('上游成本价必须完整填写输入、输出和缓存输入三项；免费请填 0。');
    costPrice={inputPrice,outputPrice,cachedInputPrice};
  }
  if(!meter&&!costPrice)throw new BadRequestException('上游成本价为必填项，请完整填写输入、输出和缓存输入成本价；免费请填 0。');
  const result={
    inputPrice:tokenPrice(raw.inputPrice===undefined?current?.inputPrice:raw.inputPrice),
    outputPrice:tokenPrice(raw.outputPrice===undefined?current?.outputPrice:raw.outputPrice),
    cachedInputPrice:tokenPrice(raw.cachedInputPrice===undefined?current?.cachedInputPrice:raw.cachedInputPrice),
    costPrice,
    meter,
  };
  const currencies=raw.priceCurrencies;
  if(currencies!==undefined&&(!currencies||typeof currencies!=='object'||Array.isArray(currencies)
    ||Object.entries(currencies).some(([key,currency])=>!['baseline','cost'].includes(key)||currency!=='CNY'&&currency!=='USD')))throw new BadRequestException('模型服务价格币种无效。');
  const originalPricing:NonNullable<Mapping['originalPricing']>={};
  for(const target of ['baseline','cost'] as const){
    const currency=(currencies as Record<string,unknown>|undefined)?.[target];
    const amounts=groupAmounts(result,target),previous=current?.originalPricing?.[target];
    const sameUnit=current?.meter?.unit===meter?.unit;
    if(currency===undefined){
      if(previous&&sameUnit&&isDeepStrictEqual(amounts,groupAmounts(current,target)))originalPricing[target]=previous;
      continue;
    }
    if(!amounts)continue;
    if(currency==='CNY'&&!previous)continue;
    const supplied=meter?raw.meter!=null:target==='cost'?raw.costPrice!=null:tokenKeys.every(key=>Object.hasOwn(raw,key));
    if(!supplied)throw new BadRequestException('请同时提交价格币种和该栏的完整金额。');
    if(currency==='CNY'||Object.values(amounts).every(amount=>amount===null))continue;
    const lockedRate=previous&&sameUnit&&isDeepStrictEqual(previous.amounts,amounts)?previous.yuanPerDollar:yuanPerDollar;
    if(!lockedRate||!Number.isFinite(lockedRate)||lockedRate<=0)throw new BadRequestException('企业尚未设置美元结算汇率。请在「企业设置 → 模型结算汇率」配置后再保存美元价格。');
    originalPricing[target]={currency:'USD',yuanPerDollar:lockedRate,amounts};
    const convert=(amount:number|null)=>{
      if(amount===null)return null;
      const micros=(BigInt(Math.round(amount*1e6))*BigInt(Math.round(lockedRate*1e6))+500000n)/1000000n;
      if(micros>1000000000000000n)throw new BadRequestException('价格折算后超出人民币价格上限。');
      if(amount>0&&micros===0n)throw new BadRequestException('价格折算后低于人民币支持的最小精度。');
      return Number(micros)/1e6;
    };
    if('price'in amounts&&meter){
      if(target==='baseline')meter.price=convert(amounts.price)!;
      else meter.costPrice=convert(amounts.price)!;
    }else if('inputPrice'in amounts){
      const converted={inputPrice:convert(amounts.inputPrice),outputPrice:convert(amounts.outputPrice),cachedInputPrice:convert(amounts.cachedInputPrice)};
      if(target==='baseline')Object.assign(result,converted);
      else result.costPrice=converted as NonNullable<Mapping['costPrice']>;
    }
  }
  return {...result,originalPricing:Object.keys(originalPricing).length?originalPricing:undefined};
}
