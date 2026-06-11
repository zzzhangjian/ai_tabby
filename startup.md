# Tabby 项目编译、启动与二次开发指南

## 1. 项目概述

**Tabby** 是一个基于 Electron 的现代化终端模拟器，前端使用 Angular 15 框架，整体采用 TypeScript 编写，Webpack 5 构建，Yarn 包管理。项目采用插件化架构，所有功能模块均以插件形式存在。

### 技术栈

| 层面 | 技术 |
|------|------|
| 运行时 | Electron 38 |
| 前端框架 | Angular 15 (JIT 模式) |
| 语言 | TypeScript 4.9 |
| 构建工具 | Webpack 5 |
| 样式 | Sass / SCSS |
| 模板 | Pug (app 级别)、Angular 模板 (插件) |
| 包管理 | Yarn |
| 打包工具 | electron-builder 26 |
| 代码检查 | ESLint + TypeScript ESLint |

---

## 2. 项目目录结构

```
ai_tabby/
├─ app/                                    # Electron 主进程 + 渲染进程入口
│  ├─ lib/                                 # 主进程代码 (app.ts, window.ts, cli.ts 等)
│  ├─ src/                                 # 渲染进程代码 (entry.ts, app.module.ts)
│  ├─ assets/                              # 图标、Logo 等静态资源
│  ├─ patches/                             # 依赖补丁
│  ├─ package.json                         # 应用级依赖
│  ├─ webpack.config.mjs                   # 渲染进程 Webpack 配置
│  ├─ webpack.config.main.mjs              # 主进程 Webpack 配置
│  ├─ tsconfig.json                        # 渲染进程 TS 配置
│  └─ tsconfig.main.json                   # 主进程 TS 配置
│
├─ tabby-core/                             # 核心插件：UI 基础、标签管理、扩展点 API
├─ tabby-terminal/                         # 终端插件：终端模拟 (基于 xterm.js)
├─ tabby-settings/                         # 设置插件：设置页面
├─ tabby-local/                            # 本地终端插件：本地 Shell 和配置文件
├─ tabby-ssh/                              # SSH 插件
├─ tabby-serial/                           # 串口插件
├─ tabby-telnet/                           # Telnet 插件
├─ tabby-electron/                         # Electron 特定功能插件
├─ tabby-web/                              # Web 平台功能插件
├─ tabby-web-demo/                         # Web 演示
├─ tabby-plugin-manager/                   # 插件管理器
├─ tabby-linkifier/                        # 链接识别插件
├─ tabby-community-color-schemes/          # 社区配色方案
├─ tabby-auto-sudo-password/               # 自动 sudo 密码
├─ web/                                    # Web 构建目标
├─ scripts/                                # 构建/维护脚本
│  ├─ install-deps.mjs                     # 安装所有子项目依赖
│  ├─ build-native.mjs                     # 为 Electron 重编译原生模块
│  ├─ build-modules.mjs                    # 构建所有模块 (Webpack)
│  ├─ build-typings.mjs                    # 生成类型定义文件
│  ├─ prepackage-plugins.mjs               # 打包前准备插件
│  ├─ build-windows.mjs                    # Windows 安装包构建
│  ├─ build-macos.mjs                      # macOS 安装包构建
│  ├─ build-linux.mjs                      # Linux 安装包构建
│  ├─ build-docs.mjs                       # 文档构建
│  └─ vars.mjs                             # 公共变量和版本信息
├─ build/                                  # 平台图标、安装器配置
├─ locale/                                 # 国际化翻译文件 (.po)
├─ extras/                                 # 额外工具 (Clink、UAC 提权等)
├─ electron-builder.yml                     # electron-builder 打包配置
├─ webpack.plugin.config.mjs               # 所有插件的公共 Webpack 配置
├─ package.json                             # 根项目配置 (脚本、devDependencies)
└─ yarn.lock                                # 依赖锁文件
```

### 插件内部结构

```
tabby-插件名/
├─ src/                                    # TypeScript 源码
│  ├─ components/                          # Angular 组件
│  │  ├─ foo.component.ts                  # 组件逻辑
│  │  ├─ foo.component.scss                # 组件样式
│  │  └─ foo.component.pug                # 组件模板
│  ├─ services/                            # Angular 服务
│  ├─ api.ts                               # 对外暴露的 API
│  └─ index.ts                             # 模块入口
├─ package.json                            # 含 "tabby-plugin" 或 "tabby-builtin-plugin" 关键字
├─ tsconfig.json                           # TypeScript 配置
├─ tsconfig.typings.json                   # 类型生成配置
└─ webpack.config.mjs                      # Webpack 配置 (引用根 webpack.plugin.config.mjs)
```

