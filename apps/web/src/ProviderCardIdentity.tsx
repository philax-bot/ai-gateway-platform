import type {ModelProvider} from '@ai-gateway/contracts';
import {providerMark,markTint} from './provider-mark';
import openai from './provider-logos/openai.svg';
import deepseek from './provider-logos/deepseek-color.svg';
import zhipu from './provider-logos/zhipu-color.svg';
import kimi from './provider-logos/kimi-color.svg';
import siliconflow from './provider-logos/siliconcloud-color.svg';
import cohere from './provider-logos/cohere-color.svg';
import jina from './provider-logos/jina.svg';
import xai from './provider-logos/xai.svg';
import volcengine from './provider-logos/volcengine-color.svg';

const logos=new Map(Object.entries({openai,deepseek,zhipu,kimi,siliconflow,cohere,jina,xai,volcengine}));

export function ProviderMark({id,name,className=''}:{id:string;name:string;className?:string}){
  const logo=logos.get(id);
  const mark=providerMark(id,name);
  return <span aria-hidden="true" className={`provider-mark ${className}${logo?' has-logo':''}`} style={logo?undefined:{background:markTint(mark.color),color:mark.color}}>
    {logo?<img src={logo} alt=""/>:mark.label}
  </span>;
}

export function ProviderCardIdentity({provider,caption}:{provider:ModelProvider;caption:string}){
  return <>
    <ProviderMark id={provider.id} name={provider.name} className="provider-card-mark"/>
    <span className="provider-card-text"><strong>{provider.name}</strong><small>{caption}</small></span>
  </>;
}
