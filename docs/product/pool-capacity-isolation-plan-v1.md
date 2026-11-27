# 模型池容量隔离与突发借用方案 v1

> 状态：**P0（显式共享容量上限）可实施；P1（池间调度）缓行，待 §12 两个问题定稿。**
> 修订记录 2026-11-27：按评审修订——保留优先口径、逐指标 `used+need` 判定、`burst`/`shared` 同受保留约束、隔离作用域改为「池 × 共享容量」、校验前移到预览、补 `Retry-After`、兄弟用量读取受共享容量锁保护（删除"近似"表述）。
> 关联：`docs/product/token-operations-product-concept-v1.2.md`、`docs/product/operator-onboarding-ui-checklist-v0.10.md`、`docs/product/ui-component-contract-v1.md`。

## 1. 问题

多个模型池共享同一条真实上游线路（同一服务、同一凭据、同一份 provider 配额）后，池之间没有隔离手段：

> 「测试池」和「生成池」都接入 `deepseek-flash`，同一份 100 RPM。测试池把容量吃满，生成池被拒或排队。

静态占比或静态阈值无法解决：闲时浪费、忙时全拒、改阈值跟不上动态用量。

## 2. 设计原则

**静态参数只表达"保证"和"硬上限"；动态部分由"保留 + 剩余争用"自动完成，不靠人工调参。**

| 概念 | 表达什么 | 参数性格 |
|---|---|---|
| **硬上限 cap** | 这一层最多能吃多少 | 静态，已有（`limits.rpm/tpm/concurrency`） |
| **保证 guarantee** | 这一池最少能拿到多少 | 静态、慢变（季度级决策） |
| **剩余争用 R** | `cap − Σ保证`，无保证/超保证流量在此争用 | 由配置算出，非人工阈值 |
| **让路** | 谁能进 R，按 tier 决定 | 无需调参 |

### 2.1 保留优先（reserve-first），不是"空闲即借"

分钟窗口计量下，**已计入窗口的用量不可回收**。因此保证必须在窗口开始时**立即冻结**，不能等"空闲才借"：

```
cap = 100，prod 保证 60，test 保证 10
R   = 100 − 60 − 10 = 30

test 独跑上限 = 10（保证）+ 30（争用）= 40
prod 独跑上限 = 60（保证）+ 30（争用）= 90
```

如果允许 test 先跑满 100，prod 在同一分钟内就永远拿不到 60——拒绝 test 的后续请求也无法收回已消费的量。

**若业务确实要求"测试池闲时跑满 100"**，那是另一种语义（`lend`：闲时出借），必须同时定义**生产池恢复保证的时限**（例如下一个窗口边界恢复，或等待在途请求释放后抢占）。这是 P1 的必答项之一，见 §12。

对照成熟实现：Linux `tc` HTB 的 `rate`/`ceil`/`prio`、Kubernetes `requests`/`limits`/`PriorityClass`、Envoy priority levels + Overload Manager、Azure OpenAI PTU + spillover，是同一机制的不同语言。**HTB 能"借"是因为它按瞬时速率计量且可抢占；分钟窗口计数不具备这个能力，这是本方案与 HTB 的关键差异。**

## 3. 契约变更

### 3.1 P0 · 共享容量成为有主对象（现在做）

今天 `sharedCapacityId` 是服务上的**自由文本**（`editors.ts:259`），容量行 `add('shared', id, id, undefined, …)`（`capacity.ts:13`）用 id 当名称、`limits` 为 `undefined` 只能继承企业默认，准入也是 `append('shared:'+id, undefined)`（`admission.ts:124`）。共享容量实际上无法拥有自己的上限。

```ts
// packages/contracts/src/platform.ts
export interface SharedCapacity {
  id: string;
  name: string;
  /** 该共享成本源的可用总量；缺省 inherit = 继承企业默认（与今天一致） */
  limits: UsageLimits;
  active: boolean;
}
export interface WorkspaceState {
  // …既有
  sharedCapacities?: SharedCapacity[];
}
```

