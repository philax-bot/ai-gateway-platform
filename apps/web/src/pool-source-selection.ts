import type {ModelService} from '@ai-gateway/contracts';
import type {FormValues} from './components';

export const poolModelFieldKey=(serviceId:string)=>`pool-models:${serviceId}`;

export function selectedPoolMappings(service:ModelService,values:FormValues){
  const serviceIds=values.serviceIds,modelIds=values[poolModelFieldKey(service.id)];
  if(!Array.isArray(serviceIds)||!serviceIds.includes(service.id)||!Array.isArray(modelIds))return [];
  return service.mappings.filter(mapping=>modelIds.includes(mapping.definitionId));
}

export function poolModelSelectionProblem(service:ModelService){
  return service.mappings.length
    ?`请为「${service.name}」至少选择一个模型，或将该服务移出模型池。`
    :`「${service.name}」没有可纳入的模型，请移除该服务或先为它添加模型。`;
}
