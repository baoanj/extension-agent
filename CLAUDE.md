# 大模型操控网页的浏览器插件 Agent

## 技术栈

- WXT（浏览器插件开发框架）
- React 19
- Vercel AI SDK v4
- Zod（工具参数校验）

## 关于项目

一个基于 LLM 的浏览器插件 Agent，用户在任意网页打开侧边栏，输入自然语言指令（如"帮我填写动态加载的问卷"），Agent 通过 **思考-执行-观察** 循环自主操控网页。

**关键决策**：
- LLM Provider：自定义 OpenAI 兼容端点（用户配置 API URL + 模型 + Key）
- 安全控制：读取操作自动执行，交互操作用户可选"允许一次"或"始终允许"
- DOM 表示：纯 Accessibility Tree 模式（无截图），索引交互元素
- Agent 循环：Vercel AI SDK `streamText` + `maxSteps` 自动多步工具调用

---

## Architecture Overview

```
┌──────────────────┐       Port(长连接)      ┌──────────────────┐      chrome.tabs.sendMessage     ┌──────────────────────────────┐
│    SIDEPANEL      │◄──────────────────────►│    BACKGROUND     │◄────────────────────────────►│      CONTENT SCRIPTS          │
│   (React UI)      │   流式文本/步骤/权限    │  (Service Worker) │     操作指令/状态请求          │  ISOLATED + MAIN (双脚本架构) │
│                   │                         │                   │                               │                               │
│ - App.tsx         │                         │ - AgentLoop       │                               │ ISOLATED: 消息桥接            │
│ - Chat/Settings   │                         │ - PermissionMgr   │                               │ MAIN: DomSnapshot + ActionExec│
│ - PermissionDialog│                         │ - Tab验证/注入    │                               │                               │
└──────────────────┘                         └──────────────────┘                               └──────────────────────────────┘
```

**通信流**：
1. 用户输入 → Sidepanel → Background (Port)
2. Background 运行 `streamText` → LLM 决策调用工具
3. 工具执行 → Permission 检查 → Sidepanel 确认（如需要） → Background → Content Script (chrome.tabs.sendMessage)
4. ISOLATED Content Script 转发 → MAIN Content Script 执行 DOM 操作 → 返回结果
5. 结果 → Background → LLM 观察结果 → 循环直到任务完成或达到 maxSteps

### Content Script 双脚本架构

由于 MAIN world 无法访问 `chrome.runtime` API，采用双脚本架构：

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│                              CONTENT SCRIPTS                                     │
├─────────────────────────────────────────────────────────────────────────────────┤
│                                                                                  │
│  ┌─────────────────────────┐         window.postMessage        ┌────────────────┐│
│  │  ISOLATED (content.ts)   │◄───────────────────────────────►│ MAIN (content-  ││
│  │                          │                                  │ main.ts)       ││
│  │  - chrome.runtime.onMsg  │         消息桥接                 │                ││
│  │  - 动态注入 MAIN 脚本     │                                  │ - DomSnapshot  ││
│  │  - PING/PONG 验证        │                                  │ - ActionExec   ││
│  └─────────────────────────┘                                  │ - 真实DOM操作  ││
│                                                               └────────────────┘│
└─────────────────────────────────────────────────────────────────────────────────┘
```

---

## Project Structure

```
extension-agent/
├── wxt.config.ts                    # WXT 配置（manifest, permissions, web_accessible_resources）
├── package.json                     # 依赖：ai, @ai-sdk/openai, react, zod, wxt
├── tsconfig.json                    # TypeScript 配置，路径别名 @/*
│
├── entrypoints/
│   ├── background.ts                # Service Worker：消息中枢 + Agent 循环 + Tab 验证/注入
│   ├── content.ts                   # Content Script (ISOLATED)：消息桥接 + 动态注入 MAIN 脚本
│   ├── content-main.ts              # Content Script (MAIN)：DOM 快照 + 操作执行
│   └── sidepanel/
│       ├── index.html               # HTML shell
│       ├── main.tsx                 # React mount
│       ├── App.tsx                  # 根组件（Chat + Settings + PermissionDialog）
│       └── style.css                # 完整样式
│
├── lib/                             # 核心逻辑
│   ├── tools/
│   │   └── definitions.ts           # 25+ 工具的 Zod schema + 元数据（AUTO/CONFIRM/CONFIRM_ALWAYS）
│   ├── agent/
│   │   ├── agent-loop.ts            # Agent 循环控制器（streamText + maxSteps + 权限检查）
│   │   └── system-prompt.ts         # 动态系统提示词构建（包含页面 Accessibility Tree）
│   ├── permissions/
│   │   ├── permission-types.ts      # 权限层级定义 + describeAction
│   │   └── permission-rules.ts      # PermissionManager 规则匹配引擎
│   └── messaging/
│       └── protocol.ts              # 所有消息类型 TypeScript 接口定义
│
├── storage/
│   └── settings.ts                  # WXT storage 定义（apiSettings, permissionRules, conversations）
│
└── utils/
    ├── logger.ts                    # 日志工具
    └── id.ts                        # ID 生成
