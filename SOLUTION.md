# DSH 单窗口多 Profile 解决方案

实现位于 `dsh-source/deepseek-harness-master`，基于上游 `0.3.0-rc.2` 源码。架构说明见 [apps/desktop/docs/profiles.md](dsh-source/deepseek-harness-master/apps/desktop/docs/profiles.md)。

## 行为

- **原生 Profile 定义**：插件集合只来自 `$DSH_HOME/profiles/<id>` 的原生 manifest、patch、lockfile 和依赖。
  `desktop-profiles.json` 只保存显示名称、说明、顺序和默认项。对于元数据里列出但目录还不存在的 Profile，Desktop 在首次启动其 Host 时使用原生初始化流程创建。
- **独立会话数据根**：保留 `desktop` 的原路径（`$DSH_HOME/sessions` 与 `$DSH_HOME/storages`）以兼容已有对话；其他 Profile 使用
  `$DSH_HOME/profile-data/<profileId>/sessions` 与 `.../storages`。Host 进程通过 `DSH_DESKTOP_PROFILE_ID`、`DSH_DESKTOP_SESSION_ROOT`、`DSH_DESKTOP_STORAGE_ROOT` 接收身份与根目录。会话持久化、workspace 和 projection cache 均按 Profile 分开。
- **创建时绑定**：单窗口中的 **Profile** 切换器（preload 的 Shadow DOM 浮层）点击 **新建对话** 时先选择 Profile，再打开该 Profile 的原生新会话草稿。会话由该 Profile 的 Host 创建在它自己的数据根，绑定不可变且随重启保留。
- **自动恢复**：切换器列出所有 Profile 的非空顶层会话及 Profile 标签。点击会话会启动归属 Profile 的 Host 并在同一个窗口打开指定会话；只有正在运行的 Profile 的 Host 存在，切换时旧 Host 在确认空闲后停止。`desktopSession` / `desktopNew` 一次性 URL 意图由 `ui-workspace` 的启动恢复逻辑消费。
- **可变 Profile**：绑定是 Profile 身份，不是不可变插件快照。修改某个 Profile 的插件配置只影响该 Profile，其已绑定对话在该 Profile Host 重启后使用新插件集合。

示例 `$DSH_HOME/desktop-profiles.json`：

```json
{
  "version": 1,
  "defaultProfile": "work",
  "profiles": [
    { "id": "work", "name": "Work", "description": "工作环境" },
    { "id": "coding", "name": "Coding", "description": "开发环境" },
    { "id": "research", "name": "Research", "description": "资料研究" }
  ]
}
```

## 已实现的主要改动

| 文件 | 内容 |
|---|---|
| `apps/desktop/src/profiles.ts` | 原生 Profile 注册/发现/校验；每个 Profile 的数据根；持久化选中 Profile 与可重建的对话目录缓存；Host 行校验 |
| `apps/desktop/src/path.ts` → 实际 `paths.ts` | `DesktopPaths.home` |
| `apps/desktop/src/main.ts` | 按 Profile 启动/停止 Host、注入 Profile 身份与数据根、会话列表刷新、切换 IPC、缓存持久化、切换前空闲检查 |
| `apps/desktop/src/host-process.ts` | `desktop-session-list` 私有控制请求与 `listSessions()` |
| `apps/desktop/src/project-manager` 的调用方式 | 每个 Profile 使用自己的原生目录与 lock；继续复用原生初始化/更新 |
| `apps/desktop/src/preload-app.ts`、`profile-switcher.ts`、`ipc.ts` | 同窗口 Profile 选择器、跨 Profile 对话列表、单窗口内切换 |
| `apps/desktop-host/src/index.ts` | 使用真实 Profile 名称启动；返回该 Profile 的 Session 摘要；Profile 能力环境变量 |
| `packages/bundle/base/cordis.patch.yml` | 使用私有 session/storage 根；让 Desktop 托管的其他 Profile 保留桌面平台账户接入 |
| `packages/client/ui-workspace/src/client/navigation.ts` | 启动时消费 Desktop 选择器的一次性新对话/指定会话意图 |
| `apps/desktop/tests/profiles.spec.ts` | 注册表、隔离根、路径安全、状态缓存与会话缓存测试 |
| `apps/desktop/docs/profiles.md` | 完整设计、数据位置、限制 |

## 验证

已在源码工作区运行：

- `apps/desktop/tests/profiles.spec.ts`：6/6 通过。
- `apps/desktop/tests/host-process.spec.ts`：39/39 通过。
- `apps/desktop/tests/main-startup.spec.ts`：193/193 通过。
- `packages/client/ui-workspace/tests`：596/596 通过。
- `apps/desktop/tsconfig.host.json` 与 `apps/desktop-host/tsconfig.json`：`tsc --noEmit` 无错误。
- `packages/client/ui-workspace/tsconfig.client.json`：`tsc --noEmit` 无错误。
- `apps/desktop` 的 Electron main/preload bundle 成功生成，编译产物包含新增 IPC 与 Profile 切换器。
- `packages/client/ui-workspace/lib/client.js` 重新打包成功，包含 `desktopSession` 启动意图。
- `apps/web` Vite 生产 bundle 构建成功。

## 明确边界

该版本只有 **一个活动 Profile Host**。同一 Profile 内切换对话不会重启 Host；跨 Profile 切换需要当前 Profile 没有运行中或已排期任务，并会停止旧 Host。其他 Profile 的对话不会在后台继续执行。这样保留了现有单 Host 的退出、更新、认证、平台账户与共享纹理生命周期。若需要多个 Profile 的后台任务并发运行，需要在后续把主进程的退出检查、更新锁和共享纹理通道扩展到 Host 池。

**未替换当前正在运行的用户安装**：改动和构建产物都在工作区源码中；用户需按仓库的开发/打包流程启动新构建。当前安装的 `%LOCALAPPDATA%\Programs\DeepSeek Harness` 没有被改动。