- `PlatformCommand.type` 是 `string`（`platform.ts:176`），新增 `save.shared-capacity` 不需要改联合类型。
- `ModelService.sharedCapacityId` 保持 `string | null`，语义改为"引用已登记对象 id"；**未登记的历史标识继续按"继承企业默认"运行**，零迁移。

### 3.2 P1 · 池的保证与层级（缓行）

```ts
export interface ModelPool {
  // …既有
  limits: UsageLimits;                 // 保持不变：池的硬上限
  capacity?: {
    guarantee?: UsageLimits;           // rpm / tpm / concurrency 子集
    tier?: 'reserved' | 'burst' | 'shared';  // shared 缺省；缺省 = 行为与今天一致
  };
}
```

### 3.3 P1 · 准入作用域

```ts
export interface AdmissionScope {
  id: string; rpm?: number; tpm?: number; concurrency?: number;
  kind?: 'subject' | 'purpose' | 'pool' | 'service' | 'service-model' | 'shared' | 'capacity-pool';
  guarantee?: { rpm?: number; tpm?: number; concurrency?: number };
}
```

**隔离作用域必须是「池 × 成本源」，不能只用池。** 今天 `append('pool:'+pool.id)` 是跨全部来源的单一计数；若用它判定保证，池在**其它来源**上的用量会吃掉它在当前来源应保留的份额。因此增加复合作用域：

```
capacityKey = service.sharedCapacityId ? `shared:${id}` : `service:${serviceId}`
复合作用域 id = `capacity-pool:${capacityKey}:${poolId}`
```

### 3.4 观测字段

P0：`CapacityRow` 的 `shared` 行补 `name`、`configured`（是否已登记）与上限来源（"共享容量配置" / "企业默认"）。
P1：`CapacityRow` 补 `guarantee`、`tier`、`borrowed`。

## 4. P0 设计（已实施）

目标：**让共享容量拥有显式总量，贯通配置 → 准入 → 容量页 → 预览校验。不引入池间调度**（保证份额与争用规则留待 P1）。

### 4.1 行为边界（P0 明确承诺）

| 状态 | 生效上限 | 说明 |
|---|---|---|
| 未登记（历史自由标识） | 企业默认 | 与今天逐字一致，零迁移 |
| 已登记 `limits.mode=inherit` | 企业默认 | 显式选择继承 |
| 已登记但**已停用** | 企业默认 | 保组、保名、保引用、保计数，可重新启用 |
| 已登记 `mode=custom` | 显式值 | **对该组后续准入生效，可以改变放行/拒绝结果** |
| 已登记 `mode=none` | 本级不额外限制 | 共享作用域不再计数拒绝，其他边界仍生效 |

三条必须记住的语义：

1. **P0 会改变准入结论**，但只通过"该组的显式上限"这一条路径；它不引入任何池间保留或争用。
2. **首期只提供停用，不提供删除**：删除命令留出 P0。停用不删除对象、不清计数、不改服务引用。
3. **换组不迁移已预占**：写入时的作用域是快照，历史预占留在原分组作用域结算；`save.service` 预览明确写出这一点。

### 4.2 改动落点

| 层 | 改动 | 文件 |
|---|---|---|
| 契约 | `SharedCapacity {id,name,limits,active}`；`WorkspaceState.sharedCapacities?`；`PlatformSnapshot.sharedCapacities` | `packages/contracts/src/platform.ts` |
| 解析器（唯一真相） | `sharedCapacityLimits()` / `sharedCapacityGroups()`：未登记、停用、inherit 一律回落企业默认 | `packages/contracts/src/capacity.ts` |
| 准入策略投影 | `POLICY_FIELDS` 加入 `sharedCapacities`，PostgreSQL 准入投影带上该字段 | `store/admission-policy-lock.ts` |
| 准入 | `append('shared:'+id, sharedCapacityLimits(state.sharedCapacities,id))` | `store/admission.ts:124` |
| 容量页数据 | 共享行名称/上限/继承态来自同一解析器 | `platform/capacity.ts:13` |
| 命令 | `save.shared-capacity`：按原 ID 补登记（`identifier`）、重名 409、只可停用 | `platform/resource-actions.ts` |
| 权限 | `models.write`（与 `save.pool` 同级） | `platform/command-authorization.ts` |
| 工作区响应 | `sharedCapacities: admin ? s.sharedCapacities : []` | `platform/platform.service.ts` |
| 预览校验 | 新登记/调整：标识、名称、受影响服务、**生效前 → 生效后**、停用说明；`save.service` 换组另报"原预占留在原作用域" | `platform/platform.service.ts` |
| 审计 | 走通用命令审计（`action=save.shared-capacity`，对象名解析到组名） | `platform/audit-query.ts` |
| 页面 | 服务侧改为 `select`（含"未登记"兼容项）；容量页支持"登记 / 补登记 / 编辑" | `web/editors.ts`、`web/ModelCapacity.tsx` |

