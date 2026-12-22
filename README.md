# dsh-xiaobao · KJB 需求与文档插件

把 KJB 的需求与 PRD 文档接进 [DeepSeek Harness](https://github.com/deepseek-ai)：一个管理页、一套
`@` 引用，以及一组给 Agent 用的工具。目标是把「翻系统找需求 → 复制到对话框 → 手写 PRD」变成
「在对话里引用 `@REQ-166`，让 Agent 读原文再写」。

> 当前版本 **0.1.2**：框架与主链路已跑通（管理页 / `@` 引用 / 工具 / 密钥管理），
> 服务端字段细节仍按容错方式解析，见 [docs/API.md](docs/API.md)。

## 它能做什么

- **管理页**：在侧边栏打开「KJB 需求与文档」，浏览 / 搜索 / 筛选工作项（需求、任务、缺陷、
  史诗、子任务）与文档，查看详情与正文，新建、编辑、删除（删除需二次确认）。
- **对话里引用**：在输入框输入 `@` 搜索需求或文档，选中后插入一个带图标的引用；发送后
  Agent 能看到稳定的 `kjb:work-item/166` / `kjb:doc/45` 引用并据此取数。
- **管理页引用**：列表和详情上的「引用到对话」会把引用写进会话草稿（已有草稿则追加，
  不覆盖；不会打断正在进行的会话），随后直接补指令即可。
- **Agent 工具**：`kjb_search` / `kjb_get` / `kjb_create` / `kjb_update`，让 Agent 查需求、读 PRD、
  写需求、更新文档（文档更新带 `changeNote`，写入 KJB 历史）。
- **密钥不出主机**：API Key 只在 Host 进程内按请求读取，浏览器拿不到，也绝不写进配置或仓库。

## 安装

要求：DeepSeek Harness 0.2.x（Web / Desktop），Node.js ≥ 20 只在开发时用得到。

```bash
git clone <this-repo> dsh-xiaobao
```

然后在 DSH 里 **插件 → 添加本地插件**，选择 `dsh-xiaobao` 目录。插件会出现在插件列表和左侧
「文档 / 需求」入口；主面板在侧边栏的 KJB 图标打开。

> 插件以 bundle 形式安装进当前 profile，所有会话共享；升级时替换目录内容即可。

## 配置

打开侧边栏的 KJB 图标，点右上角齿轮即可填写；没有配置时页面会直接显示引导卡片。

| 设置 | 默认 | 说明 |
| --- | --- | --- |
| 服务地址 `baseUrl` | 空 | KJB 部署地址，例如 `https://kjb.example.com`（可带路径前缀） |
| 凭据名 `apiKeyEnv` | `KJB_API_KEY` | 读取 API Key 用的环境变量名，不是 Key 本身 |
| 超时 `timeoutMs` | `15000` | 单次请求超时 |
| API Key | 未配置 | 在设置里填写后写入 DSH 凭据库；留空表示不修改 |

设置里的「测试连接」会分别显示字典 / 工作项 / 文档三个接口的结果——文档接口返回
`403`（没有文档读权限，服务端可能写作 `该 API Key 没有 prd:read 权限`）时，换一个带文档权限的 Key 即可。

非密钥设置保存在 `$DSH_HOME/kjb/config.json`（0600）；也可以直接编辑 profile 里 `kjb` 行的
`baseUrl` 作为部署默认值。**API Key 永远不写进插件配置**：对话框保存时走
`ctx.credentials.set`，落到 DSH 凭据库（`$DSH_HOME/.credentials.yaml`，仅本人可读）。

不想用对话框时，任选一种：

```bash
# 写进 DSH home 的 .env（仅自己可读）
printf 'KJB_API_KEY=%s\n' 'sk-...' >> "$DSH_HOME/.env"
chmod 600 "$DSH_HOME/.env"
```

```bash
# 或启动前导出
KJB_API_KEY=sk-... dsh
```

插件每次请求都重新解析 `apiKeyEnv` 指向的凭据，所以轮换 / 吊销密钥后**无需重启**。

## 使用

### 管理页

打开侧边栏的 KJB 图标：顶部切换「需求 / 文档」，左侧筛选状态、优先级、分类，右侧是详情。
文档详情直接显示正文；需求详情显示描述与字段。详情底部有「引用到对话」与「编辑描述」。

列表列宽可拖动：前两列（更多、编号）固定不拖，标题列冻结但可拖宽，其余列可拖；横向滚动时这三列保持可见。
双击边界恢复默认宽度，宽度按列表分别记忆。

详情抽屉左缘可拖动调整宽度（双击恢复默认），父项/子项重叠时带阴影分层。

新建使用宽弹窗：左边标题和 Markdown 编辑器（工具栏、字数、预览、快捷键），
右边属性栏，底部「创建 / 提交并继续创建 / 取消」。创建成功后只刷新列表，不自动打开详情。

子事项按类型分组展示（进度条 / 新建 +）。点一行父层向左推开、子详情从右侧滑入，关闭或返回回到父项。

### 在对话里引用

1. 在输入框输入 `@`，菜单里会多出「需求」和「文档」两组候选（与 `@文件`、`@会话` 共存）。
2. 选中一项，输入框里出现一个引用芯片。
3. 发送后，消息里保留 `@[客户手机号变更未同步](kjb:work-item/166)` 形式；Agent 通过
   `kjb_get` 读取完整记录，不需要你粘贴原文。

也可以直接手打 `kjb:work-item/166` 或 `REQ-166`，Agent 同样能识别。

### Agent 工具

| 工具 | 作用 |
| --- | --- |
| `kjb_search` | 按关键词同时搜索需求与文档，返回编号、标题、状态、片段 |
| `kjb_get` | 按 `kjb:work-item/166` / `kjb:doc/45` / `REQ-166` 读一条记录（文档含正文） |
| `kjb_create` | 新建需求或 PRD 文档 |
| `kjb_update` | 部分更新需求 / 文档；文档可带 `changeNote` 写入历史 |

典型用法：

```text
帮我把 @[客户手机号变更未同步](kjb:work-item/166) 补成一份 PRD，
结构参考 @[CRM 需求文档](kjb:doc/107)，写完放进「跨境堡」分类。
```

Agent 会 `kjb_get` 两条记录 → 按已有文档结构起草 → `kjb_create` 新建文档（或 `kjb_update`
补充到已有文档），并在回复里给出链接与变更说明。

## 安全

- **密钥**：只通过 `ctx.credentials` 解析（`$DSH_HOME/.env`、启动环境变量或凭据库），
  不进配置、不进日志、不进模型上下文；错误信息统一做脱敏处理。
- **浏览器**：页面不直连 KJB。Host 在 `/kjb` 下暴露一个同源 JSON 桥，且要求页面专用的随机
  token（运行时注入 HTML，不落盘）。因此浏览器永远拿不到 `X-API-Key`。
- **桌面端**：Electron 窗口的页面来源是应用私有协议 `dsh-app://app`，与监听地址
  `http://127.0.0.1:<port>` 不同源；桥只对该来源、同机回环来源（localhost/127.0.0.1/[::1]）
  和 `file://` 放行，其他网页来源一律 403。桌面端启动时的注入是快照，若页面拿不到 token，
  以 Origin 作为信任边界（同一台机器上的进程本就能读凭据库，token 挡的是其他网页）。
- **网络**：桥只跟随 DSH 的监听地址（默认 `127.0.0.1`）。若要共享给同事，请用内网地址 + TLS，
  或把 DSH 放在反向代理后面。
- **权限**：KJB 侧的只读 key 会在写操作时得到 403，插件会原样提示，不会静默降级。

## 技术栈

- **Host**：纯 ESM（`index.js` + `lib/`），零运行时依赖，不 import `@deepseek-ai/*`。
- **浏览器**：React 18 + **shadcn/ui**（Radix primitives + Tailwind v4）手写组件，
  `esbuild` 打包成单文件 `client.js`；页面渲染在独立的 React island 里。
- **视觉**：对齐 Coding.net 的事项列表——顶部下划线页签、筛选 chip、白底表格、
  彩色类型图标、优先级/状态胶囊、头像、截止日期红标；跟随 DSH 深浅色切换。

## 开发

```bash
npm install          # 只装打包期依赖（antd 不需要）
npm run build        # Tailwind 编译 CSS → 内联 → esbuild 打包 dist/client.js
npm test             # 100 个用例：传输层 / 容错解析 / 桥 / 工具 / 设置 / 装配 / 浏览器产物
npm run render       # jsdom 里真实渲染整页，捕获「注册成功但渲染崩」的问题
npm run mock         # 本地 mock API，含 400/401/403/404 路径
```

`client.js` 是**提交进仓库**的构建产物：同事从 GitHub 安装时无需 node/npm。
改了 `src/client/**` 后重新 `npm run build`；Host 代码改动后重启插件行即可，
浏览器产物会被 HMR 热替换。

目录：

```text
index.js              Host 插件：配置、凭据、工具、HTTP 桥、系统提示
lib/                  Host 实现：API 传输层 / 容错解析 / 桥 / 工具 / 设置
src/client/index.jsx  浏览器入口：slot 注册、island 挂载、@ 引用源、引用芯片
src/client/app.jsx    管理页（shadcn/ui 组件）
src/client/components/ui/  shadcn 风格组件（button/input/select/dialog/sheet/table…）
src/client/core.js    无框架核心：桥传输、mention 语法、格式化
src/client/styles.css Tailwind + DSH 主题 token 映射
scripts/build-client.mjs 构建脚本（Tailwind + esbuild）
scripts/render-check.mjs jsdom 整页渲染检查
client.js             构建产物（提交）
locale/*.json         插件展示文案（标题 / 描述 / 详情）
docs/API.md           API 契约与仍然待确认的字段
docs/DETAIL.md        插件详情页
tests/                node:test 用例
```

### 推送规范

每次 `git push` 到远程之前必须提升版本号，不能复用已经推送过的版本号：

- 默认 patch +1；新增功能用 minor，破坏性变更用 major；
- 同步更新 `package.json`、`package-lock.json`（顶层和 `packages[""].version`）以及本页顶部的「当前版本」；
- 版本号变更和本次改动放在同一个提交里，一起推送；
- 已推送的提交不改写版本号，在下一个提交里提升；
- 推送前运行 `npm test`；改了 `src/client/**` 先 `npm run build` 并提交 `client.js`。

## 路线图

- [x] 用真实 KJB 响应校准 `lib/normalize.js`（itemNo / assigneeName / 嵌套 statuses / 编号解析）
- [ ] 需求看板视图（按状态分列）与批量操作
- [ ] 文档正文 Markdown 渲染与目录
- [ ] PRD 模板（按分类选择结构）与「从需求一键生成 PRD」向导
- [ ] 右侧栏需求 / 文档详情 tab
- [ ] 删除、归档的权限与审计提示

## 许可

MIT，见 [LICENSE](LICENSE)。
