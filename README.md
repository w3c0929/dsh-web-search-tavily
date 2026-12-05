# @w3c0929/dsh-web-search-tavily

给 [DeepSeek Harness](https://github.com/deepseek-ai) 用的 **Tavily 网页搜索提供方**。装上之后，`web_search` 可以直接查 Tavily，不再依赖 DeepSeek Search API 的余额；插件自带一个设置页，用来填 API Key。

> A Tavily web search provider for DeepSeek Harness, with its own settings page for the API key.

**特性**

- 一次搜索 = 一次 REST 调用（约 1 秒），不占用模型轮次、不消耗模型 token
- 自带设置页保存 `TAVILY_API_KEY`，不用手改配置文件
- 密钥解析顺序：插件配置 → 凭据存储 → 启动环境 → `$DSH_HOME/.env`
- 结果带标题、链接、摘要（400 字符）与发布时间，模型可直接引用
- 对所有模型路由生效，包括第三方网关；`basic` 1 credit / `advanced` 2 credits
- 包名 `@w3c0929/dsh-web-search-tavily`，仓库名 `dsh-web-search-tavily`

---

## 它解决什么问题

DSH 内置只有两个搜索后端：`deepseek-official`（服务端搜索，仅 DeepSeek 官方模型路由可用）和 `deepseek-search-api`（按次计费）。当会话模型走第三方网关、或 DeepSeek 账户没余额时，`web_search` 会直接 402。这个插件注册第三个后端 `tavily`：一次搜索 = 一次 `POST https://api.tavily.com/search`，消耗 Tavily 额度，不消耗模型 token。

## 安装

### 方式一：插件页粘贴仓库地址（推荐）

1. 打开 **插件** → **添加插件** → **安装第三方插件**
2. 填入本仓库地址：

   ```
   https://github.com/w3c0929/dsh-web-search-tavily
   ```

3. 安装完成后刷新页面；在 **设置 → 网页搜索与获取 → 网页搜索提供方** 里应该能看到 **Tavily**

支持 npm 包、Git 仓库与本地目录三种来源；Git 方式不要求发布到 npm。

### 方式二：本地目录

```
插件 → 添加插件 → 安装第三方插件 → 填本地目录绝对路径
```

### 方式三：命令行

```bash
dsh plugin add https://github.com/w3c0929/dsh-web-search-tavily
```

## 配置密钥

两种等效方式，任选其一。

**A. 设置页（推荐）**：**插件 → Tavily 搜索 → API Key**，粘贴后点保存。值写入 DSH 凭据存储 `<DSH_HOME>/.credentials.yaml` 的 `TAVILY_API_KEY`，权限 `0600`，搜索时读取，立即生效。

**B. 环境文件**：在 `$DSH_HOME/.env` 写

```
TAVILY_API_KEY=tvly-...
```

凭据解析顺序：`config.apiKey` → 凭据存储 → 启动环境 → `$DSH_HOME/.env`。存储值优先，`describe` 能报告它来自哪一层。

## 切换提供方

插件默认把 `web.searchProvider` 固定为 `tavily`（见 `cordis.patch.yml` 中对 `web` 行的覆盖），装好即可用。想换回自动选择或其他后端：**设置 → 网页搜索与获取 → 网页搜索提供方** 下拉框直接改。

> 卸载本插件前请先把提供方改回其他值，否则会因 `searchProvider: tavily` 指向未注册的提供方而报 `WEB_PROVIDER_CONFIGURED_MISSING`。

## 配置字段

| 字段 | 默认值 | 说明 |
|---|---|---|
| `providerId` | `tavily` | 注册表 id，下拉框里的值 |
| `title` | `Tavily` | 显示名 |
| `apiKey` | 空 | 字面密钥，优先级最高（不建议提交到仓库） |
| `apiKeyEnv` | `TAVILY_API_KEY` | 凭据引用名 |
| `endpoint` | `https://api.tavily.com/search` | 搜索端点 |
| `maxResults` | `8` | 向 Tavily 请求的结果数（1–20），工具层更小的上限仍然生效 |
| `searchDepth` | `basic` | `basic` 1 credit / `advanced` 2 credits |
| `topic` | `general` | `general`、`news`、`finance` |
| `includeAnswer` | `false` | 是否同时返回 Tavily 生成的答案（`content`） |
| `timeoutMs` | `30000` | 请求超时 |

## 行为与边界

- `available()` / `ready()` 只检查配置，不发网络请求；密钥错误要等第一次搜索才以 `WEB_PROVIDER_ERROR` 暴露。
- 摘要截断到 400 字符、`summary` 截断到 1600 字符；不请求 `raw_content`。
- Tavily 免费额度约 1000 credits/月（以官方为准），`advanced` 每次 2 credits。
- 对所有模型路由都可用，包括第三方网关。
- 结果映射为 `sources[]`：`url`、`title`、`snippet`、`summary`、`publishedAt`。

## 目录结构

```
.
├── index.js            # Host 半侧：注册 ctx.web 搜索提供方
├── client.js           # Client 半侧：插件页里的密钥表单（plugins.item）
├── cordis.patch.yml    # 组合补丁：插入插件行 + 固定搜索提供方
├── locale/{en,zh}.json # 插件列表里的标题与描述
├── icon.svg            # 插件图标
└── LICENSE             # MIT
```

## 验证过什么

在 DSH 0.2.2-rc.5 / Node 24 / Linux 与 Windows 桌面版上实测：真实搜索返回结果、无密钥与错误密钥的错误码、取消传播、`maxResults` 上限收敛、安装后 `application: applied` 无需重启。

**只靠设置页保存的密钥也能用**：DSH 的 web 服务在选择提供方时用的是同步的 `available()`，所以插件在激活时向凭据存储预热一次，并订阅 `credentials/reference-updated` 与 `internal/service`——凭据服务晚挂载、或密钥被保存/删除，都会立刻反映到可用性上。

凭据服务用 `ctx.reflect.get('credentials', false) ?? ctx.credentials` 读取，不依赖 `inject` 声明；查不到时状态记为 `unknown` 并视为可用（由 `ready()` 给真实答案），只有服务**明确回答"未配置"**才会隐藏提供方——避免一次静默失败让整个进程里搜索不可用（0.1.2 修复）。

## 变更记录

### 0.1.2

- 凭据服务改为 `ctx.reflect.get('credentials', false) ?? ctx.credentials`，不再依赖 `inject` 声明
- 新增 `unknown` 状态：服务未挂载、不可达或查询失败时提供方仍可选，由 `ready()` 决定是否提供工具，避免静默失败导致 `WEB_PROVIDER_CONFIGURED_UNAVAILABLE`
- 订阅 `internal/service`，凭据服务晚于插件挂载时会重新探测
- `ready()` 遇到 `unknown` 会先重试一次再回答

### 0.1.1

- 修复：`available()` 不读凭据存储，导致**只在设置页保存过密钥**的部署（尤其是 Windows 桌面版）里，提供方被判为不可用，`web_search` 直接报 `WEB_PROVIDER_CONFIGURED_UNAVAILABLE`。
- 去掉会过期的 `cachedKey`：删除密钥后可用性会正确变回 false，而不是停留在上一次解析结果。

### 0.1.0

- 首个版本：`tavily` 搜索提供方、设置页、凭据解析链、bundle patch 固定 `web.searchProvider`。

## License

MIT。Tavily 是 Tavily AI 的商标与服务，本项目与 Tavily 官方无关。
