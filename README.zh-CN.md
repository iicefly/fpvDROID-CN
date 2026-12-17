# fpvDROID（中文汉化与二次开发说明）

> 本仓库基于上游 [Auburn/fpvDROID](https://github.com/Auburn/fpvDROID)（GPL-2.0）二次开发：
> 完成 Android 界面中文化，补齐 Web 端功能对齐，并搭建 Electron 桌面壳。英文原始说明见 [README.md](README.md)，
> 底层规则与测试细节见 [docs/development.md](docs/development.md)。

fpvDROID 把一部 Android 手机变成 FPV 图传接收机：插入 RTL8812BU 芯片的 USB Wi-Fi 网卡，即可观看
5.8 GHz 模拟或 HDZero 图传。本仓库在其之上做了中文本地化、Web/桌面端对齐与原生可行性探针。

## 分支说明

| 分支 | 用途 | 状态 |
|---|---|---|
| `main` | Web 端 UI 对齐 Android；Electron WASM/WebUSB 桌面壳基线 | 主线基线 |
| `native/desktop-radio-probe` | 隔离的原生 radio macOS 编译探针：线程 ID 跨平台垫片，用于验证原生路线在 macOS 的真实阻塞点；后续 N-API 封装前的探路，**不回主线** | 实验隔离 |
| `android/zh-translation` | Android 全量汉化：`strings.xml` 默认值中文化、Kotlin 频段/频谱标签对齐 Web、场景测试断言与截图 fixture 同步 | 汉化主线 |

本地原生改动与已验证成果隔离：新的原生开发在独立分支进行，不影响 `main` 上的 WASM/WebUSB 产物。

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

### Electron 桌面壳

```sh
scripts/build-web.sh                          # 1. 先出 Web 站点
cd desktop/electron
ELECTRON_MIRROR="https://registry.npmmirror.com/-/binary/electron/" npm install
npm run dev                                   # 2. 开发态开桌面窗口
npm run dist                                  # 3. 打包：macOS arm64 .dmg / Windows x64 NSIS
```

产物在 `desktop/electron/dist/`。运行时壳先找打包进 `resources/renderer` 的站点，
再回退开发路径 `../../build/web/site`。WebUSB 枚举/认领走 Chromium 设备选择器；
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
- **不译（保留英文/缩写）**：
  - 系统/芯片名：DJI、HDZero、Wi-Fi、NTSC、PAL；
  - 信道号：R1、L3、CHx 等；频段名 Raceband、Lowband 保留；
  - 单位：MHz、MS/s、dB；
  - 原生层诊断报文（如 `bulk transfer timed out while loading firmware`），属底层报错原文，不翻译。
- **频段译名**：R 保留 Raceband；L 保留 Lowband；A / B / E / F 译为「X 组」。
- **测试跟随文案**：场景测试断言与界面中文同步；截图 fixture 统一通过 `str(R.string.*)` 取资源，
  不在测试里硬编码中文字面量，保证样图与真实界面口径一致。

## 已知限制

- Debug APK 仅 `arm64-v8a`；x86_64 模拟器需加 `-Pabi=x86_64` 重出。
- 桌面壳当前为 WASM/WebUSB 路线；把原生 `native/radio` 直接编进 Electron 主进程尚未完成，
  阻塞点在探针分支验证。
- macOS 包未做 Apple 开发者证书签名与公证；分发给他人前需补签名/公证流程。
- 本仓库为独立新建仓库（非 GitHub fork），页面不显示「forked from」，也无上游一键同步按钮。

## 远端与同步

- `origin` → `Auburn/fpvDROID`（上游，仅拉取更新，未推送）
- `mine` → `iicefly/fpvDROID`（本仓库，后续推送走这里）

```sh
git push mine android/zh-translation     # 推送当前分支
git fetch origin                         # 拉上游更新后手动合并 / rebase
```

## 许可与致谢

沿用上游 **GPL-2.0**（wifi-sdr 为 GPL-2.0-only）。解码器、OSD 字体、天线分集等来源与致谢
见上游 [README.md](README.md) 的 Credits 段落与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