**P0 验收（全部已跑通）**

1. 未登记的历史标识继续继承企业默认。服务编辑和补登记按原始标识匹配，含首尾空格或超过 100 字符的历史标识沿用原计数作用域。
2. 登记后设置显式上限：准入使用该上限、容量页显示来源为"共享容量配置"，且与解析器返回同一值。
3. 停用：回落企业默认；组、名称、服务引用、分组计数全部保留；可重新启用。
4. 共享容量确认页展示生效上限的前后变化和受影响服务。服务编辑向导的确认页展示换组前后的组名，并说明已预占留在原作用域。
5. 单测：`admission.spec.ts`（跨服务共用上限后第三次 `rate_limited`，停用后回落）、`capacity.spec.ts`（行上限与继承态）、`shared-capacity.spec.ts`（补登记保留原始标识、标识重复 409、预览校验、停用、换组、权限）。
6. **PostgreSQL 验收**：`pnpm check:shared-capacity`（独立 schema，21 条断言）。两个不同服务依次消耗同一组的额度，下一次请求返回 `rate_limited`。通过 `save.service` 换组后，旧预占留在原作用域，新准入计入新组。停用组回落到企业默认。
7. `pnpm --filter @ai-gateway/web typecheck` / `build`；`check-web.mjs` 容量与保护路径不回归；1440/390 截图；四个 shell 不回归。

## 5. P1 设计基线（缓行，待 §12 定稿）

### 5.1 判定顺序

对每个候选（`postgres.store.ts:193-203` / `demo.store.ts:257` / `routing-simulation.ts:46-55`）：

```
1. 硬上限（不变）：任一作用域本窗口已超 → blocked

2. 隔离是否启用：该 capacityKey 下存在 guarantee>0 的池 → 启用
   未启用 → 结束（行为与今天一致）

3. 逐指标判定（requests / tokens / active 各算各的）：
   need        = {requests:1, tokens:admission.estimatedTokens, active:1}
   used        = 复合作用域 capacity-pool:<key>:<poolId> 的当前窗口用量
   guarantee   = pool.capacity?.guarantee

   used + need <= guarantee                → 通过（保证内）
   tier === 'reserved'                     → 进入 R 争用
   tier === 'burst' | 'shared'             → 进入 R 争用

   R = cap(该 capacityKey) − Σ 全部 reserved 池的 guarantee
   require R_used + need <= R              → 否则 blocked
```

要点（相对初稿的修正）：

- **`used + need`，不是 `used`**：否则第 11 个请求会被算进 10 RPM 的保证内。
- **TPM 的跨界处理**：单次请求跨过保证线时，只有超出保证的部分占用 `R`，不是整笔 `estimatedTokens`（否则一个长请求会被重复计费式地扣两次额度）。保证内已消耗的部分继续占 `guarantee`。
- **隔离启用后，`burst` 与 `shared` 池同样受约束**：它们没有 `guarantee`，但不能因此跳过判定去吃光容量，只能争用 `R`。
- **`R` 与已消费量对齐**：`R_used` 取该容量下所有非保证流量之和（可按 capacityKey 的 `shared:` 作用域总量减去各池保证内用量推导）。
- **保证是不可争用的**：只要 `Σ保证 = 60`，无论 prod 是否在用，test 都无法突破 40。

### 5.2 兄弟用量读取（一致性，而非近似）