---

## 3. 环境要求

### 必需工具

| 工具 | 最低版本 | 用途 |
|------|----------|------|
| Node.js | >= 15 (推荐 22) | JavaScript 运行时 |
| Yarn | 最新版 | 包管理与依赖安装 |
| Git | 最新版 | 版本控制与 tag 获取 |

### 各平台系统依赖

**Windows:**
- 无需额外系统依赖
- 建议安装 Visual Studio Build Tools (用于编译原生模块)

**macOS:**
- Xcode Command Line Tools（用于编译原生模块）
- 无需额外系统依赖

**Linux (Debian/Ubuntu):**
```bash
sudo apt install libfontconfig-dev libsecret-1-dev libarchive-tools \
  libnss3 libatk1.0-0 libatk-bridge2.0-0 libgdk-pixbuf2.0-0 \
  libgtk-3-0 libgbm1 cmake
```

---

## 4. 首次克隆后初始化

### 4.1 克隆仓库（含 tags）

```bash
git clone https://github.com/Eugeny/tabby.git
cd tabby
# 如果是 fork 的仓库，需要拉取上游 tags
git pull --tags upstream master
```

### 4.2 安装依赖（⚠️ 必须先执行）

```bash
yarn
```

> **重要：** 在运行任何 `yarn start`、`yarn run build` 等命令之前，**必须**先执行 `yarn` 安装依赖。如果跳过此步骤，会报 `'cross-env' 不是内部或外部命令` 等错误。

此命令会自动触发 `postinstall` 钩子，按顺序执行：

1. **`patch-package`** — 应用 `patches/` 目录下的依赖补丁
2. **`scripts/install-deps.mjs`** — 依次安装所有子项目依赖：
   - `app/` (Electron 主应用)
   - `web/` (Web 构建)
   - `tabby-core/`、`tabby-terminal/`、`tabby-settings/` 等所有内置插件
   - 在 macOS/Linux 上会在 `node_modules/` 下创建插件的符号链接
3. **`scripts/build-native.mjs`** — 使用 `@electron/rebuild` 为 Electron 版本重新编译原生模块：
   - 重编译范围：`app/`、`tabby-core/`、`tabby-local/`、`tabby-ssh/`、`tabby-terminal/`
   - 涉及的原生模块包括：`node-pty`、`keytar`、`fontmanager-redux`、`serialport` 等

---

## 5. 编译构建

### 5.1 完整构建

```bash
yarn run build
```

等价于：

```bash
npm run build:typings && node scripts/build-modules.mjs
```

**步骤说明：**

1. **`build:typings`** (`scripts/build-typings.mjs`)：为所有内置插件生成 TypeScript 类型定义文件 (`*.d.ts`)，输出到各插件的 `typings/` 目录。

2. **`build:modules`** (`scripts/build-modules.mjs`)：逐个运行 Webpack 构建以下模块：
   - `app/webpack.config.main.mjs` — Electron 主进程
   - `app/webpack.config.mjs` — Electron 渲染进程
   - 所有插件的 `webpack.config.mjs` (tabby-core, tabby-terminal, tabby-settings, ...)
   - `web/webpack.config.mjs` — Web 构建

   构建产物输出到各模块的 `dist/` 目录。

### 5.2 开发模式监听构建

```bash
yarn run watch
```

等价于：

```bash
cross-env TABBY_DEV=1 webpack --progress --color --watch
```

此命令会以开发模式（不压缩、source-map）构建所有模块，并监听文件变化自动重新编译。

### 5.3 各插件单独构建

在任意插件目录下执行：

```bash
cd tabby-terminal
yarn run build    # 生产构建
yarn run watch    # 开发模式 + 监听
```

---

## 6. 启动运行

### 6.1 开发模式启动（推荐）

```bash
yarn start
```

等价于：

```bash
cross-env TABBY_DEV=1 electron app -d --inspect
```

