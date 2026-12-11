# dsh-connect-loomy

<p align="center"><b>把本机登录的 Loomy 模型接入 DeepSeek Harness（DSH），并提供只读的积分概览。</b></p>

一个独立的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) bundle 插件。它读取 Loomy 桌面端**已经登录好的模型会话**，把 Loomy 官方模型注册成 DSH 的 `loomy` provider：模型负责生成结构化工具调用，`bash` / `read` / `write` / `edit` 等工具仍由 DSH 本地执行；插件自带一页设置卡片，显示账号、积分余额、近 7 日消耗与当前目录。

- 与同族插件 `dsh-connect-trae` / `dsh-connect-workbuddy` 同构：一个 bundle、一个 provider、一套自己的设置命名空间。
- **默认只读**：目录、积分、用量查询都不消耗积分、不改 Loomy 的任何文件。两个会花钱/写入的动作（生图、签到）都是显式开关，默认关闭。
- 支持 macOS 与 Windows（凭据读取方式不同，见[凭据](#凭据怎么来的)），Linux 需手动填入会话令牌。

> README 中的账号、积分与模型名均为演示数据。

## 安装

插件以 npm 包 + cordis bundle 的形式交付。构建出 tarball 后：

```bash
cd ~/.dsh/profiles/desktop
npm install /path/to/dsh-connect-loomy-0.3.2.tgz --legacy-peer-deps
```

然后在同一个 `package.json` 的 `dsh.profile.bundles` 里加上包名：

```json
{
  "dsh": { "profile": { "bundles": ["...", "dsh-connect-loomy"] } }
}
```

重启 DSH。模型选择器里会出现 **Loomy** 分组；设置页侧边栏出现 **Loomy** 一页（与 Trae / WorkBuddy 并列）。

从源码构建：

```bash
npm install --legacy-peer-deps
npm run check     # typecheck + 单测 + 构建
npm pack
```

## 功能

- **官方模型接入** —— 从 Loomy 网关读取目录（`GET /api/v1/models`），注册为 DSH 的 `loomy` provider。上下文窗口、输出上限、识图能力、思考档全部来自目录本身，插件不猜。
- **思考档可选** —— 目录声明 `reasoning_efforts` 与 `default_reasoning_effort` 的模型会带上档位列表，默认档显示成实际会跑的那一档（例如「默认（low）」），而不是含糊的 `Default`。
- **倍率内嵌模型名** —— 目录给出 `display_multiplier` 时，模型名旁边显示 `· x0.5`，与 Loomy 自己的菜单一致。
- **只读积分概览** —— 设置卡片显示永久积分、每日积分、今日签到状态、近 7 日消耗柱状图；数据来自 Loomy 网站的 `auth/points-summary` 与 `points/usage` 两条只读接口。
- **目录三级兜底** —— 网关读不到时用 Loomy 自己缓存过的目录（`cache/official-models/models.json`），缓存也没有才用插件内置的最小目录；卡片会写明当前目录来自哪一级。
- **凭证自动跟随** —— Loomy 每次刷新会话都会重写 `session.enc`，插件按文件版本重新解密，下一次请求立刻用上新令牌，无需重启 DSH。
- **安全回环代理** —— 真实会话令牌只留在 Host 进程与回环代理里，pi-ai 只拿到一个每次进程随机生成的 secret。
- **设置页按宿主设计语言重做（0.3.1 / 0.3.2）** —— 卡片使用与 `dsh-connect-trae` / `dsh-connect-workbuddy` 相同的 `--dsw-alias-*` token：跟随 DSH 深浅色、564px 设置列下自动收窄、账号池是一张带状态点的表、积分是 4 个指标卡 + 7 根柱、签到是卡片内的开关。样式一次性注入、全部 `dsm-loomy-` 前缀，不会串到别的插件。
- **账号池（0.3）** —— 每次 Loomy 切换登录，插件就把这次见到的会话登记下来，加密存到 `~/.dsh/dsh-connect-loomy/accounts.bin`（AES-256-GCM，密钥由 Windows DPAPI / 系统密钥保护）。卡片可以逐个「测试」（用该账号自己的令牌读余额）、「固定使用」、「删除」。固定后 provider 一直用那个账号；不固定就跟随 Loomy 当前登录。令牌被网关拒绝（401）时自动标记为不可用，不会每次请求都拿它去撞。
- **每日签到（0.3，可选）** —— 调用 `POST /api/workspace/points/daily-check-in`。这是**领取**动作：失败不扣分，重复调用也只是返回当天已领取。风控要求验证码时插件**不会代填**，只记录「需要验证，请到 Loomy 主窗口领取」，当天不再重试。默认关闭：一天只有一次机会，替用户决定花在哪个账号上不合适。
- **文生图（`loomy_draw_image`，可选）** —— 把 Loomy 官方图片模型接成 agent 工具：生成后把图片字节写进会话目录的 `loomy-images/`，聊天里直接显示。**默认关闭**：每张真实扣积分（目录价约 110–185 积分/张），只有你在设置里打开开关，工具才会存在；失败后有 30 秒冷却，避免模型连续重试白扣积分。暂不支持改图。

## 工作原理

```text
DSH PiAiAdapter（provider: loomy）
  -> 回环代理 http://127.0.0.1:<随机端口>/v1/chat/completions
  -> https://loomyad.xunfei.cn/api/v1/chat/completions
  -> OpenAI 兼容 SSE（含 reasoning_content / tool_calls）
  -> DSH 本地执行工具并回传结果
```

| 用途 | 地址 | 鉴权 |
|---|---|---|
| 模型目录 | `{baseUrl}/models` | `token: <session>` |
| 对话 | `{baseUrl}/chat/completions` | `Authorization: Bearer <session>` |
| 积分余额 | `https://loomy.xunfei.cn/api/workspace/auth/points-summary` | `token: <session>` |
| 近 7 日用量 | `.../api/workspace/points/usage?timezone=Asia/Shanghai` | `token: <session>` |
| 消费流水 | `.../api/workspace/points/records?...` | `token: <session>` |
| 每日签到 | `POST .../api/workspace/points/daily-check-in` `{businessDate}` | `token: <session>` + `Origin` |

卡片自己的路由（只在 loopback 上、只接受本页同源请求）：`/dsh-connect-loomy/status`、`/refresh`、`/pool/record|test|remove|rename|activate`、`/checkin`、`/prefs`。

> **两条鉴权头为什么都发。** 实测（2026-12-11，Loomy 2.0.0 本机账号）：`/models` 只认 `token`，`/chat/completions` 只认 `Authorization: Bearer`；只发其中一个会在另一条路径上得到 `{"code":"100002","desc":"缺少 token"}`。插件因此总是同时发两条，并在请求里带上 `X-Loomy-Client` 与可选的 `X-Loomy-Device-ID`。

### 凭据怎么来的

Loomy 把官方模型会话写进 `~/.loomy/cache/official-models/session.enc`，用的是 Electron `safeStorage` 的信封格式：`v10` + 12 字节 nonce + AES-256-GCM 密文。

- **Windows**：AES 密钥本身被 DPAPI 包在 `~/.loomy/Local State` 的 `os_crypt.encrypted_key` 里。插件用当前用户的 DPAPI 解开它（一次，进程内缓存），再解 `session.enc`。
- **macOS**：密钥派生自钥匙串里的 `Loomy Safe Storage` 口令（Chromium 的 PBKDF2 方案）。
- **Linux**：Electron 常退回 `basic_text`，跨进程读不到可信密钥 —— 请在设置里填入手动令牌。

插件只读这两处，从不写回。`session.enc` 里的 `expiresAt` 过期时，插件不会假装还能用：卡片会明确要求「在 Loomy 里随便发一条消息刷新会话」，或填入新令牌。

## 配置项

设置页（**设置 → Loomy**）里的表单由 DSH 根据 schema 自动生成：

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 关闭后 provider 从 DSH 模型选择器里撤掉。 |
| `enabledModelIds` | `[]` | 只启用这些 id；留空表示启用目录里的全部模型。 |
| `manualSession` | `""` | 手动会话令牌，优先于本机缓存；本机安全存储读不到时使用。 |
| `manualDeviceId` | `""` | 覆盖 `X-Loomy-Device-ID`。 |
| `drawImageEnabled` | `false` | 允许模型调用 `loomy_draw_image` 生图；每张扣积分，默认关闭。 |
| `imageModelId` | `""` | 默认生图模型 id；留空用目录里的第一个图片模型。 |
| `activeAccountId` | `""` | 固定使用账号池里的某个 `userId`；留空表示跟随 Loomy 当前登录。非空时优先于卡片上的「固定使用」。 |
| `autoCheckIn` | `false` | 每天自动尝试一次签到。设为 `true` 会把卡片上的开关**固定打开**（卡片里不可关）。留 `false` 时以卡片开关为准。 |

## 边界

- **只管 Loomy**。账号、凭据、模型目录、设置命名空间都只属于本插件；Loomy 读取失败不会借用别的插件的账号或额度。
- **签到不代过验证码**。签到接口本身可直接调用（实测：当天已领取会原样返回 `claimed`，不重复发分），只有风控要求验证时才需要网站验证码；那一步只能由用户在 Loomy 主窗口完成，插件如实转述，不重试、不伪造。
- **账号池不是"多开"**。Loomy 桌面端一次只保留一个登录态（`session.enc` 单文件），账号池保存的是**历次登录留下的、尚未过期的会话**。想让池里出现第二个账号，就在 Loomy 里切换登录后回到卡片点「登记当前账号」。旧会话若被网站主动吊销，测试会显示不可用。
- **不做视频**。v0.2 只接文生图；目录里的视频模型不注册。
- **不做改图**。参考图上传走的是另一条预签名流水线，v0.2 未接。
- **不刷新过期会话**。刷新会话需要网站 Cookie，而 Loomy 运行时会独占锁定 Cookie 数据库；插件选择如实报错并要求用户刷新，而不是偷偷读浏览器数据。
- **手动令牌会留在 DSH 配置里**。它和任何 API Key 一样是明文配置；不想留就别填，本机自动读取已经够用。

## 常见问题

**模型选择器里没有 Loomy？** 先在 Loomy 里登录并成功发过一条消息（这会写出 `session.enc`），再到设置页点「刷新」。若仍为空，检查设置页里「账号」一段的错误原文。

**提示会话已过期？** 在 Loomy 里随便发一条消息即可换新；还不行就在设置里填入新的会话令牌。

**积分显示 0 / 读取失败？** 积分走网站接口，需要有效会话；错误会显示在卡片顶部，不会用 0 冒充余额。

**会不会花我的积分？** 只有你真正在 DSH 里发消息时才会调用模型；插件自身的目录、积分、流水查询都是只读的。生图每张扣积分（默认关闭），签到是领取不是消费（默认关闭）。

**账号池里的账号怎么来的？** 在 Loomy 里登录不同账号，每切换一次回来点一次「登记当前账号」。插件不会也不能自己登录 Loomy。

## 开发

```bash
npm run typecheck   # Host + Client 两套 tsconfig
npm test            # 70 个单测
npm run build       # tsdown：lib/index.js + lib/client.js
```

测试覆盖：目录归一化（API 与缓存两种形状）、思考档映射、图片模型与每张价格、生图请求体/内联 base64/HTTPS 下载/拒收错误、积分响应校验、7 日用量派生、安全存储解密（v10 信封、错误密钥、DPAPI 前缀）、凭据过期与手动覆盖、回环代理的鉴权/头注入/流式透传/401 文案、以及插件注册流程（用假 context 跑 `apply()`）。

## License

MIT