`postgres.store.ts:177-180` 先 `lock(client, ['limit:'+scopeId…])` 再读计数，候选链路已包含 `shared:<id>`。同一共享成本源的请求因此在**公共容量作用域上串行**，本事务持有该锁期间兄弟池的写入不可能提交。

结论：**兄弟池用量是受锁保护的一致读，不需要也不应该再锁兄弟池**（给兄弟 scope 加锁会把同一条上游上的所有池串行化，热点路径代价不可接受）。跨来源的池总计数（`pool:<id>`）不能替代这份组内用量。

### 5.3 三处实现共用一个判定

新增 `apps/control-plane/src/store/capacity-isolation.ts`，导出纯函数：

```ts
decideCapacity(poolScopeUsage, guarantees, capacityCap, need): {ok:boolean; reason?:'guarantee_exhausted'|'capacity_exhausted'}
```

PG 实现、内存实现、试算（`routing-simulation.ts`）共用同一函数，避免三份手写漂移。试算按同一快照给出容量结论；实际调用仍会检查主体、用途与资金。

### 5.4 拒绝语义

`rate_limited` 保持为唯一原因码（`server.ts:176` 已映射 429），不新增 `ReasonCode`。补两件事：

- `Retry-After` 响应头：分钟窗口用**窗口剩余秒数**。
- 区分三类 429 的性质，文案不得混用：
  | 场景 | 是否等待可解 | `Retry-After` |
  |---|---|---|
  | 窗口额度耗尽 | 是，下一窗口 | 给 |
  | 并发槽位占满 | 是，需等在途释放 | 给（近似值） |
  | 单请求本身超过硬上限 | **否** | 不给，且不应以 429 表达 |

## 6. 校验与不变量

| 规则 | 时机 |
|---|---|
| `guarantee` 任一指标 ≤ `pool.limits` 同指标 | 预览 + 提交 |
| `tier='reserved'` 必须有 `guarantee` 且至少一指标 > 0 | 预览 + 提交 |
| 同一 capacityKey 下 `Σ reserved guarantee ≤ 该容量可用总量`（逐指标） | **预览即指出**来源、指标、保证合计、总容量；提交事务内复核 |
| 可用总量未显式设置（`inherit`）时不允许配置 guarantee | 预览阻断，提示"请先为共享容量设置显式总量" |

触发条件必须覆盖：**服务换组、容量下调、修改企业默认值**（三者都会改变"保证合计 vs 总量"的关系）。

预览建立在现有机制上：`platform.service.ts:339` 的 `save.pool` 分支今天只生成 `impact.related` / `modelChanges` + 签名；容量校验加在同一处，`409 stale` 仍只用于"预览过期或配置已变化"。

## 7. 观测与 UI

### 7.1 容量与保护页

- 共享容量行：名称、显式上限、**上限来源**（共享容量配置 / 企业默认）、共同计数服务、启用状态。
- P1 之后每池一行四个数（左→右即因果）：`保证 60 · 上限 100 · 本分钟争用中的用量 23 · 被拒 4`。
- 服务/共享行显示 `已保证合计 70 / 容量 100`；超卖在 §6 被阻断，页面只作为历史数据提示。
- **调度启用前只显示"已配置保证"，不显示为"已生效保护"**——避免把配置值当成正在生效的隔离。
- 沿用 `stat-strip` / `Table` / `DetailGroup`，不新增页面级视觉语言。

### 7.2 模型池向导

第一步选完服务后补一行来源容量说明：

> 该来源总容量 100 RPM / 并发 5，已被 3 个池共享（其中 1 个有保证）。

`guarantee` / `tier` 放在第一步「使用保护」disclosure 内，不新增步骤。

## 8. 阶段与验收

### P0 · 显式共享容量上限（已实施）

见 §4。不引入池间调度，可独立上线；验收入口 `pnpm check:shared-capacity`。

### P1 · 池间保留与争用（缓行）

开工前置：§12 两个问题定稿。主体：§3.2/3.3/3.4 + §5。

验收用例（定稿后生效）：