| 参数 | 说明 |
|------|------|
| `TABBY_DEV=1` | 开发模式：从源码目录加载插件、启用 development webpack mode |
| `-d` / `--debug` | 启用调试日志 |
| `--inspect` | 启用 Node.js Inspector (Chrome DevTools) |

启动后可以通过 Chrome 浏览器访问 `chrome://inspect` 调试主进程，或通过 VS Code 的 "Electron: Renderer" 配置调试渲染进程。

### 6.2 调试模式启动（已有构建产物）

```bash
yarn start:prod
```

等价于：

```bash
electron app --debug
```

使用已有的 `dist/` 构建产物启动，不启用 `TABBY_DEV` 模式。

### 6.3 生产模式启动（不调试）

```bash
yarn prod
```

等价于：

```bash
cross-env TABBY_DEV=1 electron app
```

### 6.4 VS Code 调试

项目已配置 `.vscode/launch.json`，提供三种调试配置：

| 配置名称 | 说明 |
|----------|------|
| **Electron: Main** | 启动 Electron 主进程，自动设置 `TABBY_DEV=1`，开启 `--remote-debugging-port=9223` |
| **Electron: Renderer** | 附加到渲染进程调试端口 9223 |
| **Electron: All** | 同时启动主进程和渲染进程调试（复合配置） |

使用方式：在 VS Code 中按 `F5`，选择对应配置即可。

---

## 7. 关键环境变量

| 变量 | 作用 | 典型值 |
|------|------|--------|
| `TABBY_DEV` | 开发模式标志，控制 webpack mode、插件加载路径 | `1` |
| `TABBY_PLUGINS` | 指定额外的插件加载目录 | 插件目录的绝对路径 |
| `TABBY_CONFIG_DIRECTORY` | 指定配置文件的存储目录 | 自定义路径 |
| `ARCH` | 指定构建的目标架构 | `x64`、`arm64`、`armv7l` |
| `BUNDLE_ANALYZER` | 启用 Webpack Bundle Analyzer | 任意非空值 |

### 加载外部插件进行开发

```bash
# 方式一：指定插件目录
TABBY_PLUGINS=$(pwd) yarn start

# 方式二：放在用户插件目录
# 在 Tabby 中点击 Settings → Plugins → Open Plugins Directory
```

只有 `package.json` 中包含 `tabby-plugin` 或 `tabby-builtin-plugin` 关键字的模块才会被自动加载。

---

## 8. 安装包构建

### 8.1 构建流程

打包安装程序需要先完成常规构建，然后执行以下步骤：

```bash
# 1. 先完成常规构建
yarn run build

# 2. 准备插件（复制到 builtin-plugins/ 目录，安装生产依赖）
node scripts/prepackage-plugins.mjs

# 3. 构建对应平台的安装包
node scripts/build-windows.mjs    # Windows: NSIS 安装包 + ZIP 便携版
node scripts/build-macos.mjs      # macOS: DMG + ZIP
node scripts/build-linux.mjs      # Linux: deb/rpm/pacman/AppImage/tar.gz
```

构建产物输出到 `dist/` 目录。

### 8.2 各平台产物

| 平台 | 产物格式 |
|------|----------|
| Windows | `.exe` (NSIS 安装包)、`.zip` (便携版) |
| macOS | `.dmg`、`.zip` |
| Linux | `.deb`、`.rpm`、`.pacman`、`.AppImage`、`.tar.gz` |

### 8.3 签名要求

- **Windows**: 需要代码签名证书 (SMCTL / signtool)
- **macOS**: 需要 Apple Developer ID 证书 + 公证 (Notarization)
- **Linux**: 无需签名

本地开发构建时不签名也能正常运行。

---

## 9. 代码检查与测试

### 代码检查 (Lint)

```bash
yarn run lint
```

等价于：

```bash
eslint --ext ts */src */lib
```

检查所有 `src/` 和 `lib/` 目录下的 TypeScript 文件。

### 文档生成

```bash
yarn run docs
```

使用 TypeDoc 生成 API 文档。

---

## 10. 国际化 (i18n)

翻译文件位于 `locale/` 目录，使用 `.po` 格式。

```bash
yarn run i18n:extract    # 提取待翻译字符串到 app.pot
yarn run i18n:pull       # 从 Crowdin 拉取翻译
yarn run i18n:push       # 推送源字符串到 Crowdin
```

---

## 11. 插件开发要点

