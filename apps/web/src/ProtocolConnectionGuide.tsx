import {Field,Tabs} from './components';
import {gatewayBaseUrl,openAiBaseUrl} from './client';

const chatEndpoint=openAiBaseUrl+'/chat/completions';
const protocols=[
  {label:'Chat Completions',path:'/chat/completions'},
  {label:'OpenAI Responses',path:'/responses'},
  {label:'Anthropic Messages',path:'/messages'},
] as const;
const tools=['Claude Code','Codex CLI','WorkBuddy','DeepSeek Harness'];
const quote=(value:string)=>"'"+value.replace(/'/g, "'\\''")+"'";

function requestExamples(path:typeof protocols[number]['path'],model:string){
  const endpoint=openAiBaseUrl+path;
  const messages=path==='/messages';
  const payload=path==='/responses'
    ?{model,input:'你好',max_output_tokens:32,store:false}
    :{model,messages:[{role:'user',content:'你好'}],max_tokens:32};
  const pythonHeaders=messages
    ?['    "x-api-key": os.environ["AI_API_KEY"],','    "anthropic-version": "2023-06-01",']
    :['    "Authorization": "Bearer " + os.environ["AI_API_KEY"],'];
  const curlHeaders=messages
    ?['  -H "x-api-key: $AI_API_KEY"',"  -H 'anthropic-version: 2023-06-01'"]
    :['  -H "Authorization: Bearer $AI_API_KEY"'];
  return {
    python:['import json','import os','from urllib.request import Request, urlopen','',
      'headers = {','    "Content-Type": "application/json",',...pythonHeaders,'}',
      'body = json.dumps({',
      ...Object.entries(payload).map(([key,value])=>'    '+JSON.stringify(key)+': '+(value===false?'False':JSON.stringify(value))+','),
      '}).encode("utf-8")','',
      'request = Request(','    '+JSON.stringify(endpoint)+',','    data=body, headers=headers, method="POST",',')',
      'with urlopen(request, timeout=60) as response:','    print(response.read().decode("utf-8"))'].join('\n'),
    curl:"printf '%s' "+quote(JSON.stringify(payload))+' |\n'+
      ['curl -sS -X POST '+quote(endpoint),...curlHeaders,
        "  -H 'Content-Type: application/json'",'  --data-binary @-'].join(' \\\n'),
  };
}

export function ProtocolConnectionGuide({models,selected,onSelect}:{models:{modelId:string;name:string}[];selected:string;onSelect:(value:string)=>void}){
  const ready=models.some(model=>model.modelId===selected);
  const model=ready?selected:'<本密钥可用的模型 ID>';
  const claude=['$env:ANTHROPIC_BASE_URL = '+JSON.stringify(gatewayBaseUrl),
    '$env:ANTHROPIC_AUTH_TOKEN = $env:AI_API_KEY',
    'claude --model '+("'"+model.replace(/'/g,"''")+"'")].join('\n');
  const codex=['model = '+JSON.stringify(model),'model_provider = "signal_atlas"','',
    '[model_providers.signal_atlas]','name = "Signal Atlas"','base_url = '+JSON.stringify(openAiBaseUrl),
    'env_key = "AI_API_KEY"','wire_api = "responses"'].join('\n');
  return <section aria-label="编程工具和 API 接入指引">
    <h3>工具配置</h3>
    <p>选择密钥范围内的对话模型，下面的地址和模型 ID 可直接用于配置。若工具运行在另一台电脑，请使用该电脑能访问的平台网关地址。</p>
    {models.length>0?<Field spec={{key:'connection-model',label:'本密钥可用的对话模型',type:'select',options:models.map(m=>({value:m.modelId,label:m.name+' · '+m.modelId}))}} value={selected} onChange={v=>onSelect(String(v))}/>
      :<p className="notice warning">这把密钥当前没有可用于这些示例的对话模型。请联系运营检查用途和开放范围。</p>}
    <Tabs labels={tools}>
      <section aria-label="Claude Code 配置">
        <p>使用本地 Claude Code CLI。先把平台密钥存入当前终端的 <code>AI_API_KEY</code>，再在同一 PowerShell 窗口运行下方命令。</p>
        <pre className="code-example">{claude}</pre>
        <p className="secondary">网关地址填根地址，客户端会追加 <code>/v1/messages</code>。编程任务优先选支持原生 Anthropic Messages 和工具调用的模型。</p>
        <p><a href="https://code.claude.com/docs/en/env-vars" target="_blank" rel="noreferrer">Claude Code 官方配置文档</a></p>
      </section>
      <section aria-label="Codex CLI 配置">
        <p>把以下配置合并到 <code>~/.codex/config.toml</code>。前两项放在配置文件顶层。设置当前终端的 <code>AI_API_KEY</code> 后，从该终端启动 <code>codex</code>。</p>
        <pre className="code-example">{codex}</pre>
        <p className="secondary">Codex CLI 使用 Responses 协议。编程任务优先选支持原生 Responses 和工具调用的模型。</p>
        <p><a href="https://learn.chatgpt.com/docs/config-file/config-reference" target="_blank" rel="noreferrer">Codex 官方配置文档</a></p>
      </section>
      <section aria-label="WorkBuddy 配置">
        <p>打开「设置 → 模型 → 自定义模型 → 添加模型」，提供商选「自定义 / Custom」。</p>
        <dl className="detail-list"><div><dt>接口地址</dt><dd><code>{chatEndpoint}</code></dd></div>
          <div><dt>API Key</dt><dd>平台签发的完整密钥</dd></div><div><dt>模型名称</dt><dd><code>{model}</code></dd></div></dl>
        <p>保存后，在对话的模型选择器中选中刚添加的模型。</p>
        <p><a href="https://cloud.tencent.com/document/product/1829/135988" target="_blank" rel="noreferrer">腾讯云 WorkBuddy 接入文档</a></p>
      </section>
      <section aria-label="DeepSeek Harness 配置">
        <p>在 Web 界面的「设置 → 模型与提供方」添加「自定义模型 API」。</p>
        <dl className="detail-list"><div><dt>Provider ID</dt><dd><code>signal-atlas</code></dd></div>
          <div><dt>API 协议</dt><dd>OpenAI Chat Completions</dd></div><div><dt>基础 URL</dt><dd><code>{openAiBaseUrl}</code></dd></div>
          <div><dt>API Key</dt><dd>平台签发的完整密钥</dd></div><div><dt>模型 ID</dt><dd><code>{model}</code></dd></div></dl>
        <p>添加模型并保存提供方，然后在新会话中选择该模型。</p>
        <p><a href="https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/providers.zh.md" target="_blank" rel="noreferrer">DeepSeek Harness 官方接入文档</a></p>
      </section>
    </Tabs>
    <details className="disclosure">
      <summary>在终端设置 AI_API_KEY</summary>
      <p>在即将运行工具的终端设置。按提示粘贴签发时保存的密钥。</p>
      <p>PowerShell 7+</p>
      <pre className="code-example">{'$env:AI_API_KEY = Read-Host "平台密钥" -MaskInput'}</pre>
      <p>Bash（包括 Git Bash 和 WSL）</p>
      <pre className="code-example">{'read -rsp "平台密钥: " AI_API_KEY; echo\nexport AI_API_KEY'}</pre>
    </details>
    <h3>Python 和 curl 调用示例</h3>
    <p>两种示例都读取当前终端的 <code>AI_API_KEY</code>。Python 示例只需 Python 3，curl 示例使用 Bash。</p>
    {ready&&<Tabs labels={protocols.map(protocol=>protocol.label)}>{protocols.map(protocol=>{
      const examples=requestExamples(protocol.path,selected);
      return <section key={protocol.path} aria-label={protocol.label+' 调用示例'}>
        <h4>Python</h4><pre className="code-example">{examples.python}</pre>
        <h4>curl</h4><pre className="code-example">{examples.curl}</pre>
      </section>;
    })}</Tabs>}
  </section>;
}