1. cap=100、prod 保证 60、test 保证 10：**test 先跑到 40**，第 41 个请求 `429 + Retry-After`
2. **同一分钟内** prod 仍能拿到 **60**
3. `shared` 池（无保证）用量上升后，prod 仍能拿到 60
4. prod 在**另一来源**的用量不减少它在来源 X 的 60 保证
5. 三个实现（PG / 内存 / 试算）对同一 fixture 结论一致
6. 未启用隔离的容量：行为与今天逐字一致（回归）

### P2 · 动态化

上游 429 比例 / p95 排队 / 利用率 → AIMD 收紧争用额度；`reserved` 可排队、`burst` 不排队 + priority aging；Higress `cluster-key-rate-limit` / `ai-token-ratelimit`（Redis 全集群）做硬闸；降级优于拒绝。

## 9. 风险与取舍

| 风险 | 处理 |
|---|---|
| 保证冻结会降低闲时利用率（100 RPM 里 60 不可借） | 这是"保证可兑现"的代价，必须在 UI 写明；若不能接受，走 §12-Q1 的 `lend` 并定恢复时限 |
| 三处判定实现漂移 | §5.3 抽公共纯函数 + 对照单测 |
| `admission_windows` 是分钟窗口，突发在边界失真 | 一期接受并在页面注明"窗口计量"；P2 评估 GCRA |
| 配置值与生效值混淆 | §7.1：未启用/继承态一律标注，不显示为已生效 |
| 共享容量对象化带来的迁移面 | 未登记历史标识保持"继承企业默认"，零迁移 |

## 10. 非目标

- 不做跨模型替代路由（`admission.ts:81` 按 `definitionId` 匹配）
- 不抢占已开始的流（流式输出不可中断，抢占只发生在准入前）
- 不改计费、单价、币种、结算口径
- 不引入新的 `ReasonCode`、不新建独立限流服务
- P0 不引入池间调度：没有保证份额、没有争用规则、没有队列；P0 只让共享容量拥有显式上限（该上限对后续准入生效）

## 11. 拍板项

| 项目 | 建议 |
|---|---|
| 共享容量对象形态（P0） | 新增 `SharedCapacity` 对象 + `save.shared-capacity` 命令；历史自由标识保留"未登记 · 继承企业默认"兼容态 |
| 缺省 `shared`（P1） | 缺省 = 行为不变；隔离启用后 `shared` 池仍是无保证流量，也须遵守保留规则 |
| 超卖（P1） | 直接阻断，逐指标校验，提交复检 |
| `429` + `Retry-After`（P1） | 纳入 P1；并发与"单请求超上限"不与窗口耗尽混用同一语义 |
| 兄弟 scope 只读（P1） | 同意，前提是计数读取发生在公共容量作用域加锁之后（§5.2） |

## 12. P1 开工前必须定稿的两点

**Q1 · 保证何时兑现。**
- A（建议，本方案默认）：**保留优先**。保证立即冻结，test 独跑上限 40，prod 同分钟内必然拿得到 60。
- B（`lend`）：闲时允许出借到 cap，test 可跑满 100，但必须同时定义**prod 恢复保证的时限**（例如下一个窗口边界恢复 / 在途释放后抢占 / N 秒内不保证）。

**Q2 · 谁共用这份容量。**
- 隔离边界：`sharedCapacityId`（成本源），不是 `serviceId`。
- 计量粒度：「池 × 共享容量」复合作用域，池在其它来源的用量不消耗本来源保证。
- 约束范围：同组的 `shared` 与 `burst` 流量同样遵守保留规则。
- 判定口径：按**本次请求加入后**的用量逐指标判断（`used + need`）。

> 归属规则说明：本方案**不要求为隔离而复制模型服务**。当前 `save.pool` 按 `serviceId` 拒绝跨池归属（`resource-actions.ts:199`），复制服务会带来单价、验证、凭据的双份登记。若 P1 必须与"允许多池引用同一来源"解耦上线，可临时接受复制服务 + 同一 `sharedCapacityId`，但必须在文档标注为降级路径，且两类路径的准入改动完全相同——解耦收益仅为约 20 行。
