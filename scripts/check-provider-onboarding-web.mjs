import {choosePerson} from './lib/person-picker-ui.mjs';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';

// Business writes go through the visible forms, their native validation and confirmation.
// API commands prepare isolated role and legacy fixtures; reads verify persisted results.
export async function checkProviderOnboarding({cp,gateway,model,web,seeded,cdp,evaluate,waitFor,pressKey,setViewport,screenshot,login,check}){
  const q=JSON.stringify;
  const wizard=`document.querySelector('.page > div:not([hidden]) > .editor-workflow')`;
  const dialog=`([...document.querySelectorAll('dialog[open]')].at(-1)??${wizard})`;
  const page=`document.querySelector('.page [data-page]:not([hidden])')??document.querySelector('.page')`;
  async function click(label,scope='page',rowText){
    const root=scope==='dialog'?dialog:rowText?`[...(${page}).querySelectorAll('.provider-card.is-directory,tbody tr')].find(row=>row.textContent.includes(${q(rowText)}))`:page;
    await evaluate(`(()=>{const root=${root};const el=[...root.querySelectorAll('button,a,summary')].find(el=>el.getClientRects().length&&el.textContent.trim()===${q(label)});if(!el||el.disabled)throw Error('Missing or disabled action: '+${q(label)});el.scrollIntoView({block:'center',behavior:'instant'});el.focus();el.click();})()`);
  }
  /* 模型服务行操作按契约 3.20 落在 chip / 次级链接 / ⋯ 菜单里。 */
  async function rowAction(label,rowText){
    const row=`[...(${page}).querySelectorAll('tbody tr')].find(row=>row.textContent.includes(${q(rowText)}))`;
    const inline=await evaluate(`(()=>{const row=${row};if(!row)throw Error('Missing row: '+${q(rowText)});const el=[...row.querySelectorAll('.row-action-chip,.row-action-link')].find(el=>el.getClientRects().length&&el.textContent.trim()===${q(label)});if(!el)return false;el.scrollIntoView({block:'center',behavior:'instant'});el.click();return true;})()`);
    if(inline)return;
    await evaluate(`(()=>{const row=${row};const more=[...row.querySelectorAll('button')].find(el=>el.getAttribute('aria-haspopup')==='menu');if(!more)throw Error('Missing row menu: '+${q(rowText)});more.click();})()`);
    await waitFor(`!!document.querySelector('.row-action-menu')`);
    await evaluate(`(()=>{const el=[...document.querySelectorAll('.row-action-menu button')].find(el=>el.textContent.trim().startsWith(${q(label)}));if(!el||el.disabled)throw Error('Missing row action: '+${q(label)});el.click();})()`);
  }
  async function clickModelAction(group,label){
    await evaluate(`(()=>{const button=[...${group}.querySelectorAll('button')].find(item=>item.textContent.trim()===${q(label)});if(!button||button.disabled)throw Error('Missing or disabled model action: '+${q(label)});button.scrollIntoView({block:'center',behavior:'instant'});button.focus();button.click();})()`);
  }
  async function field(label,value){
    await evaluate(`(()=>{const root=${dialog};const l=[...root.querySelectorAll('label')].find(l=>l.textContent.replace(/\\s*\\*$/,'').trim()===${q(label)});if(!l)throw Error('Missing field: '+${q(label)});const el=document.getElementById(l.htmlFor);const proto=el.tagName==='SELECT'?HTMLSelectElement.prototype:el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,${q(value)});el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));})()`);
  }
  async function multi(label,option){
    const id=await evaluate(`(()=>{const root=${dialog};const l=[...root.querySelectorAll('label')].find(l=>l.textContent.replace(/\\s*\\*$/,'').trim()===${q(label)});if(!l)throw Error('Missing multiselect: '+${q(label)});const el=document.getElementById(l.htmlFor);el.focus();el.click();return l.htmlFor;})()`);
    await waitFor(`!!document.getElementById(${q(id)})?.closest('.multi-select').querySelector('[role="listbox"]')`);
    await evaluate(`(()=>{const root=document.getElementById(${q(id)}).closest('.multi-select');const el=[...root.querySelectorAll('[role="option"]')].sort((a,b)=>a.textContent.length-b.textContent.length).find(el=>el.textContent.includes(${q(option)}));if(!el)throw Error('Missing option: '+${q(option)});el.click();})()`);
    await pressKey('Escape');
  }
  async function nav(label){
    await evaluate(`(()=>{const menu=document.querySelector('.v4-menu-button,.v3-menu-button');if(menu?.getClientRects().length)menu.click();const el=[...document.querySelectorAll('nav button')].find(el=>el.textContent.trim()===${q(label)});if(!el)throw Error('Missing navigation: '+${q(label)});el.click();})()`);
    await waitFor(`document.querySelector('h1')?.textContent===${q(label)}`);
  }
  async function save(label='继续'){
    if(await evaluate(`!!${dialog}?.querySelector('[aria-label="模型服务配置进度"]')`)){
      if(await evaluate(`${dialog}.querySelector('[aria-current="step"]').textContent.includes('服务连接')`))await click('选择模型','dialog');
      if(await evaluate(`${dialog}.querySelector('[aria-current="step"]').textContent.includes('选择模型')`))await configure();
      if(await evaluate(`${dialog}.querySelector('[aria-current="step"]').textContent.includes('配置与计价')`))await click('核对保存','dialog');
      await waitFor(`${dialog}?.querySelector('[aria-current="step"]')?.textContent.includes('核对保存')`);
      await click(label,'dialog');return;
    }
    await click(label,'dialog');
    await waitFor(`document.querySelectorAll('dialog[open]').length===2`);
    const confirm=await evaluate(`${dialog}.querySelector('.modal-footer button:last-child').textContent`);
    await click(confirm,'dialog');
  }
  async function state(){return evaluate(`fetch(${q(cp+'/api/v1/platform/state')},{credentials:'include'}).then(r=>r.json())`);}
  async function fixtureCommand(type,payload){
    const command={type,payload,idempotencyKey:randomUUID()};
    return evaluate(`(async()=>{const send=(path,data)=>fetch(${q(cp)}+path,{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:JSON.stringify(data)});const preview=await send('/api/v1/platform/preview',${q(command)});if(!preview.ok)return false;const receipt=await send('/api/v1/platform/commands',{...${q(command)},previewToken:(await preview.json()).previewToken});return receipt.ok;})()`);
  }
  async function configure(){
    const text=await evaluate(`[...(${dialog}).querySelectorAll('button.primary')].at(-1).textContent`);
    await click(text,'dialog');
  }
  async function selectModel(name){
    await evaluate(`(()=>{const el=[...(${dialog}).querySelectorAll('.split-row')].find(button=>button.textContent.includes(${q(name)}));if(!el)throw Error('Model queue item missing');el.click();})()`);
  }
  async function closed(){await waitFor(`!${dialog}`);}
  async function title(value){await waitFor(`(${dialog}?.getAttribute('aria-label')??${dialog}?.querySelector('h2')?.textContent)===${q(value)}`);}
  const value=label=>evaluate(`(()=>{const l=[...(${dialog}).querySelectorAll('label')].find(l=>l.textContent.replace(/\\s*\\*$/,'').trim()===${q(label)});return l?document.getElementById(l.htmlFor)?.value:null;})()`);
  const secret='ui-onboarding-local-fixture-only',authorized=[];
  const upstream=createServer(async(req,res)=>{
    try{
      if(req.headers.authorization!==`Bearer ${secret}`){res.writeHead(401,{'content-type':'application/json'});res.end('{"error":{"message":"local fixture requires managed credential"}}');return;}
      authorized.push(req.url);
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const response=await fetch(model+req.url,{method:req.method,headers:{'content-type':req.headers['content-type']??'application/json'},...(chunks.length?{body:Buffer.concat(chunks)}:{})});
      res.writeHead(response.status,{'content-type':response.headers.get('content-type')??'application/json'});res.end(await response.text());
    }catch{res.writeHead(502);res.end();}
  });
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
  const upstreamUrl=`http://127.0.0.1:${upstream.address().port}`;
  try{
  await cdp.send('Page.navigate',{url:web+'/?ui=beacon'});
  await waitFor(`document.documentElement.dataset.ui==='beacon'&&!!document.querySelector('#v4-sidebar')`);
  await nav('供应商');
  const builtin=`(${page}).querySelector('[aria-label="内置模板"]')`;
  const custom=`(${page}).querySelector('[aria-label="自定义供应商"]')`;
  check(await evaluate(`!!${builtin}?.querySelector('[aria-label="DeepSeek"] img')&&${custom}?.innerText.includes('还没有自定义供应商')`),'the unconfigured directory exposes both groups and shows a local brand logo');
  await evaluate(`(${page}).querySelector('.provider-directory-links a:last-child').focus()`);
  await pressKey('Enter');
  check(await evaluate(`document.activeElement===${custom}.querySelector('h3')`),'the source shortcut moves keyboard focus to the custom group');
  for(const [brand,id,url] of [
    ['智谱 GLM','zhipu','https://open.bigmodel.cn/api/paas/v4'],
    ['Kimi（月之暗面）','kimi','https://api.moonshot.cn/v1'],
  ]){
    await evaluate(`${builtin}.querySelector('button[aria-label='+CSS.escape(${q('接入服务 · '+brand)})+']').focus()`);
    await pressKey('Enter');await title('接入模型服务');
    check(await value('供应商')===id&&await value('服务地址')===url,`${brand} card opens the service form with the expected supplier and endpoint`);
    await click('取消','dialog');await closed();
  }
  await click('详情 ›','page','api.openai.com');
  const presetSection=`(${page}).querySelector('[aria-label="官方模型预设"]')`;
  await waitFor(`!!${presetSection}`);
  check(await evaluate(`${presetSection}.innerText.includes('gpt-5.4-mini')&&!${presetSection}.innerText.includes('glm-5')`),'official presets appear under their own supplier');
  check(!(await state()).definitions.some(item=>item.officialPresetId),'browsing presets does not register models');
  await screenshot('official-model-presets-1440.png');
  await setViewport(390,844);
  check(await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),'official preset table stays within the narrow page');
  await evaluate(`${presetSection}.scrollIntoView({block:'center',behavior:'instant'})`);
  await screenshot('official-model-presets-390.png');
  await setViewport(1440,1000);
  await click('按预设登记','page','GPT-5.4 mini');await title('创建模型定义');
  check(await value('对外模型标识')==='gpt-5.4-mini'&&await value('单次上下文 Token')==='400000'&&await value('厂商')==='OpenAI','preset fills the official identifier, context and brand');
  await field('对外模型标识','enterprise-mini');
  await save();await closed();
  const registered=(await state()).definitions.find(item=>item.modelId==='enterprise-mini');
  check(registered?.officialPresetId==='openai:gpt-5.4-mini','a registered alias keeps its official preset association in PostgreSQL');
  check(registered.referencePrices?.some(quote=>quote.providerId==='openai'&&quote.upstreamModel==='gpt-5.4-mini'&&quote.currency==='USD'),'preset registration stores the quote against the upstream ID');
  const registeredState=await state();
  check(!registeredState.services.some(service=>service.mappings.some(mapping=>mapping.definitionId===registered.id))&&!registeredState.pools.some(pool=>pool.entries.some(entry=>entry.definitionId===registered.id)),'registering a preset creates no service or pool mapping');
  await click('编辑登记','page','GPT-5.4 mini');await title('编辑模型定义');
  await field('显示名称','企业 Mini 模型');await multi('关联供应商','OpenAI 兼容服务');await save();await closed();
  check((await state()).definitions.some(item=>item.id===registered.id&&item.name==='企业 Mini 模型'&&item.officialPresetId===registered.officialPresetId),'editing a registered preset preserves its association');
  await click('接入此模型','page','GPT-5.4 mini');await title('接入模型服务');
  check(await value('供应商')==='openai','service onboarding opens with the registered supplier');
  await field('服务名称','接入表单检查');await field('身份验证方式','none');
  await click('选择模型','dialog');await configure();
  check(await value('上游标识')==='gpt-5.4-mini','service uses the official upstream ID instead of the public alias');
  check(await evaluate(`${dialog}.innerText.includes('官方参考价 · USD')&&${dialog}.innerText.includes('人民币 CNY')`),'USD reference is shown while editable prices start in CNY');
  await click('上一步','dialog');await click('上一步','dialog');
  await field('供应商','zhipu');await click('选择模型','dialog');
  check(await evaluate(`${dialog}.innerText.includes('当前供应商暂无关联模型')&&${dialog}.querySelector('button.primary').disabled`),'changing suppliers removes incompatible selections');
  await click('取消','dialog');await closed();
  await nav('模型登记');await screenshot('model-registration-1440.png');
  await click('手动新增模型');await title('创建模型定义');
  await field('显示名称','手动登记的新模型');await field('对外模型标识','manual-provider-model');await field('厂商','OpenAI');
  await multi('关联供应商','OpenAI');
  await click('官方参考价 · OpenAI','dialog');
  await field('维护官方参考价','yes');
  await field('参考价对应的上游模型 ID','manual-provider-model');
  await field('输入参考价','2');await field('输出参考价','8');await field('缓存命中输入参考价','0.5');
  await field('官方价格来源','https://example.com/reference-pricing');
  await field('参考价适用条件','高峰价。低峰另计。');
  await evaluate(`(()=>{const label=[...(${dialog}).querySelectorAll('label')].find(item=>item.textContent.includes('参考价核对日期'));document.getElementById(label.htmlFor).click();})()`);
  await click('今天','dialog');
  await save();await closed();
  check((await state()).definitions.some(item=>item.modelId==='manual-provider-model'&&item.vendor==='OpenAI'&&item.providerIds?.includes('openai')&&!item.officialPresetId),'operators can register and associate a new vendor model manually');
  await nav('供应商');
  if(!await evaluate(`!!${presetSection}`))await click('详情 ›','page','api.openai.com');
  await click('接入此模型','page','GPT-5.4 mini');await title('接入模型服务');
  const priceGroup=name=>`${dialog}.querySelector('.editor-price-column[aria-label='+CSS.escape(${q(name)})+']')`;
  const base=priceGroup('计费基准价'),cost=priceGroup('上游成本价');
  await field('服务名称','浏览器混合币种服务');await field('身份验证方式','none');
  await click('选择模型','dialog');await multi('提供的模型','手动登记的新模型');await configure();
  check(await evaluate(`${dialog}.querySelectorAll('.split-pane-list .split-row').length===2&&document.activeElement?.textContent==='配置与计价'`),'selection directly enters configuration and focuses the step');
  await selectModel('企业 Mini 模型');
  check(await evaluate(`${base}.innerText.includes('人民币 CNY')&&${cost}.innerText.includes('人民币 CNY')`),'both groups start in CNY');
  await clickModelAction(base,'用参考价填入基准价');
  check(await value('输入基准价（美元 / 百万 Token）')==='0.75'&&await value('输入成本价（元 / 百万 Token）')==='','USD fill preserves the original amount and changes only the baseline');
  check(await evaluate(`${base}.innerText.includes('已切换为美元 USD')&&${cost}.innerText.includes('人民币 CNY')`),'currency change is announced in the targeted column');
  await field('输入成本价（元 / 百万 Token）','0');
  await clickModelAction(cost,'按参考价填入成本');
  check(await value('输入成本价（元 / 百万 Token）')==='0','foreign cost replacement preserves an entered zero before confirmation');
  await clickModelAction(cost,'保留已填价格');
  await field('输出成本价（元 / 百万 Token）','2');await field('缓存输入成本价（元 / 百万 Token）','1');
  for(const width of [1440,390]){
    await setViewport(width,width===390?844:1000);
    await evaluate(`${base}.scrollIntoView({block:'start',behavior:'instant'})`);
    check(await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),`mixed-currency editor fits at ${width}`);
    await screenshot(`service-pricing-currency-${width}.png`);
  }
  await setViewport(1440,1000);
  await click('核对保存','dialog');
  await waitFor(`${dialog}.querySelector('[role="alert"]')?.textContent.includes('手动登记的新模型')`);
  check(await evaluate(`document.activeElement?.id&&document.querySelector('label[for='+CSS.escape(document.activeElement.id)+']')?.textContent.includes('成本价')`),'review focuses the next incomplete model field');
  await field('输入基准价（元 / 百万 Token）','0');
  await clickModelAction(base,'用参考价填入基准价');await clickModelAction(cost,'按参考价填入成本');
  check(await value('输入基准价（元 / 百万 Token）')==='0'&&await value('输出基准价（元 / 百万 Token）')==='8'&&await value('输出成本价（元 / 百万 Token）')==='8','same-currency fill respects a manually entered zero');
  await click('核对保存','dialog');
  await waitFor(`${dialog}.querySelector('[role="alert"]')?.textContent.includes('尚未设置美元结算汇率')`);
  await nav('企业设置');await click('设置美元结算汇率');await title('模型结算汇率');
  await field('1 美元折合人民币元','7.2');
  await click('继续','dialog');await title('核对企业设置');await click('确认保存设置','dialog');await closed();
  await evaluate(`[...document.querySelectorAll('nav button')].find(el=>el.textContent.trim()==='供应商').click()`);await title('接入模型服务');
  await selectModel('企业 Mini 模型');
  check(await value('输入基准价（美元 / 百万 Token）')==='0.75'&&await value('输入成本价（元 / 百万 Token）')==='0','setting an enterprise rate preserves the wizard and both groups');
  await click('核对保存','dialog');
  await waitFor(`${dialog}.querySelector('[aria-current="step"]')?.textContent.includes('核对保存')`);
  check(await evaluate(`${dialog}.innerText.includes('0.75 / 4.5 / 0.075 USD')&&${dialog}.innerText.includes('5.4 / 32.4 / 0.54 CNY')`),'signed review shows original USD and normalized CNY');
  await screenshot('service-pricing-review-1440.png');
  await click('保存模型服务','dialog');await title('验证模型服务连接');
  await click('退出接入','dialog');await closed();
  const mixed=(await state()).services.find(s=>s.name==='浏览器混合币种服务').mappings.find(mapping=>mapping.definitionId===registered.id);
  check(mixed.inputPrice===5.4&&mixed.costPrice.inputPrice===0&&mixed.originalPricing.baseline.amounts.inputPrice===0.75&&mixed.originalPricing.baseline.yuanPerDollar===7.2&&!mixed.originalPricing.cost,'PostgreSQL keeps original USD with its rate beside CNY settlement prices');
  if(await evaluate(`!!${presetSection}`))await click('← 返回供应商');
  await click('创建上游凭据');await title('创建上游凭据');
  await field('凭据名称','其他供应商的凭据');await field('供应商凭据值','unrelated-local-fixture');
  await save('保存上游凭据');await closed();
  await click('创建供应商');await title('创建供应商');
  await field('供应商名称','浏览器接入供应商');await field('默认服务地址',upstreamUrl);
  await save();await closed();
  const provider=(await state()).providers.find(p=>p.name==='浏览器接入供应商');
  check(!!provider,'supplier is created through the UI and persists in PostgreSQL');
  check(await evaluate(`!!${custom}?.querySelector('[aria-label="浏览器接入供应商"]')`),'created providers appear in the custom group');
  await click('详情 ›','page',provider.name);await waitFor(`(${page}).innerText.includes('接入类型与确认状态')`);
  await click('接入服务');await title('接入模型服务');
  await field('服务名称','浏览器完整接入服务');
  check(await value('服务地址')===upstreamUrl&&await value('供应商')===provider.id,'supplier row preselects the supplier and its default address');
  const authBlock=`(${dialog}).querySelector('section[aria-label="身份验证"]')`;
  check(await evaluate(`(()=>{const auth=${authBlock},model=(${dialog}).querySelector('.multi-select'),key=auth.querySelector('input[type="password"]');return !!key?.required&&!model;})()`),'the connection step shows the required masked key before model selection');
  await evaluate(`${authBlock}.querySelector('select').focus()`);
  await pressKey('Tab');
  check(await evaluate(`document.activeElement===${authBlock}.querySelector('input[type="password"]')`),'Tab moves directly from the authentication method to the key');
  await screenshot('service-inline-key-1440.png');
  await setViewport(390,844);
  await evaluate(`${authBlock}.scrollIntoView({block:'center',behavior:'instant'})`);
  check(await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),'inline key is accessible before model selection at 390');
  await screenshot('service-inline-key-390.png');
  await setViewport(1440,1000);
  await field('身份验证方式','none');
  check(await evaluate(`${authBlock}.querySelectorAll('input,select').length===1`),'no-credential mode only shows the authentication selector');
  check(await evaluate(`[...${authBlock}.querySelector('select').options].filter(option=>option.value).map(option=>option.value).join() === 'managed,inline,none'`),'new services expose only the three available authentication methods');
  await field('身份验证方式','inline');await field('供应商密钥','local-unsaved-key');
  await field('供应商','openai-compatible');
  check(await value('供应商密钥')==='','changing supplier clears the unsaved inline key');
  await field('供应商',provider.id);
  await field('身份验证方式','managed');
  check(await value('身份验证方式')==='managed','managed credential selection is available for onboarding');
  check(await evaluate(`!(${dialog}).innerText.includes('服务端环境变量名称')&&!(${dialog}).innerText.includes('其他供应商的凭据')`),'environment reference is hidden and unrelated credentials are filtered out');
  await click('新建上游凭据，完成后返回','dialog');await title('创建上游凭据');
  check(await value('所属供应商')===provider.id,'inline credential creation inherits the selected supplier');
  await pressKey('Escape');await title('接入模型服务');
  check(await value('服务名称')==='浏览器完整接入服务','cancelling inline credential creation restores the service draft');
  await click('新建上游凭据，完成后返回','dialog');await title('创建上游凭据');
  await field('凭据名称','闭环托管凭据');await field('供应商凭据值',secret);
  check(await evaluate(`(${dialog}).querySelector('input[autocomplete="new-password"]').type==='password'`),'supplier secret is masked by default');
  await save('保存上游凭据');await title('接入模型服务');
  const credential=(await state()).upstreamCredentials.find(c=>c.name==='闭环托管凭据');
  check(await value('托管上游凭据')===credential.id&&await value('服务名称')==='浏览器完整接入服务','saved credential is selected automatically while preserving service draft');
  await field('供应商','openai-compatible');
  check(await value('托管上游凭据')==='','switching suppliers clears a credential that belongs to the old supplier');
  await field('供应商',provider.id);await field('托管上游凭据',credential.id);
  await click('选择模型','dialog');
  check(await evaluate(`${dialog}.querySelector('button.primary').disabled`),'empty selection cannot advance into model configuration');
  await click('新建模型定义，完成后返回','dialog');await title('创建模型定义');
  await field('显示名称','浏览器闭环模型');await field('对外模型标识','ui-onboarding-model');
  await save();await title('接入模型服务');
  check(await evaluate(`(${dialog}).querySelector('.multi-select-trigger')?.innerText.includes('浏览器闭环模型')`),'new model is automatically selected when returning to the service draft');
  await configure();await field('上游标识','test-model');
  for(const [kind,price] of [['输入','2'],['输出','3'],['缓存输入','0.5']])await field(`${kind}基准价（元 / 百万 Token）`,price);
  await click('核对保存','dialog');
  check(await evaluate(`(()=>{const root=${dialog};const costs=[...root.querySelectorAll('label')].filter(l=>l.textContent.includes('成本价（元 / 百万 Token）')).map(l=>document.getElementById(l.htmlFor));return costs.length===3&&costs.every(el=>el.required&&el.validity.valueMissing)&&costs.includes(document.activeElement)&&!document.querySelector('dialog[open]');})()`),'empty upstream costs block review and focus the required cost field');
  for(const [kind,price] of [['输入','1'],['输出','2'],['缓存输入','0']])await field(`${kind}成本价（元 / 百万 Token）`,price);
  await screenshot('service-editor-1440.png');
  await save('保存模型服务');
  await title('验证模型服务连接');
  const snapshot=await state(),service=snapshot.services.find(s=>s.name==='浏览器完整接入服务');
  check(service.credentialId===credential.id&&service.credentialRef===null&&service.verification==='unverified','saving stays in onboarding with only the selected credential and a pending connection');
  check(!JSON.stringify(snapshot).includes(secret),'workspace snapshots never reveal the managed credential secret');
  const pendingPool={type:'save.pool',payload:{name:'待验证来源不能入池',entries:[{serviceId:service.id,definitionId:service.mappings[0].definitionId,open:false}]},idempotencyKey:randomUUID()};
  check(await evaluate(`fetch(${q(cp+'/api/v1/platform/preview')},{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:${q(JSON.stringify(pendingPool))}}).then(r=>r.status)`)===409,'the API rejects a pending source even when it would be closed');
  for(const width of [1440,390]){
    await setViewport(width,width===390?844:1000);
    check(await evaluate(`document.documentElement.scrollWidth<=document.documentElement.clientWidth&&${dialog}.scrollWidth<=${dialog}.clientWidth`),`required verification fits at ${width}`);
    await screenshot(`service-required-verification-${width}.png`);
  }
  await setViewport(1440,1000);
  await waitFor(`document.activeElement?.textContent==='验证模型服务连接'`);
  await pressKey('Tab');await pressKey('Tab');await pressKey('Tab');
  check(await evaluate(`document.activeElement?.textContent==='验证连接'`),'keyboard reaches the required verification action from the step heading');
  await pressKey('Enter');await closed();
  check((await state()).services.find(s=>s.id===service.id).verification==='passed','top-level onboarding completes after successful verification');
  await nav('模型服务');
  // An authentication failure must preserve the service and allow correction.
  await rowAction('编辑服务与价格',service.name);await title('编辑模型服务');
  await field('身份验证方式','none');await save('保存模型服务');await title('验证模型服务连接');
  await click('验证连接','dialog');await waitFor(`!!${dialog}?.querySelector('[role="alert"]')`,25000);
  check((await state()).services.find(s=>s.id===service.id).verification==='failed','a failed verification retains the same service and keeps the current task open');
  await click('修改服务配置','dialog');await title('编辑模型服务');
  await field('身份验证方式','managed');await field('托管上游凭据',credential.id);
  await save('保存模型服务');await title('验证模型服务连接');await click('验证连接','dialog');await closed();
  await waitFor(`fetch(${q(cp+'/api/v1/platform/state')},{credentials:'include'}).then(r=>r.json()).then(s=>s.services.find(v=>v.id===${q(service.id)}).verification==='passed')`,25000);
  check(authorized.length>=3,'connection verification authenticates to the local upstream with the managed credential');
  await waitFor(`[...(${page}).querySelectorAll('tbody tr')].some(row=>row.textContent.includes(${q(service.name)})&&[...row.querySelectorAll('button')].some(button=>button.getAttribute('aria-haspopup')==='menu'))`);
  await rowAction('验证记录',service.name);await title('连接验证记录');
  check(await evaluate(`(${dialog}).querySelectorAll('tbody tr').length>=2`),'verification history contains both failed and successful runs');
  await pressKey('Escape');await closed();
  await nav('模型池');await click('创建模型池');await title('创建模型池');
  await field('模型池名称','浏览器闭环模型池');await multi('纳入的模型服务',service.name);
  check(await value(`${service.name} · 浏览器闭环模型`)==='yes','the newly verified source defaults to open in the model pool');
  await click('下一步：选择路由策略','dialog');
  const radios=`${dialog}.querySelectorAll('[role="radiogroup"] input[type="radio"]')`;
  check(await evaluate(`${radios}.length===6&&${dialog}.querySelector('button.primary').disabled`),'the dedicated strategy step presents six cards and requires an explicit choice');
  await evaluate(`${radios}[0].focus()`);await pressKey('Space');await pressKey('ArrowDown');
  await waitFor(`${radios}[1].checked`);
  check(await evaluate(`${dialog}.querySelector('[aria-label="策略说明"]').innerText.includes('实际比例')&&${dialog}.innerText.includes('配置来源权重')`),'keyboard selection changes the explanation and opens the weight controls');
  await field(`${service.name} · 分流权重`,'3');
  for(const width of [1440,390]){
    await setViewport(width,width===390?844:1000);
    check(await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),`route strategy cards fit at ${width}`);
    await screenshot(`pool-routing-strategy-${width}.png`);
  }
  await setViewport(1440,1000);
  await click('上一步','dialog');
  check(await value('模型池名称')==='浏览器闭环模型池','going back to sources preserves the pool draft');
  await click('下一步：选择路由策略','dialog');
  check(await value(`${service.name} · 分流权重`)==='3'&&await evaluate(`${radios}[1].checked`),'returning to the strategy step preserves the choice and its weight');
  await click('下一步：核对并创建','dialog');
  await waitFor(`${dialog}.querySelector('[aria-current="step"]')?.textContent.includes('核对并创建')`);
  check(await evaluate(`${dialog}.innerText.includes('1 / 1')&&!document.querySelector('dialog[open]')`),'review keeps the opened source and stays on the page');
  await screenshot('pool-creation-review-1440.png');
  await waitFor(`${dialog}.querySelector('button.primary')?.textContent==='创建模型池'`);
  await click('创建模型池','dialog');await closed();
  const pool=(await state()).pools.find(p=>p.name==='浏览器闭环模型池');
  check(pool.routing.strategy==='weighted'&&pool.entries.some(e=>e.serviceId===service.id&&e.open&&e.weight===3),'the saved pool retains the strategy, weight and explicit opening');
  await nav('开通方案');await click('新建方案');await title('创建个人开通方案');
  await field('方案名称','浏览器闭环开通方案');await field('模型池',pool.id);await field('每次发放金额（CNY）','20');
  await save('保存开通方案');await closed();await nav('为人员开通');
  await choosePerson({evaluate,waitFor},'选择开通人员',{directoryId:'web-employee'});
  await click('下一步：选择方案（1 人）');
  await evaluate(`[...document.querySelectorAll('.plan-choice')].find(el=>el.textContent.includes('浏览器闭环开通方案')).querySelector('input').click()`);
  await click('预览名单与金额');await waitFor(`!!document.querySelector('dialog[open]')`);await click('确认执行','dialog');await closed();
  await waitFor(`(${page}).innerText.includes('下一步：让同事登录后选择')`);
  check((await state()).entitlements.some(e=>e.memberId===seeded.employeeId&&e.planSnapshot.name==='浏览器闭环开通方案'),'onboarding grants the new pool entitlement to the selected employee');
  await screenshot('employee-onboarding-receipt-1440.png');
  // Nested pool -> service creation must retain its existing verify-and-return path.
  await nav('模型池');await click('创建模型池');await field('模型池名称','应保留的父表单草稿');
  await click('新建模型服务并验证，完成后返回','dialog');await title('接入模型服务');
  await field('服务名称','嵌套补充服务');await field('供应商',provider.id);await field('服务地址',model);await field('身份验证方式','none');
  await click('选择模型','dialog');await multi('提供的模型','浏览器闭环模型');await configure();await field('上游标识','test-model');
  for(const kind of ['输入','输出','缓存输入'])await field(`${kind}成本价（元 / 百万 Token）`,'0');
  await save('保存模型服务');await title('验证模型服务连接');
  await click('验证连接','dialog');await title('创建模型池');
  check(await value('模型池名称')==='应保留的父表单草稿'&&await evaluate(`(${dialog}).querySelector('.multi-select-trigger').innerText.includes('嵌套补充服务')`),'nested service verification restores and fills the parent pool without losing its draft');
  await evaluate(`${dialog}.querySelector('[data-editor-field="serviceIds"] .multi-select-trigger').click()`);
  await waitFor(`!!${dialog}.querySelector('[data-editor-field="serviceIds"] [role="listbox"]')`);
  check(await evaluate(`![...${dialog}.querySelectorAll('[data-editor-field="serviceIds"] [role="option"]')].some(option=>option.textContent.includes('浏览器混合币种服务'))`),'the abandoned pending service is absent from the parent selection');
  await pressKey('Escape');
  await click('取消','dialog');await closed();
  for(const mode of ['beacon','azure','sidebar','next','classic']){
    await cdp.send('Page.navigate',{url:web+'/?ui='+mode});await waitFor(`!!document.querySelector('h1')`);
    for(const width of [1440,390]){
      await setViewport(width,width===390?844:1000);await nav('供应商');
      check(await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),`${mode} ${width}: supplier page has no horizontal overflow`);
      if(mode==='beacon'){
        await screenshot(`providers-${width}.png`);
        if(width===390){
          await evaluate(`${custom}.scrollIntoView({block:'center',behavior:'instant'})`);
          await screenshot('providers-custom-390.png');
        }
      }
      await click('详情 ›','page',provider.name);await waitFor(`(${page}).innerText.includes('接入类型与确认状态')`);
      check(await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),`${mode} ${width}: supplier detail has no horizontal overflow`);
      if(mode==='beacon')await screenshot(`provider-detail-${width}.png`);
      await rowAction('编辑服务',service.name);await title('编辑模型服务');
      check(await value('托管上游凭据')===credential.id,`${mode} ${width}: existing service restores its authentication selection`);
      check(await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),`${mode} ${width}: service editor has no horizontal overflow`);
      if(mode==='beacon')await screenshot(`service-editor-${width}.png`);
      await waitFor(`document.activeElement?.textContent==='服务连接'`);
      check(true,`${mode} ${width}: opening the editor focuses the step heading`);
      await click('取消','dialog');await closed();
    }
  }
  await setViewport(1440,1000);
  const legacyName='历史凭据接入验收';
  check(await fixtureCommand('save.service',{...service,id:undefined,name:legacyName,active:false,credentialId:null,credentialRef:'UPSTREAM_BROWSER_LEGACY'}),'the isolated fixture can load a legacy credential reference');
  await nav('模型服务');
  await evaluate(`[...document.querySelectorAll('.heading button')].find(button=>button.textContent==='刷新数据').click()`);
  await waitFor(`(${page}).innerText.includes(${q(legacyName)})`);
  await rowAction('编辑服务与价格',legacyName);await title('编辑模型服务');
  check(await value('身份验证方式')==='keep'&&await value('服务端环境变量名称')===null,'legacy services can retain the original reference without a variable name editor');
  await field('服务名称',legacyName+'更新');await save('保存模型服务');await title('验证模型服务连接');await click('退出接入','dialog');await closed();
  check((await state()).services.find(item=>item.name===legacyName+'更新')?.credentialRef==='UPSTREAM_BROWSER_LEGACY','saving an unrelated change preserves the legacy credential reference');
  for(const [directoryRow,presetRow,providerId,publicId] of [
    ['api.deepseek.com','DeepSeek V4 Pro','deepseek','deepseek-v4-pro'],
    ['qianfan.bj.baidubce.com','千帆 DeepSeek V4 Pro','baidu','baidu/deepseek-v4-pro'],
  ]){
    await nav('供应商');await click('详情 ›','page',directoryRow);
    const row=`[...${presetSection}.querySelectorAll('tbody tr')].find(item=>item.querySelector('strong')?.textContent===${q(presetRow)})`;
    await waitFor(`!!${row}`);
    if(providerId==='baidu'){
      await screenshot('domestic-model-presets-1440.png');
      await setViewport(390,844);
      check(await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'),'domestic presets fit a narrow screen');
      await evaluate(`${presetSection}.scrollIntoView({block:'center',behavior:'instant'})`);
      await screenshot('domestic-model-presets-390.png');
      await setViewport(1440,1000);
    }
    await clickModelAction(row,'按预设登记');await title('创建模型定义');
    check(await value('对外模型标识')===publicId,`${providerId} suggests an available public model ID`);
    await save();await closed();
    check((await state()).definitions.some(item=>item.modelId===publicId&&item.officialPresetId===`${providerId}:deepseek-v4-pro`&&item.providerIds?.includes(providerId)),`${providerId} persists its own preset association for the shared upstream ID`);
    await clickModelAction(row,'接入此模型');await title('接入模型服务');
    check(await value('供应商')===providerId,`${providerId} opens its own service configuration`);
    await field('服务名称','同名预设检查');await field('身份验证方式','none');
    await click('选择模型','dialog');await configure();
    check(await value('上游标识')==='deepseek-v4-pro',`${providerId} uses the official upstream ID`);
    await click('取消','dialog');await closed();
    await click('← 返回供应商');
  }
  const logout=()=>evaluate(`(document.querySelector('button[aria-label="退出登录"]')??[...document.querySelectorAll('button')].find(el=>el.textContent==='退出登录')).click()`);
  const auditor={directoryId:'web-provider-auditor',name:'供应商只读验收',password:'Provider-audit-local-2026!',organizationId:'department-engineering',roles:['auditor']};
  check(await fixtureCommand('save.member',auditor),'the browser fixture has a read-only supplier account');
  await logout();
  await waitFor(`!!document.querySelector('input[autocomplete="username"]')`);
  await cdp.send('Page.navigate',{url:web+'/?ui=beacon'});
  await login(auditor.directoryId,auditor.password);await nav('供应商');
  check(await evaluate(`${builtin}.querySelectorAll('.provider-card button.ghost:not(:disabled)').length===0&&${custom}.querySelector('button.ghost')?.disabled`),'read-only operators can browse both groups and cannot connect a service');
  await click('详情 ›','page',provider.name);await waitFor(`(${page}).innerText.includes('接入类型与确认状态')`);
  check(true,'read-only operators can open supplier details');
  await logout();
  await login('web-employee',seeded.employeePassword);
  await evaluate(`[...document.querySelectorAll('.personal-header nav button')].find(el=>el.textContent.includes('在线使用')).click()`);
  await waitFor(`!!document.querySelector('textarea[placeholder]')`);
  await evaluate(`(()=>{const root=${page},el=[...root.querySelectorAll('select')].find(el=>[...el.options].some(o=>o.value==='ui-onboarding-model'));Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,'ui-onboarding-model');el.dispatchEvent(new Event('change',{bubbles:true}));const input=root.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'provider onboarding browser end to end');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await waitFor(`[...(${page}).querySelectorAll('button')].some(el=>el.textContent==='发送'&&!el.disabled)`);
  await click('发送');await waitFor(`(${page}).querySelector('.console-bubble.is-assistant p')?.textContent.trim().length>3&&![...(${page}).querySelectorAll('button')].some(el=>el.textContent==='取消请求')`,25000);
  check(authorized.some(path=>path.includes('chat/completions')),'employee online use sends an actual authenticated request through the newly onboarded service');
  await screenshot('employee-online-1440.png');
  await evaluate(`[...document.querySelectorAll('.personal-header nav button')].find(el=>el.textContent.includes('调用记录')).click()`);
  await waitFor(`[...(${page}).querySelectorAll('tbody tr')].some(row=>row.innerText.includes('浏览器闭环模型')&&row.innerText.includes('已结算'))`);
  const calls=await evaluate(`fetch(${q(cp+'/api/v1/platform/calls/query')},{method:'POST',credentials:'include',headers:{'content-type':'application/json'},body:'{}'}).then(r=>r.json())`);
  const call=calls.items.find(call=>call.modelId==='ui-onboarding-model');
  check(call?.billableState==='confirmed'&&call.actualAmount>0&&call.admission.route.serviceId===service.id,'employee call log persists the new service route and actual positive settled cost');
  await screenshot('employee-calls-1440.png');
  await evaluate(`(()=>{const more=document.querySelector('.personal-more');if(more)more.open=true;[...document.querySelectorAll('.personal-header nav button')].find(el=>el.textContent.includes('密钥')).click();})()`);
  await waitFor(`document.querySelector('h1')?.textContent==='密钥与接入'`);
  await click('签发密钥');await title('签发用途密钥');await field('密钥名称','闭环工具接入密钥');
  await save();await title('请保存完整密钥');
  const issued=await evaluate(`document.getElementById('issued-api-key').textContent`);
  check(!!issued&&await evaluate(`document.getElementById('issued-api-key').tagName==='PRE'&&!document.querySelector('dialog[open]').innerText.includes('Octop')`),'the new key is directly visible in the issuance receipt without an Octop entry');
  await click('我已保存，查看接入指引','dialog');await title('编程工具接入');await pressKey('Escape');await closed();
  const keyResponse=await fetch(gateway+'/v1/chat/completions',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+issued},body:JSON.stringify({model:'ui-onboarding-model',messages:[{role:'user',content:'UI issued key local fixture'}],max_tokens:8})});
  check(keyResponse.status===200,'API key issued in the UI performs an actual authorized gateway call');await keyResponse.text();
  await rowAction('停用','闭环工具接入密钥');await title('调整密钥状态');await field('处理原因','浏览器闭环验证停用');await save();await closed();
  const disabledResponse=await fetch(gateway+'/v1/chat/completions',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+issued},body:JSON.stringify({model:'ui-onboarding-model',messages:[{role:'user',content:'disabled key must be rejected'}],max_tokens:8})});
  check(disabledResponse.status===401||disabledResponse.status===403,'disabling the same key in the UI immediately blocks new calls');await disabledResponse.text();
  check(cdp.runtimeErrors.length===0,`complete onboarding workflow has no uncaught browser exceptions: ${cdp.runtimeErrors.join(' | ')}`);
  }finally{await new Promise(resolve=>upstream.close(resolve));}
}
