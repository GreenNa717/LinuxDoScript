# Linux.do Auto Reader

一个用于 [linux.do](https://linux.do/) 的油猴（Userscript）脚本，支持自动扫描未读列表、浏览与长帖深读、防风控冷却恢复、跨标签页 Web Locks 原子互斥协同、Shadow DOM 悬浮数据看板以及跨站隔离的 Cloudflare 验证框架辅助点击。

## 项目结构

源码采用零外部依赖的 ES Module 模块化拆分，构建后输出单文件 [`linuxdo-auto-reader.user.js`](./linuxdo-auto-reader.user.js) 以兼容油猴生态的 `@updateURL` / `@downloadURL` 安装与更新机制：

- [`src/meta.js`](./src/meta.js)：脚本版本号、全局配置项与选择器常量
- [`src/utils.js`](./src/utils.js)：通用工具函数与 `requestAnimationFrame` 节流的 `waitFor` 观察器
- [`src/storage.js`](./src/storage.js)：带异常保护的存储封装、日志延迟批量落盘、800 条 LRU 已读记录与跨标签进度重载
- [`src/lock.js`](./src/lock.js)：跨标签页锁（优先使用 `navigator.locks` Web Locks API，不支持时降级 `localStorage` 租约锁并支持失锁退让）
- [`src/cf-helper.js`](./src/cf-helper.js)：`challenges.cloudflare.com` 子框架辅助点击与顶层授权桥接
- [`src/discourse.js`](./src/discourse.js)：Discourse 列表轮换、公告栏安全过滤、SPA 路由跳转与普通/深读滚动策略
- [`src/updater.js`](./src/updater.js)：基于 HTTP `Range` 优先的头部元数据更新检测与支持预发布后缀的 SemVer 版本比对
- [`src/panel.js`](./src/panel.js)：基于开放式 `Shadow DOM` 样式隔离的可折叠、可拖拽数据看板
- [`src/runner.js`](./src/runner.js)：主循环调度、看门狗、风控冷却、bfcache 恢复与单标签激活态管理
- [`src/main.js`](./src/main.js)：入口环境分流与严格非目标站点隔离门控
- [`scripts/build.mjs`](./scripts/build.mjs) / [`scripts/check.mjs`](./scripts/check.mjs)：脚本头拼装、零依赖打包与一致性校验脚本
- [`tests/`](./tests/)：`node:test` 单元测试集与本地 HTTPS + 无头 Chrome 端到端测试（`tests/e2e.mjs`）

## 功能特性

- **多列表自动轮换**：默认开启智能轮换（`/unseen` → `/new` → `/unread`），也可在看板切换为指定列表（含 `/latest`）；位于非列表页时会自动跳转回目标列表。
- **SPA 无刷新切换与安全过滤**：优先通过页面导航、Discourse 路由（`router.transitionTo` / `Discourse.URL.routeTo`）、链接委托与 `history.back()` 返回，失败时兜底整页跳转；严格过滤 `.global-notice` 等全站公告与非列表路径链接，避免误入准则/条款等页面；每连续 40 次 SPA 循环自动整页刷新一次释放内存。
- **普通浏览与长帖深读**：
  - 默认模式：按页面高度分 2–8 步滚动到底部，并在带随机抖动（0.85–1.35 倍）的停留时间后返回。
  - 长帖深读（看板开关，默认关闭）：以约 0.9–1.5 秒/屏持续下拉触发 Discourse 懒加载并刷已读楼层，连续 2 次触底高度不再增长或达到上限（80 屏 / 3 分钟）后结束。
- **跨标签页原子互斥与进度同步**：优先使用 `navigator.locks` 保证单标签页运行；只有主动点击过 `开始` 的标签页会参与主备接管（不会劫持用户新开的其它标签页），接管前会先从存储重载最新 `visited`、`skippedTopics` 与 `totalViewed` 等状态，失锁会立即中止当前轮次并切回待命。
- **防风控节奏与异常自愈**：每 15 篇随机休息 10–20 秒；话题加载异常优先页内重试，连续失败 2 次记入 12 小时跳过名单；列表空载 45–75 秒重扫；429 限流冷却 3–6 分钟、连续异常 10 次冷却 3 分钟后自动恢复；仅在登录失效时安全停机。
- **更新检测与 Shadow DOM 看板**：优先通过 `Range: bytes=0-3071` 拉取仓库源文件头部比对 `@version`（不支持时自动回退全文拉取）；看板使用 `Shadow DOM` 隔离宿主 CSS，支持自定义停留秒数（1–60 秒）、主题切换、折叠、拖拽定位、日志查看与一键重置。

## 安装方式

### 方式一：直接从仓库 Raw 链接安装（推荐）

1. 在浏览器中安装脚本管理器（推荐 Chrome / Edge + Tampermonkey，亦兼容 Violentmonkey、ScriptCat）。
2. 打开链接安装：[linuxdo-auto-reader.user.js](https://raw.githubusercontent.com/GreenNa717/LinuxDoScript/main/linuxdo-auto-reader.user.js)。
3. 确认安装并允许 `https://challenges.cloudflare.com/*` 域权限（仅用于 `linux.do` 下的人机验证辅助点击；拒绝后其它功能不受影响）。

### 方式二：本地手动导入

复制 [`linuxdo-auto-reader.user.js`](./linuxdo-auto-reader.user.js) 完整内容至脚本管理器新建脚本并保存。脚本以 `@run-at document-start` + `@sandbox raw` 运行，更新后请刷新或重开 `linux.do` 页面。

## 看板与能力边界说明

| 控件 / 功能 | 说明 |
| --- | --- |
| `开始` / `停止` | 启动或暂停自动浏览 |
| `每篇停留秒数` | 设置单篇基础停留时间（`1`–`60` 秒，默认 `5` 秒），实际运行时带随机浮动 |
| `列表扫描模式` | `智能轮换`（`/unseen` → `/new` → `/unread`）或单列表锁定 |
| `长帖深读（连续刷楼层）` | 开启适合刷 `posts_read_count` 与阅读时长；关闭适合快速切换主题刷 `topics_entered` |
| `折叠` / `切到浅色(深色)` | 收起面板或切换主题 |
| 拖拽头部 | 移动面板位置并约束在视口内自动记忆 |
| `重置` | 清空本地已读记录、跳过名单、统计与日志 |
| `检查更新` | 检查 GitHub 最新版本号并提供 `立即更新` / `暂不更新` |

**已知边界与说明**：
- **后台标签页暂停保护**：Discourse 阅读心跳依赖页面可见性；当脚本所在标签页切入后台（`visibilityState === 'hidden'`）时，脚本会暂停自动阅读与计数，避免产生无心跳的无效本地计数，切回前台后自动恢复。如需长期挂机，请保持运行窗口在前台可见（可分屏或置于独立浏览器窗口中不最小化）。
- **Cloudflare 验证限制**：验证框架内脚本在 `document-start` 优先校验 `location.ancestorOrigins` / `document.referrer`，**在任何非 `linux.do` 站点嵌入 Turnstile 时会立即静默退出**，不读取存储、不注入原型钩子、不发送消息。在 `linux.do` 验证等待期间，脚本会尝试模拟坐标渐进指针序列与 `toString()` 签名伪装以点击复选框，但遇到基于浏览器风控评分或交互轨迹熵的托管式挑战时仍可能需要人工点击一次，通过后脚本会自动续跑。

## 本地存储与隐私

脚本不上传任何浏览记录、Cookie 或账号信息。仅在周期检查（每 6 小时最多一次）或手动点击 `检查更新` 时请求本仓库公开源文件头部用于版本比对。本地在 `linux.do` 域名下维护以下键值（异常时依次降级 `sessionStorage` 与内存缓存）：

- `ld-auto-reader-state`：运行状态、扫描模式、深读开关、停留设置、UI 偏好、冷却/等待状态及最近日志
- `ld-auto-reader-visited`：已读帖子 ID（最多 800 条，LRU 淘汰）
- `ld-auto-reader-skipped`：异常帖子临时跳过名单（12 小时 TTL）
- `ld-auto-reader-lock`：跨标签页租约锁辅助心跳（配合 `navigator.locks` 使用）

## 开发与测试

要求 Node.js `>= 20.0.0`（零外部 npm 依赖）：

```bash
# 1. 从 src/ 重新构建单文件脚本并校验语法
npm run build

# 2. 校验源码语法与打包产物是否同步（CI 同款检查）
npm run check

# 3. 运行单元测试（存储、LRU、Web Locks、公告过滤、rAF 节流、Range 更新、CF 隔离与签名）
npm test

# 4. 运行本地无头 Chrome + HTTPS 端到端测试（需要本机安装 Chrome/Chromium 与 OpenSSL）
npm run test:e2e
```

## 免责声明

本项目仅用于个人浏览辅助。请遵守 Linux.do 的社区规则与站点政策，合理设置停留时间，避免高频访问影响网站正常运行。