```

---

## Key Files

### [entrypoints/background.ts](entrypoints/background.ts)
- `handleUserChatMessage`: 加载设置 → 创建 AgentLoopController → 运行 Agent
- `ensureContentScript`: Tab 有效性检查 → PING 验证 → 注入 content script
- `sendToContentScript`: 发送消息到 content script，失败时自动重试注入
- `handlePermissionResponse`: 处理用户权限选择，保存"始终允许"规则

### [entrypoints/content.ts](entrypoints/content.ts) (ISOLATED world)
- 动态注入 `content-main.js` 到页面
- `chrome.runtime.onMessage` 监听 → `window.postMessage` 转发到 MAIN world
- PING/PONG 验证 content script 存在

### [entrypoints/content-main.ts](entrypoints/content-main.ts) (MAIN world)
- `DomSnapshotEngine`: 构建 Accessibility Tree + 索引交互元素
- `ActionExecutor`: 25+ DOM 操作（click, type_text, select_option, drag_and_drop 等）
- `window.addEventListener('message')`: 接收 ISOLATED world 消息 → 执行操作 → 返回结果

### [lib/agent/agent-loop.ts](lib/agent/agent-loop.ts)
- `AgentLoopController.run()`: 获取页面快照 → 构建系统提示 → `streamText` 循环
- `buildTools()`: 创建 Vercel AI SDK 工具定义，集成权限检查
- 权限流程：CONFIRM 层级 → 请求用户确认 → 等待响应 → 执行或拒绝

### [lib/tools/definitions.ts](lib/tools/definitions.ts)
- 页面观察工具（AUTO）：get_page_state, get_element_info, search_page, extract_text
- 等待工具（AUTO）：wait_for_element, wait_for_text, wait_for_page_load
- 导航工具（CONFIRM）：go_to_url, go_back, go_forward
- 交互工具（CONFIRM）：click, type_text, press_key, select_option, check_checkbox, upload_file, drag_and_drop
- 危险工具（CONFIRM_ALWAYS）：execute_js

### [entrypoints/sidepanel/App.tsx](entrypoints/sidepanel/App.tsx)
- Port 连接管理（`chrome.runtime.connect`）
- ChatView：消息列表 + 流式文本 + 状态指示器
- SettingsPanel：API URL/Model/Key 配置 + 连接测试
- PermissionDialog：权限确认弹窗（Allow Once / Always Allow / Deny）

### [storage/settings.ts](storage/settings.ts)
- `apiSettingsStorage`: apiUrl, model, apiKey, maxSteps, temperature
- `permissionRulesStorage`: AlwaysAllowRule[] 持久化
- 使用 `import { storage } from 'wxt/utils/storage'`

---

## wxt.config.ts 关键配置

```typescript
{
  modules: ['@wxt-dev/module-react'],
  manifest: {
    permissions: ['sidePanel', 'scripting', 'activeTab', 'storage', 'webNavigation', 'tabs'],
    host_permissions: ['<all_urls>'],
    side_panel: { default_path: 'sidepanel/index.html' },
    web_accessible_resources: [{ resources: ['content-main.js'], matches: ['<all_urls>'] }],
  },
}
```

---

## 错误处理

### 已修复的问题

1. **`chrome.runtime.onMessage` 在 MAIN world 不可用**
   - 解决：双脚本架构，ISOLATED world 作为消息桥接

2. **设置保存后不生效**
   - 原因：Sidepanel 用原生 `chrome.storage.local.set`，Background 用 WXT storage API
   - 解决：统一使用 WXT storage API (`apiSettingsStorage.setValue`)

3. **Content script 注入失败 "Frame showing error page"**
   - 解决：在 `handleUserChatMessage` 前检查 Tab URL 有效性（chrome://, about:, chrome-error://）

4. **"Could not establish connection" 错误**
   - 解决：PING/PONG 验证 + 自动注入 + 重试机制

---

## 使用说明

1. 在 Chrome 扩展管理页面加载 `.output/chrome-mv3` 目录
2. 点击扩展图标打开侧边栏
3. 在 Settings 面板配置 API URL、Model、API Key
4. 导航到任意网页，在侧边栏输入自然语言指令

**示例指令**：
- "描述当前页面"
- "点击登录按钮"
- "帮我填写搜索表单"
- "找到页面中的所有链接"