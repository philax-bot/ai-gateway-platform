import {beforeEach,describe,expect,it} from 'vitest';
import type {PlatformCommand} from '@ai-gateway/contracts';
import {sharedCapacityLimits} from '@ai-gateway/contracts';
import {DemoStore} from '../store/demo.store';
import {WorkspaceRepository} from './workspace.repository';
import {PlatformService} from './platform.service';
import {capacityResources} from './capacity';

const operator='operator-demo-001',employee='employee-demo-001';
describe('explicit shared capacity limits',()=>{
  let store:DemoStore,repository:WorkspaceRepository,platform:PlatformService;
  const input=(type:string,payload:Record<string,unknown>):PlatformCommand=>({type,payload,idempotencyKey:crypto.randomUUID()});
  async function execute(command:PlatformCommand){const preview=await platform.preview(operator,command);return {preview,result:(await platform.execute(operator,{...command,previewToken:preview.previewToken})).result as any};}
  async function register(payload:Record<string,unknown>){return execute(input('save.shared-capacity',payload));}
  const sharedRow=async(id:string)=>{const state=await repository.read();return {state,row:capacityResources(state).find(row=>row.kind==='shared'&&row.resourceId===id)!};};
  beforeEach(async()=>{
    store=new DemoStore();repository=new WorkspaceRepository(store);await repository.initialize();platform=new PlatformService(repository,store);
    // A legacy free-text identifier keeps working until the operator registers it.
    await repository.transact(async tx=>{tx.state.services[0].sharedCapacityId='deepseek-official';});
  });

  it('registers an identifier already in use without rebinding services or moving the group counters',async()=>{
    const {preview,result}=await register({identifier:'deepseek-official',name:'DeepSeek 官方',active:true,limits:{mode:'custom',rpm:100}});
    expect(preview.impact.sharedCapacity).toMatchObject({identifier:'deepseek-official',name:'DeepSeek 官方',registered:false,active:true,serviceCount:1,before:'继承企业默认保护 · RPM 60 · 并发 5 · 单次输出 80000',after:'RPM 100'});
    expect(result).toMatchObject({id:'deepseek-official',name:'DeepSeek 官方',limits:{mode:'custom',rpm:100},active:true});
    const {state,row}=await sharedRow('deepseek-official');
    expect(state.services[0].sharedCapacityId).toBe('deepseek-official');
    // Admission, the capacity page and previews share one resolver, so the row and the effective limit agree.
    expect(row).toMatchObject({name:'DeepSeek 官方',inherited:false,limits:{mode:'custom',rpm:100}});
    expect(sharedCapacityLimits(state.sharedCapacities,'deepseek-official')).toEqual(row.limits);
    expect(state.audit.at(-1)).toMatchObject({action:'save.shared-capacity',objectId:'deepseek-official',objectName:'DeepSeek 官方'});
  });

  it('refuses to register the same identifier twice',async()=>{
    await register({identifier:'deepseek-official',name:'DeepSeek 官方',active:true,limits:{mode:'custom',rpm:100}});
    await expect(platform.preview(operator,input('save.shared-capacity',{identifier:'deepseek-official',name:'重复登记',active:true,limits:{mode:'custom',rpm:10}}))).rejects.toMatchObject({status:409});
  });

  it('stops a group by falling back to the enterprise default while keeping its references',async()=>{
    const created=(await register({identifier:'deepseek-official',name:'DeepSeek 官方',active:true,limits:{mode:'custom',rpm:100}})).result;
    const {preview,result}=await register({id:created.id,name:created.name,active:false,limits:{mode:'custom',rpm:100}});
    expect(preview.impact.sharedCapacity).toMatchObject({registered:true,active:false,before:'RPM 100',after:'继承企业默认保护 · RPM 60 · 并发 5 · 单次输出 80000'});
    expect(String((preview.impact.sharedCapacity as Record<string,unknown>).appliesTo)).toContain('停用');
    expect(result).toMatchObject({id:'deepseek-official',active:false});
    const {state,row}=await sharedRow('deepseek-official');
    expect(state.services[0].sharedCapacityId).toBe('deepseek-official');
    expect(row).toMatchObject({name:'DeepSeek 官方',inherited:true});
    expect(sharedCapacityLimits(state.sharedCapacities,'deepseek-official')).toBeUndefined();
  });

  it('previews the group move and preserves verification when an absent credential is saved as null',async()=>{
    await register({identifier:'deepseek-official',name:'DeepSeek 官方',active:true,limits:{mode:'custom',rpm:100}});
    await repository.transact(async tx=>{tx.state.services.push({...structuredClone(tx.state.services[0]),id:'service-second',name:'第二来源',sharedCapacityId:null,verification:'passed'});});
    const service=(await repository.read()).services.find(item=>item.id==='service-second')!;
    const {preview,result}=await execute(input('save.service',{...service,credentialId:null,sharedCapacityId:'deepseek-official'}));
    expect(preview.impact.sharedCapacityMove).toMatchObject({before:'不共用共享容量',after:'DeepSeek 官方',existingHold:'已预占的请求继续使用原计数作用域。'});
    expect(result).toMatchObject({sharedCapacityId:'deepseek-official',verification:'passed',configVersion:service.configVersion});
  });

  it('rejects a new unregistered binding but keeps an existing unregistered one editable',async()=>{
    const service=(await repository.read()).services[0],base={id:service.id,baseUrl:service.baseUrl};
    await expect(platform.preview(operator,input('save.service',{...base,sharedCapacityId:'never-registered'}))).rejects.toMatchObject({status:400});
    await expect(platform.preview(operator,input('save.service',{...base,sharedCapacityId:'deepseek-official'}))).resolves.toBeTruthy();
  });

  it.each([' legacy-capacity ','x'.repeat(120)])('keeps the exact legacy identifier %s during editing and registration',async(identifier)=>{
    await repository.transact(async tx=>{tx.state.services[0].sharedCapacityId=identifier;});
    const service=(await repository.read()).services[0];
    const saved=await execute(input('save.service',{...service,name:'改名后的服务'}));
    expect(saved.preview.impact.sharedCapacityMove).toBeUndefined();
    expect(saved.result.sharedCapacityId).toBe(identifier);
    expect((await execute(input('save.service',{...saved.result,sharedCapacityId:undefined}))).result.sharedCapacityId).toBe(identifier);
    const {preview,result}=await register({identifier,name:'原标识登记',limits:{mode:'custom',rpm:25}});
    expect(preview.impact.sharedCapacity).toMatchObject({identifier,services:['改名后的服务'],after:'RPM 25'});
    expect(result.id).toBe(identifier);
    const {row,state}=await sharedRow(identifier);
    expect(state.services[0].sharedCapacityId).toBe(identifier);
    expect(row.scopeId).toBe(`${state.tenantId}:shared:${identifier}`);
    expect(row.limits.rpm).toBe(25);
  });

  it('previews the effective explicit limit when the new identifier will be generated',async()=>{
    const {preview,result}=await register({name:' 新容量组 ',limits:{mode:'custom',rpm:25}});
    expect(preview.impact.sharedCapacity).toMatchObject({identifier:'保存后生成',name:'新容量组',before:'尚未登记',after:'RPM 25'});
    expect(result).toMatchObject({id:expect.stringMatching(/^shared-capacity-/),name:'新容量组',limits:{mode:'custom',rpm:25}});
  });

  it('rejects invalid names and unknown edit IDs before issuing a preview token',async()=>{
    await expect(platform.preview(operator,input('save.shared-capacity',{name:' '}))).rejects.toMatchObject({status:400});
    await expect(platform.preview(operator,input('save.shared-capacity',{id:'unknown',name:'不存在的组'}))).rejects.toMatchObject({status:404});
  });

  it('requires the model management permission',async()=>{
    await expect(platform.preview(employee,input('save.shared-capacity',{name:'不应登记',active:true,limits:{mode:'custom',rpm:1}}))).rejects.toMatchObject({status:403});
  });
});
