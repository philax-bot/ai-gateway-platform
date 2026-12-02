import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

// Uses check-web's isolated services, fixture model and automation-owned Chrome.
export async function checkModelManagement({cp,web,seeded,cdp,evaluate,waitFor,clickExact,setInput,pressKey,setViewport,screenshot,check,login}){
  const loginResponse=await fetch(`${cp}/api/v1/auth/login`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({directoryId:'web-ops',password:seeded.adminPassword})});
  assert.ok(loginResponse.ok);
  const cookie=loginResponse.headers.get('set-cookie').split(';')[0];
  async function api(path,body){
    const response=await fetch(cp+path,{method:body===undefined?'GET':'POST',headers:{cookie,'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),value=await response.json();
    assert.ok(response.ok,`${path}: ${response.status} ${JSON.stringify(value)}`);return value;
  }
  async function command(type,payload){const c={type,payload,idempotencyKey:randomUUID()},preview=await api('/api/v1/platform/preview',c);return (await api('/api/v1/platform/commands',{...c,previewToken:preview.previewToken})).result;}
  const initial=await api('/api/v1/platform/state'),service=initial.services[0],pool=initial.pools[0];
  const capacity=await command('save.shared-capacity',{identifier:'shared-browser-fixture',name:'浏览器回归共享容量',limits:{mode:'inherit'}});
  await command('settings.update',{limits:{mode:'custom',rpm:120,tpm:20000,concurrency:20}});
  await command('save.service',{...service,sharedCapacityId:capacity.id,limits:{mode:'inherit'},mappings:service.mappings.map(m=>({...m,limits:{mode:'custom',rpm:90}}))});
  const second=await command('save.service',{...service,id:undefined,name:'共享来源 B',sharedCapacityId:capacity.id,limits:{mode:'inherit'}});
  await api(`/api/v1/platform/services/${second.id}/verify`,{});
  await command('save.pool',{...pool,entries:[...pool.entries,{...pool.entries[0],serviceId:second.id}],limits:{mode:'custom',concurrency:8}});
  const expected=await api('/api/v1/platform/state');
  const visibleText=()=>evaluate(`document.querySelector('.page [data-page]:not([hidden])')?.innerText??document.querySelector('.page')?.innerText??''`);
  async function nav(label){
    // Exercise the actual drawer when the side menu is off canvas.
    await evaluate(`(()=>{const b=document.querySelector('.v4-menu-button,.v3-menu-button');if(b&&b.getClientRects().length)b.click();})()`);
    const found=await evaluate(`(()=>{const e=[...document.querySelectorAll('nav[aria-label="模型管理"] button,.rail .nav-group button')].find(e=>e.textContent.trim()===${JSON.stringify(label)});if(!e)return false;e.click();return true;})()`);
    check(found,`model menu opens: ${label}`);
    await waitFor(`document.querySelector('h1')?.textContent===${JSON.stringify(label)}`);
  }
  async function closeModal(){await pressKey('Escape');await waitFor(`!document.querySelector('dialog[open]')`);}
  async function pageClick(label){
    const clicked=await evaluate(`(()=>{const e=[...document.querySelectorAll('.page button,.page summary')].find(e=>e.getClientRects().length&&e.textContent.trim()===${JSON.stringify(label)});if(!e)return false;e.focus();e.click();return true;})()`);
    check(clicked,`page action exists: ${label}`);
  }
  /* 模型池的开放状态现在就在选来源这一步，选中模型后必须当场选择开放。 */
  async function editorSelect(label,value){
    await evaluate(`(()=>{const l=[...document.querySelectorAll('.editor-workflow label,dialog[open] label')].find(l=>l.textContent.replace(/\\s*\\*$/,'').trim()===${JSON.stringify(label)});if(!l)throw Error('Missing field: '+${JSON.stringify(label)});const el=document.getElementById(l.htmlFor);Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  }
  /* 行操作按契约 3.20 分布在 chip / 次级链接 / ⋯ 菜单里，脚本按页面行取值。 */
  async function rowAction(pageId,rowText,label){
    const row=`[...document.querySelectorAll('[data-page="${pageId}"] tbody tr')].find(row=>row.innerText.includes(${JSON.stringify(rowText)}))`;
    const clicked=await evaluate(`(()=>{const el=[...(${row})?.querySelectorAll('.row-action-chip,.row-action-link')??[]].find(button=>button.textContent.includes(${JSON.stringify(label)}));if(!el)return false;el.click();return true;})()`);
    if(clicked)return true;
    const opened=await evaluate(`(()=>{const more=[...(${row})?.querySelectorAll('button')??[]].find(button=>button.getAttribute('aria-haspopup')==='menu');if(!more)return false;more.click();return true;})()`);
    if(!opened)return false;
    await waitFor(`!!document.querySelector('.row-action-menu')`);
    const picked=await evaluate(`(()=>{const button=[...document.querySelectorAll('.row-action-menu button')].find(button=>button.textContent.includes(${JSON.stringify(label)}));if(!button||button.disabled)return false;button.click();return true;})()`);
    return picked;
  }
  const modes=['beacon','azure','sidebar','next','classic'];
  for(const mode of modes){
    await cdp.send('Page.navigate',{url:`${web}/?ui=${mode}`});
    await waitFor(`document.documentElement.dataset.ui===${JSON.stringify(mode==='sidebar'?'next':mode)}&&!!document.querySelector('nav[aria-label="模型管理"],.rail .nav-group')`);
    for(const width of [1440,390]){
      await setViewport(width,width===390?844:1000);
      for(const [label,id] of [['模型服务','models'],['模型池','pools'],['容量与保护','capacity']]){
        await nav(label);
        check(await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),`${mode} ${label} ${width}: no page overflow`);
        if(mode==='beacon')await screenshot(`model-${id}-${width}.png`);
        else if(id==='capacity')await screenshot(`${mode}-capacity-${width}.png`);
        if(label==='模型服务'){
          check((await visibleText()).includes('首次接入引导'),'first-use guide remains available');
          const verifyRow=`[...document.querySelectorAll('[data-page="models"] tbody tr')].find(row=>row.innerText.includes('回归模型服务'))`;
          const inlineVerify=await evaluate(`[...(${verifyRow})?.querySelectorAll('.row-action-chip,.row-action-link')??[]].some(button=>button.textContent.includes('验证连接'))`);
          const opened=await evaluate(`(()=>{const more=[...(${verifyRow})?.querySelectorAll('button')??[]].find(button=>button.getAttribute('aria-haspopup')==='menu');if(!more)return false;more.click();return true;})()`);
          let menuVerify=false;
          if(opened){await waitFor(`!!document.querySelector('.row-action-menu')`);menuVerify=await evaluate(`[...document.querySelectorAll('.row-action-menu button')].some(button=>button.textContent.includes('验证连接'))`);await pressKey('Escape');}
          check(opened&&(inlineVerify||menuVerify),'verification stays reachable from the row actions at every width');
        }
        if(label==='模型池')check(await evaluate(`[...document.querySelectorAll('[data-page="pools"] tbody tr')].some(row=>row.innerText.includes('2 个服务')&&row.innerText.includes('1 个模型'))`),'pool counts multiple services and deduplicates logical models');
        if(label==='容量与保护'){
          const text=await visibleText();
          check(text.includes('RPM 120')&&text.includes('RPM 90')&&text.includes('并发 8'),'capacity displays inherited and custom limits');
          check(text.includes(capacity.name)&&text.includes('共享来源 B'),'shared capacity group shows its member services');
          check(text.includes('来源：企业默认保护'),'an inheriting shared capacity uses enterprise defaults');
        }
      }
    }
    await setViewport(1440,1000);
    await nav('容量与保护');
    await pageClick('编辑服务保护');
    await waitFor(`!!document.querySelector('.editor-workflow')`);
    await pressKey('Tab');
    check(await evaluate(`document.querySelector('.editor-workflow').contains(document.activeElement)`),`${mode}: the first connection field is reachable by keyboard`);
    await clickExact('取消');
    await waitFor(`!document.querySelector('.editor-workflow')`);
  }
  await cdp.send('Page.navigate',{url:`${web}/?ui=beacon`});
  await waitFor(`!!document.querySelector('#v4-sidebar')`);
  await nav('模型池');
  await pageClick('创建模型池');
  await waitFor(`!!document.querySelector('.editor-workflow')`);
  // Fields explicitly render type="text".
  const textSelector='.editor-workflow input[type="text"]';
  check(await setInput(textSelector,'保留的模型池草稿'),'pool name accepts a draft');
  check(await evaluate(`!!document.querySelector('.editor-workflow .multi-select')`),'pool uses the contracted MultiSelect');
  await clickExact('新建模型服务并验证，完成后返回');
  await waitFor(`document.querySelector('dialog[open] h2')?.textContent==='接入模型服务'`);
  await pressKey('Escape');
  await waitFor(`document.querySelector('.editor-workflow [aria-current="step"]')?.textContent.includes('模型池与来源')`);
  check(await evaluate(`document.querySelector(${JSON.stringify(textSelector)})?.value==='保留的模型池草稿'`),'nested service cancellation restores the parent pool draft');
  await clickExact('取消');
  await nav('模型服务');
  check(await rowAction('models','回归模型服务','验证连接'),'connection verification runs from the model row actions');
  await waitFor(`document.body.innerText.includes('最近一次连接验证')`,25000);
  await pageClick('查看逐协议诊断');
  await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('上游请求号')`);
  await closeModal();
  check(await rowAction('models','回归模型服务','验证记录'),'verification history opens from the model row actions');
  await waitFor(`document.querySelector('dialog[open] h2')?.textContent==='连接验证记录'`);
  await closeModal();
  await nav('容量与保护');
  await pageClick('编辑模型池保护');
  await waitFor(`document.querySelector('dialog[open] h2')?.textContent==='调整模型池'`);
  await closeModal();
  await pageClick('调整企业默认保护');
  await waitFor(`document.querySelector('dialog[open] h2')?.textContent==='企业默认使用保护'`);
  const limitSelector=await evaluate(`(()=>{const label=[...document.querySelectorAll('dialog[open] label')].find(e=>e.textContent==='每分钟请求数（RPM）');return label?'#'+CSS.escape(label.htmlFor):null;})()`);
  check(!!limitSelector,'default RPM field exists');await setInput(limitSelector,'121');
  await clickExact('继续');
  await waitFor(`!![...document.querySelectorAll('dialog[open] button')].find(e=>e.textContent==='确认保存设置')`);
  await clickExact('确认保存设置');await waitFor(`!document.querySelector('dialog[open]')`);
  await waitFor(`document.querySelector('[data-page="capacity"]')?.innerText.includes('RPM 121')`);
  check(true,'saving default protection refreshes inherited limits on the capacity page');
  const after=await api('/api/v1/platform/state');
  assert.deepEqual(after.pools,expected.pools);
  assert.deepEqual(after.services.map(({verifiedAt:_a,verificationMessage:_b,protocolCapabilities:_c,...s})=>s),expected.services.map(({verifiedAt:_d,verificationMessage:_e,protocolCapabilities:_f,...s})=>s));
  check(true,'navigation, editor cancellation and protection changes preserve model relations and service configuration');
  await nav('模型登记');
  await pageClick('编辑模型定义');
  await waitFor(`document.querySelector('dialog[open] h2')?.textContent==='编辑模型定义'`);
  await closeModal();
  await pageClick(initial.definitions[0].name);
  await waitFor(`document.querySelector('dialog[open] h2')?.textContent==='模型详情'`);
  await closeModal();

  const first=initial.definitions.find(definition=>definition.id===pool.entries[0].definitionId);
  const extra=await command('save.definition',{name:'可选的第二个模型',modelId:'pool-model-selection-fixture',kind:'chat',contextTokens:8192,active:true});
  const current=(await api('/api/v1/platform/state')).services.find(item=>item.id===service.id);
  await command('save.service',{...current,mappings:[...current.mappings,{...current.mappings.find(mapping=>mapping.definitionId===first.id),definitionId:extra.id}]});
  const verified=await api(`/api/v1/platform/services/${service.id}/verify`,{});
  assert.equal(verified.verification,'passed');
  await cdp.send('Page.navigate',{url:`${web}/?ui=beacon`});
  await waitFor(`!!document.querySelector('#v4-sidebar')`);
  await nav('模型池');
  await pageClick('创建模型池');
  await waitFor(`!!document.querySelector('.editor-workflow')`);
  const subsetName='只含部分模型的回归池';
  await setInput(textSelector,subsetName);
  await evaluate(`document.querySelector('[data-editor-field="serviceIds"] .multi-select-trigger').click()`);
  await evaluate(`[...document.querySelectorAll('[data-editor-field="serviceIds"] [role="option"]')].find(option=>option.textContent.startsWith(${JSON.stringify(service.name)}+' ·')).click()`);
  await pressKey('Escape');
  const modelPicker=`[data-editor-field="pool-models:${service.id}"]`;
  const trigger=`${modelPicker} .multi-select-trigger`;
  const chips=`${modelPicker} .multi-select-chip`;
  check(await evaluate(`!!document.querySelector(${JSON.stringify(trigger)})&&!document.querySelector(${JSON.stringify(chips)})`),'a multi-model service requires an explicit model selection');
  await pageClick('下一步：选择路由策略');
  await waitFor(`document.querySelector('.editor-workflow [role="alert"]')?.textContent.includes('至少选择一个模型')`);
  await evaluate(`document.querySelector(${JSON.stringify(trigger)}).focus()`);
  await pressKey('ArrowDown');
  check(await evaluate(`document.querySelectorAll(${JSON.stringify(modelPicker+' [role="option"]')}).length===2`),'the model picker exposes both models with the keyboard');
  const firstOptionIndex=await evaluate(`[...document.querySelectorAll(${JSON.stringify(modelPicker+' [role="option"]')})].findIndex(option=>option.textContent.trim()===${JSON.stringify(first.name)})`);
  if(firstOptionIndex===1)await pressKey('ArrowDown');
  await pressKey('Enter');
  await pressKey('Escape');
  check(await evaluate(`document.querySelectorAll(${JSON.stringify(chips)}).length===1&&document.querySelector(${JSON.stringify(chips)})?.textContent===${JSON.stringify(first.name)}`),'keyboard selection includes only the chosen model');
  for(const width of [1440,390]){
    await setViewport(width,width===390?844:1000);
    await evaluate(`document.querySelector(${JSON.stringify(trigger)}).scrollIntoView({block:'center'})`);
    check(await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),`pool model selection fits at ${width}`);
    await screenshot(`pool-model-selection-${width}.png`);
  }
  await setViewport(1440,1000);
  check(await evaluate(`document.querySelector(${JSON.stringify('[data-editor-field="open:'+service.id+':'+first.id+'"] select')})?.value==='yes'`),'a newly selected ready model defaults to open');
  await editorSelect(`${service.name} · ${first.name}`,'no');
  await pageClick('下一步：选择路由策略');
  await waitFor(`document.querySelector('.editor-workflow [role="alert"]')?.textContent.includes('至少要开放一个模型')`);
  check(await evaluate(`document.querySelector('.editor-workflow [role="alert"]')?.textContent.includes(${JSON.stringify(first.name)})`),'a pool with no open model cannot leave the source step and the message names the models to open');
  await editorSelect(`${service.name} · ${first.name}`,'yes');
  await pageClick('下一步：选择路由策略');
  check(await evaluate(`document.querySelector('.editor-workflow [aria-current="step"]')?.textContent.includes('选择路由策略')&&!document.querySelector('.editor-workflow [role="alert"]')`),'opening one model in the source step unlocks the next step');
  await evaluate(`document.querySelector('.editor-workflow input[type="radio"]').click()`);
  await pageClick('下一步：核对并创建');
  await waitFor(`document.querySelector('.editor-workflow [aria-current="step"]')?.textContent.includes('核对并创建')`);
  check(await evaluate(`document.querySelectorAll('.editor-workflow tbody tr').length===1&&document.querySelector('.editor-workflow tbody tr').textContent.includes(${JSON.stringify(first.name)})`),'the review includes only the selected model');
  await pageClick('创建模型池');
  await waitFor(`!document.querySelector('.editor-workflow')`);
  const created=(await api('/api/v1/platform/state')).pools.find(item=>item.name===subsetName);
  assert.deepEqual(created.entries.map(({serviceId,definitionId,open})=>({serviceId,definitionId,open})),[{serviceId:service.id,definitionId:first.id,open:true}]);
  check(true,'saving persists exactly the selected open model');
  const savedRow=`[...document.querySelectorAll('[data-page="pools"] tbody tr')].find(row=>row.textContent.includes(${JSON.stringify(subsetName)}))`;
  await waitFor(`!!(${savedRow})`);
  await evaluate(`(${savedRow}).querySelector('button').click()`);
  await waitFor(`[...document.querySelectorAll('[data-page="pools"] h2')].some(heading=>heading.textContent===${JSON.stringify(subsetName)})`);
  await pageClick('调整并预览');
  await waitFor(`document.querySelector('dialog[open] h2')?.textContent==='调整模型池'`);
  const selectionBlock='dialog[open] [aria-label="纳入模型"]';
  check(await evaluate(`document.querySelectorAll(${JSON.stringify(selectionBlock+' .multi-select-chip')}).length===1&&document.querySelector(${JSON.stringify(selectionBlock+' .multi-select-chip')})?.textContent===${JSON.stringify(first.name)}`),'editing restores only the saved service-model pair');
  await evaluate(`document.querySelector(${JSON.stringify(selectionBlock+' .multi-select-trigger')}).click()`);
  for(const name of [extra.name,first.name]){
    await evaluate(`[...document.querySelectorAll(${JSON.stringify(selectionBlock+' [role="option"]')})].find(option=>option.textContent.trim()===${JSON.stringify(name)}).click()`);
  }
  await evaluate(`document.querySelector(${JSON.stringify(selectionBlock+' .multi-select-trigger')}).click()`);
  check(await evaluate(`(()=>{const label=[...document.querySelectorAll('dialog[open] label')].find(item=>item.textContent===${JSON.stringify(service.name+' · '+extra.name)});return document.getElementById(label?.htmlFor)?.value==='yes';})()`),'adding a ready model to an existing pool defaults to open');
  await evaluate(`document.querySelector('dialog[open] button[type="submit"]').click()`);
  await waitFor(`[...document.querySelectorAll('dialog[open] h2')].some(heading=>heading.textContent==='确认模型池范围')`);
  await clickExact('确认执行');
  await waitFor(`!document.querySelector('dialog[open]')`);
  const updated=(await api('/api/v1/platform/state')).pools.find(item=>item.id===created.id);
  assert.deepEqual(updated.entries.map(({serviceId,definitionId,open})=>({serviceId,definitionId,open})),[{serviceId:service.id,definitionId:extra.id,open:true}]);
  check(true,'editing replaces a model within the same service without adding extra entries');

  // Exercise command-palette navigation with the keyboard.
  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}))`);
  await waitFor(`!!document.querySelector('.palette')`);
  await setInput('.palette input','容量与保护');
  await pressKey('Enter');
  await waitFor(`document.querySelector('h1')?.textContent==='容量与保护'&&!document.querySelector('.palette')`);
  check(true,'command palette opens the independent capacity page');

  const beforeGuide=await api('/api/v1/platform/state');
  for(const plan of beforeGuide.plans.filter(plan=>plan.active))await command('save.plan',{...plan,active:false});
  for(const candidate of beforeGuide.pools)await command('save.pool',{...candidate,entries:candidate.entries.map(entry=>({...entry,open:false}))});
  await cdp.send('Page.reload');await waitFor(`!!document.querySelector('#v4-sidebar')`);
  await nav('模型服务');
  await pageClick('调整并开放模型');
  await waitFor(`document.querySelector('dialog[open] h2')?.textContent==='调整模型池'`);
  check(await evaluate(`[...document.querySelectorAll('dialog[open] [aria-label="模型开放状态"] select')].some(control=>control.value==='yes')`),'the first-use guide preselects opening existing ready pool sources');
  await closeModal();
  const afterGuide=await api('/api/v1/platform/state');
  check(afterGuide.pools.every(candidate=>candidate.entries.every(entry=>!entry.open)),'cancelling the first-use guide leaves saved pool settings intact');

  const logout=await evaluate(`(()=>{const b=document.querySelector('button[aria-label="退出登录"]');b?.click();return !!b;})()`);check(logout,'logout is available');
  await login('web-employee',seeded.employeePassword);
  check(await evaluate(`!document.querySelector('nav[aria-label="模型管理"]')&&!document.querySelector('button[aria-label="关闭容量与保护"]')`),'employee space does not expose operations model pages');
  check(cdp.runtimeErrors.length===0,`no uncaught browser errors: ${cdp.runtimeErrors.join(' | ')}`);
}