### 11.1 插件加载机制

- 开发模式 (`TABBY_DEV=1`)：从源码目录直接加载所有 `tabby-*` 目录中的插件
- 生产模式：从 `builtin-plugins/` 目录或用户插件目录加载
- 插件的 `package.json` 必须包含 `tabby-plugin` 或 `tabby-builtin-plugin` 关键字

### 11.2 插件结构模板

```
my-plugin/
├─ src/
│  ├─ index.ts          # NgModule 默认导出
│  ├─ api.ts            # 对外 API
│  ├─ components/       # Angular 组件
│  └─ services/         # Angular 服务
├─ package.json         # keywords: ["tabby-plugin"]
├─ tsconfig.json
├─ tsconfig.typings.json
└─ webpack.config.mjs   # 引用 ../webpack.plugin.config.mjs
```

### 11.3 可用扩展点

参考以下文件了解可用的 Provider 接口：

- [tabby-core/src/api.ts](file:///d:/github_temp/ai_tabby/tabby-core/src/api.ts) — 核心扩展点 (ToolbarButtonProvider, TabContextMenuItemProvider 等)
- [tabby-settings/src/api.ts](file:///d:/github_temp/ai_tabby/tabby-settings/src/api.ts) — 设置页扩展点
- [tabby-terminal/src/api.ts](file:///d:/github_temp/ai_tabby/tabby-terminal/src/api.ts) — 终端扩展点
- [tabby-local/src/api.ts](file:///d:/github_temp/ai_tabby/tabby-local/src/api.ts) — 本地终端扩展点

---

## 12. CI/CD 流程

GitHub Actions 工作流定义在 `.github/workflows/`：

| 工作流 | 触发条件 | 说明 |
|--------|----------|------|
| `build.yml` | push / PR | Lint 检查 + 三平台矩阵构建 (macOS/Linux/Windows) |
| `release.yml` | tag 推送 | 正式发版构建与发布 |
| `codeql-analysis.yml` | 定期 / PR | CodeQL 安全分析 |
| `docs.yml` | push | 文档构建与部署 |

---

## 13. 常见问题

### Q1: `'cross-env' 不是内部或外部命令` / `'electron' 不是内部或外部命令`

**A**: 这是因为尚未安装项目依赖，`node_modules/` 目录不存在。请先执行：

```bash
yarn
```

安装完成后即可正常运行所有命令。

### Q2: node-gyp 编译原生模块失败 — `gyp ERR! find VS msvs_version does not match this version`

**A**: npm 配置了错误的 Visual Studio 版本（如 `msvs_version=2017`），与当前 Node.js 版本不兼容。

**解决步骤：**

```powershell
# 1. 检查当前配置
npm config get msvs_version

# 2. 如果返回 2017 或其他旧版本，修改为 2022
npm config set msvs_version 2022

# 3. 重新安装依赖
cd app
yarn install
cd ..
```

**或使用环境变量临时指定（单次有效）：**

```powershell
$env:GYP_MSVS_VERSION="2022"
yarn install
```

**前提条件：** 系统需安装 Visual Studio 2022（或 Build Tools）并包含 "Desktop development with C++" 工作负载。

### Q3: Electron 原生模块编译失败 — `MSB8040: 此项目需要缓解了 Spectre 漏洞的库`

**A**: VS2022 缺少 Spectre 缓解库组件，导致 `node-pty` 等原生模块编译失败。

**解决：**

**方案一（推荐）：通过 VS Installer 安装**
1. 打开 Visual Studio Installer → VS2022 → 修改
2. 切换到「单个组件」标签，搜索 **Spectre**
3. 勾选 `MSVC v143 - VS 2022 C++ x64/x86 Spectre-mitigated 库` 并安装

**方案二（快速绕过，调试用）：**
```powershell
$env:GYP_DEFINES="spectre.mitigation=no"
node scripts/build-native.mjs
```

### Q5: yarn install 失败，原生模块编译报错

**A**: 确保安装了对应平台的编译工具链：
- Windows: 安装 Visual Studio Build Tools + Python 3.x
- macOS: `xcode-select --install`
- Linux: 安装 `build-essential` + 上文列出的系统依赖

### Q6: 启动后找不到插件

**A**: 
1. 确认已执行 `yarn run build` 完成编译
2. 开发模式下确认 `TABBY_DEV=1` 环境变量已设置
3. 检查插件的 `package.json` 是否包含 `tabby-plugin` 关键字

### Q7: Electron 启动报错 "Cannot find module..."

**A**: 确认已正确安装依赖并执行了 `yarn postinstall` 来应用补丁和重编译原生模块。

### Q8: TypeScript 类型报错

**A**: 先执行 `yarn run build:typings` 生成类型定义，再重新编译。

### Q9: 如何只编译主进程或渲染进程

**A**: 使用 webpack 指定 config 文件：
```bash
# 仅主进程
npx webpack --config app/webpack.config.main.mjs

# 仅渲染进程
npx webpack --config app/webpack.config.mjs
```

### Q10: 启动后报错 `Bootstrap failed: TypeError: Cannot read properties of undefined (reading 'getRegistryKey')`

**A**: 这是因为 `windows-native-registry` 原生模块加载失败时，`wnr` 变量为 `undefined`，但 `getWinSCPPath()` 未做空值检查直接调用 `wnr.getRegistryKey()`。

**修复内容**（2026-05-28）：
- `tabby-electron/src/services/platform.service.ts`：`getWinSCPPath()` 和 `isProcessRunning()` 增加 `wnr`/`windowsProcessTreeNative` null 守卫
- `tabby-electron/src/shells/wsl.ts`：`provide()` 增加 `wnr` null 守卫，加载失败时返回空数组
- `tabby-electron/src/shells/gitBash.ts`：`provide()` 增加 `wnr` null 守卫，加载失败时返回空数组
- `tabby-electron/src/services/shellIntegration.service.ts`：`isInstalled()`/`install()`/`remove()` 增加 `wnr` null 守卫，不可用时优雅降级

**涉及文件（共 4 处，均使用 `try { var wnr = require('windows-native-registry') } catch {}` 模式）：**

| 文件 | 修复内容 |
|------|----------|
| `tabby-electron/src/services/platform.service.ts` | `getWinSCPPath()` 前置 `if (!wnr) return null`；`isProcessRunning()` 前置 `if (!windowsProcessTreeNative) return false` |
| `tabby-electron/src/shells/wsl.ts` | `provide()` 前置 `if (!wnr) return []` |
| `tabby-electron/src/shells/gitBash.ts` | `provide()` 前置 `if (!wnr) return []` |
| `tabby-electron/src/services/shellIntegration.service.ts` | `isInstalled()`/`install()`/`remove()` 中 `if (!wnr) return` 或 `return false` |

---

### Q11: 关闭多个 Tab 时报错 `TypeError: Cannot read properties of undefined (reading 'getProcessTree')`

**A**: 这是因为 `@tabby-gang/windows-process-tree` 是 `app/package.json` 中的 `optionalDependency`，安装可能被跳过。`require()` 失败被 `try/catch` 吞掉后，`windowsProcessTree` 为 `undefined`，但 `getChildProcessesInternal()` 没有做空值检查就直接调用 `.getProcessTree()`。

**触发路径**：关闭 Tab → `canClose()` → `session.getChildProcesses()` → `pty.getChildProcesses()` → `getChildProcessesInternal()` → `windowsProcessTree.getProcessTree()` → 💥

构造函数 `truePID` Promise 中的 `getChildProcessesInternal()` 也会触发同样的错误（stack trace 中出现了两个完全相同的堆栈）。

**修复内容**（2026-05-28）：
- `tabby-electron/src/pty.ts`：`getChildProcessesInternal()` 中为三个平台的 native 模块调用增加 null 守卫

**涉及文件（共 1 处）：**

| 文件 | 修复内容 |
|------|----------|
| `tabby-electron/src/pty.ts` | `getChildProcessesInternal()` — Windows 平台前置 `if (!windowsProcessTree) return []`；macOS 平台前置 `if (!macOSNativeProcessList) return []`；Linux `psNode.lookup` 回调中 `processes` 增加 `?? []` 兜底 |

---

## 14. 参考链接

- 项目仓库: https://github.com/Eugeny/tabby
- 开发文档: [HACKING.md](file:///d:/github_temp/ai_tabby/HACKING.md)
- 示例插件: https://github.com/Eugeny/tabby-clippy
- Electron 文档: https://www.electronjs.org/docs
- Angular 文档: https://angular.io/docs