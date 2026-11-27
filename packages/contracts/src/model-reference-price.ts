import {METER_UNITS,type MeterUnit} from './model-kinds.js';

export const REFERENCE_PRICE_UNITS={tokens:'百万 Token',...METER_UNITS} as const;
export const REFERENCE_PRICE_CURRENCIES=['CNY','USD'] as const;

export type ModelReferencePrice={
  providerId:string;
  upstreamModel:string;
  currency:typeof REFERENCE_PRICE_CURRENCIES[number];
  sourceUrl:string;
  checkedOn:string;
  conditions?:string;
}&(
  {unit:'tokens';inputPrice:number;outputPrice:number;cachedInputPrice:number|null}
  |{unit:MeterUnit;price:number}
);
