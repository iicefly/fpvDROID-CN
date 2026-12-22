# fpvDROID（中文汉化版）

> **本项目基于上游 [Auburn/fpvDROID](https://github.com/Auburn/fpvDROID) 汉化而来**，并在其基础上完成 Web 端功能对齐与 Electron 桌面壳封装。
> 原项目协议为 **GPL-2.0**（wifi-sdr 为 GPL-2.0-only）；第三方来源与致谢见文末及 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
> 底层扫描规则、DVR 选型等技术细节见 [docs/development.md](docs/development.md)（上游英文技术文档）。

## 这是什么

fpvDROID 把一台带 USB 3 接口的 Android 手机（或浏览器 / 桌面壳）变成 FPV 图传接收机：插入一颗 RTL8812BU
芯片的 USB Wi-Fi 网卡，即可观看 5.8 GHz 模拟或 HDZero 图传。上游用 240fps 相机实测的玻璃到玻璃延迟：
首帧 9 ms，平均 17 ms。

- 支持模拟视频与 HDZero；DJI、Walksnail 信号只在频谱页显示，应用暂不解码。
- 本机汉化分支面向 Android 手机；Web 端与桌面壳参照 Android 端界面补齐功能。

## 硬件要求（译自上游）

- Android 10 及以上、带 USB-C 且支持 USB 3 的手机；
- 一颗 Realtek RTL8812BU 芯片的 USB 3 网卡（如 Comfast 通用款）；也可识别 TP-Link Archer T4U v3、T3U、T3U Plus，
  其中 T3U 两款尚未实测，欢迎反馈；
- 一条 USB 3 OTG 转接头或线材：图传需要 USB 3，链路只跑到 USB 2 时应用会提示；
- 已测机型：Pixel 8 Pro、Pixel 7a、LG G7+。网卡占用 USB-C 口，观看时无法同时有线充电。

## 下载产物

Release 资产在 GitHub Releases 页面提供：

| 产物 | 平台 / 架构 | 说明 |
|---|---|---|
| [Android APK](https://github.com/iicefly/fpvDROID-CN/releases/download/v0.1.2-zh.1/fpvDROID-zh-0.1.2-android-arm64.apk) | arm64-v8a，Android 10+ | debug 签名，可直接装机核对中文界面 |
| [macOS DMG](https://github.com/iicefly/fpvDROID-CN/releases/download/v0.1.2-zh.1/fpvDROID-zh-1.0.0-mac-arm64.dmg) | Apple Silicon（arm64） | Electron 壳，**未签名、未公证**，首次打开需在系统设置中允许 |
| [Windows EXE](https://github.com/iicefly/fpvDROID-CN/releases/download/v0.1.2-zh.1/fpvDROID-zh-1.0.0-win-x64.exe) | x64 | Electron 壳 NSIS 安装包，**未签名**，首跑 SmartScreen 需手动允许；网卡先按站内「网卡驱动设置」绑 WinUSB 驱动 |
| [Web 在线站点](https://iicefly.github.io/fpvDROID-CN/) | Chrome / Edge 新版 | 经 GitHub Pages 自动部署的 HTTPS 站点，浏览器直接打开即可（见下文「在线部署」） |
| [Web 站点压缩包](https://github.com/iicefly/fpvDROID-CN/releases/download/v0.1.2-zh.1/fpvDROID-zh-web-site.zip) | 任意现代浏览器（Chrome / Edge） | 含 WASM 的静态站点，解压后用本地静态服务器打开 |

> Web / WebUSB 路线下，Windows 首次使用需先用 Zadig 把网卡替换为 WinUSB 驱动（站点内「网卡驱动设置」有引导）；
> Linux 需屏蔽内核对该网卡的驱动占用并配置 udev 规则；macOS 无需额外设置。

## 分支说明

| 分支 | 用途 | 状态 |
|---|---|---|
| `main` | Web 端 UI 对齐 Android；Electron WASM/WebUSB 桌面壳基线；本中文说明文档 | 主线基线 |
| `native/desktop-radio-probe` | 隔离的原生 radio macOS 编译探针：线程 ID 跨平台垫片，用于验证原生路线在 macOS 的真实阻塞点；后续 N-API 封装前的探路，**不回主线** | 实验隔离 |
| `android/zh-translation` | Android 全量汉化：`strings.xml` 默认值中文化、Kotlin 频段/频谱标签对齐 Web、场景测试断言与截图 fixture 同步 | 汉化主线 |

本地原生改动与已验证成果隔离：新的原生开发在独立分支进行，不影响 `main` 上的 WASM/WebUSB 产物。

## Web 端相对上游增补 / 对齐的功能

上游原 Web 版只有「信道」一页的连接、扫描与结果列表。本仓库参照 Android 端补齐了以下页面与控制：

- **离线浏览入口**：无网卡时点「浏览界面」进入预览态，可查看全部功能页；预览态不向硬件下发指令。
- **Android 式菜单布局**：左侧一级菜单（信道 / 频谱 / 画面 / 图像 / 信号 / 录像），右侧为二级内容；
  底部悬浮预览小窗与状态行（状态点 + 标题 + 详情），皮肤配色与开孔遮罩对齐 Android。
- **信道**：模拟 / HDZero 观看系统切换；模拟频段选择器（A / B / E / F / R / L），HDZero 仅保留 Raceband / Lowband 两组及其信道表；
  扫描与结果列表、扫描进度，点击信道调谐（HDZero 信道按 HDZero 解码）。
- **频谱**：扫频、信号系统切换（模拟 / DJI / HDZero）、DJI 型号（V1/V2、O3、O4）、频段信道刻度；
  数字图传与 Wi-Fi 色块、接收电平折线；在播信号 chips（点击调谐载波）与 Wi-Fi chips（占用中 / 空闲），数字图传给出不可观看提示。
- **画面**：画幅 4:3 / 16:9、适配方式（保持比例 / 拉伸填满 / 裁剪填满）、缩放、眼镜双目，
  以及瞳距、水平偏移、垂直偏移；眼镜模式使用独立缩放滑块；亮度自动 / 手动。
- **图像**：梳状滤波、平滑扫描线、低延迟分片、HDZero OSD 开关、HDZero 坏块保持。
- **信号**：采样率、增益、分集、双天线信噪比、DSP 负载、解码负载、丢块、重启、链路状态与 USB 2/3 链路速度读数；
  采样率 40 / 20 MS/s、偏移调谐、盲点修复、增益自动 / 手动、分集关闭 / 合并 / 最佳；
  过载 / 跟不上时给出处置建议（关闭梳状滤波或平滑扫描线、分集设为最佳或关闭、必要时降到 20 MS/s）。
- **录像**：开始 / 停止录制、自动录像、画质码率（省流 / 均衡 / 高清 / 自定义 Mb/s）、录制状态与时长；
  浏览器 MediaRecorder 输出 WebM（VP8 / VP9），文件名仅保留时间戳，保存到浏览器下载目录。
- **全界面中文化**。
- **Electron 桌面壳**：本地静态服务 + COOP/COEP 跨域隔离头（WASM pthread / SharedArrayBuffer 所需），
  localhost 作为安全上下文支持 WebUSB。

## 目录结构

```
android/            Android 应用（Kotlin + 原生 CMake/NDK）
  app/src/main/res/values/strings.xml   界面文案（汉化主位置）
  app/src/test/                         Robolectric 场景测试 + 离屏截图样图
web/                Web 端（Emscripten/WASM + WebUSB），site/ 为静态页面
native/             原生 radio / 解码器 / DSP（C++，桌面工具与 Android .so 共用）
desktop/electron/   Electron 桌面壳（本地静态服务 + COOP/COEP 隔离头）
third_party/        libusb、wifi-sdr（含嵌套 devourer）
docs/               开发文档、扫描与频谱规则、DVR 技术说明
scripts/            build-android / build-web / build-desktop 等构建脚本
```

## 本地构建

### 工具链（macOS arm64 实测）

上游规范环境是 `shell.nix`（`nix-shell`）；在未装 nix 的 Mac 上按下面清单手动搭建。

| 组件 | 版本 / 要求 | 说明 |
|---|---|---|
| JDK | 17（openjdk@17） | Kotlin `jvmTarget=17`，`sourceCompatibility=17` |
| Gradle | 8.11.1 | AGP 8.10.1 最低要求；8.10.2 会被 AGP 拒绝 |
| Android SDK | platform android-35、build-tools 35.0.1、platform-tools | `compileSdk=35`、`targetSdk=35`、`minSdk=29` |
| NDK | 28.2.13676358 | 可用环境变量 `FPVDROID_NDK_VERSION` 覆盖 |
| CMake | 3.31.6（SDK 内置，自带 ninja） | 不要用 Homebrew 的 CMake 4.x |
| mipsel binutils | 2.47（`mipsel-linux-gnu-as/ld/objcopy`） | 前缀默认 `mipsel-linux-gnu-`，可用 `FPVDROID_MIPS_PREFIX` 覆盖 |
| AGP / Kotlin | AGP 8.10.1 / Kotlin 2.1.21 | — |

每次新开 shell 需显式导出（shell 状态不跨命令保留）：

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=~/Library/Android/sdk
export ANDROID_SDK_ROOT=~/Library/Android/sdk
```

`android/local.properties` 写入 `sdk.dir=<SDK 路径>`，该文件被 `.gitignore` 忽略，不提交。

### 子模块初始化

```sh
git submodule update --init third_party/libusb third_party/wifi-sdr
git -C third_party/wifi-sdr submodule update --init external/devourer
```

### Android APK

```sh
cd android
gradle --no-daemon :app:assembleDebug
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
```

- 默认只编 `arm64-v8a`；出模拟器 x86_64 包：`gradle :app:assembleDebug -Pabi=x86_64`。
- Release：`:app:assembleRelease`；签名需要仓库密钥环境变量 `FPVDROID_KEYSTORE`（base64 PKCS12）与
  `FPVDROID_KEYSTORE_PASSWORD`，未设置时回退调试密钥。

### 测试

应用自身代码在 JVM 单测里跑（Robolectric），原生侧用 stand-in 替身，**不依赖 NDK/CMake/mipsel**：

```sh
cd android
gradle :app:testDebugUnitTest                                          # 全部场景测试
gradle :app:testDebugUnitTest --tests com.fpvdroid.app.MenuScreenshotTest -Pshots=/tmp/menu
# 截图样图输出到 /tmp/menu/*.png（默认 build/menu-shots）
```

### Web 端

```sh
scripts/build-web.sh        # Emscripten 编 libusb + wifi-sdr → fpvdroid.js/.wasm → build/web/site
node web/serve.mjs         # http://127.0.0.1:8080（带 COOP/COEP 跨域隔离头）
```

#### 在线部署（GitHub Pages）

`.github/workflows/pages.yml` 在每次推送到 `main`（或手动触发）时，用 nix 的 web 工具链从源码重新编译 WASM，把 `build/web/site` 发布到 GitHub Pages。

- **一次性设置**：仓库 **Settings → Pages → Source** 选择 **GitHub Actions**（工作流无法替你改这一项）。
- **访问地址**：部署完成后为 `https://iicefly.github.io/fpvDROID-CN/`（HTTPS，满足 WebUSB 所需的安全上下文）。
- **浏览器要求**：仅支持 **Chrome / Edge** 新版；Safari、Firefox 不支持 WebUSB，无法认领网卡。
- **跨电脑使用**：在这台 Mac、其他 Mac 或 Windows 上，打开同一 HTTPS 地址 → 插网卡 → 在浏览器设备选择器中授权即可，无需安装套壳应用。
  - macOS 无需额外驱动；Windows 首次使用需先按站内「网卡驱动设置」用 Zadig 把网卡替换为 WinUSB 驱动；
  - WebUSB 授权按「浏览器 + 来源地址」记住，换浏览器、清除站点数据或地址变化后需重新选一次设备；
  - 不能双击 `index.html`（file:// 非安全上下文），也不要用局域网 IP 直连；COOP/COEP 跨域隔离由站内 `coi-serviceworker.js` 在 Pages 上补头（GitHub Pages 本身不发这两个头，首次进入会自动刷新一次）。

### Electron 桌面壳

```sh
scripts/build-web.sh                          # 1. 先出 Web 站点
cd desktop/electron
ELECTRON_MIRROR="https://registry.npmmirror.com/-/binary/electron/" npm install
npm run dev                                   # 2. 开发态开桌面窗口
npm run dist                                  # 3. 打包：macOS arm64 .dmg / Windows x64 NSIS
```

产物在 `desktop/electron/dist/`。运行时壳先找打包进 `resources/renderer` 的站点，
再回退开发路径 `../../build/web/site`。WebUSB 枚举 / 认领走 Chromium 设备选择器；
当前壳未接原生 libusb 回退。

### 原生桌面工具

```sh
scripts/build-desktop.sh    # kp_replay / kp_live / kp_sim / kp_gen 及原生单测（ctest）
```

该脚本在 nix-shell 环境下运行；macOS 原生 radio 探针见 `native/desktop-radio-probe` 分支。

## 汉化口径

- **主位置**：`android/app/src/main/res/values/strings.xml`；Kotlin 内硬编码标签见 `Settings.kt`（频段长名）、
  `Spectrum.kt`（信号类型）。Web 端文案以 `web/site/` 为准，两端对齐。
- **保留占位符与复数结构**：`%1$.0f`、`%1$d`、plurals 的 `one/other` 结构不改动，只译文本。
- **不译（保留英文 / 缩写）**：
  - 系统 / 芯片名：DJI、HDZero、Wi-Fi、NTSC、PAL；
  - 信道号：R1、L3、CHx 等；频段名 Raceband、Lowband 保留；
  - 单位：MHz、MS/s、dB；
  - 原生层诊断报文（如 `bulk transfer timed out while loading firmware`），属底层报错原文，不翻译。
- **频段译名**：R 保留 Raceband；L 保留 Lowband；A / B / E / F 译为「X 组」。
- **测试跟随文案**：场景测试断言与界面中文同步；截图 fixture 统一通过 `str(R.string.*)` 取资源，
  不在测试里硬编码中文字面量，保证样图与真实界面口径一致。

## 已知限制

- Debug APK 仅 `arm64-v8a`；x86_64 模拟器需加 `-Pabi=x86_64` 重出。
- 桌面壳当前为 WASM/WebUSB 路线；把原生 `native/radio` 直接编进 Electron 主进程尚未完成，阻塞点在探针分支验证。
- macOS 包未做 Apple 开发者证书签名与公证；分发给他人前需补签名 / 公证流程。
- Release 内的 APK 为 debug 签名、DMG 为未签名开发包，仅用于核对功能与界面，不作为正式发布。
- 本仓库为独立新建仓库（非 GitHub fork），页面不显示「forked from」，也无上游一键同步按钮。

## 远端与同步

- `origin` → `Auburn/fpvDROID`（上游，仅拉取更新，未推送）
- `mine` → `iicefly/fpvDROID-CN`（本仓库，后续推送走这里）

```sh
git push mine android/zh-translation     # 推送当前分支
git fetch origin                         # 拉上游更新后手动合并 / rebase
```

## 许可与致谢

沿用上游 **GPL-2.0**。以下来源译自上游 Credits：

- [kepyur](https://github.com/gilankpam/kepyur)：本项目 fork 自它，也是 HDZero 解码器的来源；
- [hdzero-goggle](https://github.com/hd-zero/hdzero-goggle)：OSD 字体（MIT，见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)）与 OSD 布局来源；
- [Play RX](https://github.com/scerstt/PlayRX)：Windows 接收机，平滑扫描线、双天线合并、信道旁调谐与更稳的 USB 流媒体来源；
- [wifi-sdr](https://github.com/snokvist/wifi-sdr) 与 [devourer](https://github.com/OpenIPC/devourer)：让网卡输出原始射频采样；
- [FPVDesktopWiFiReceiver](https://github.com/Pwn3dP4nd4/FPVDesktopWiFiReceiver)：数字信号检测器与 Wi-Fi 标记思路来源。
