# PolarisLauncher

PolarisLauncher is an independent Windows x64 launcher for Minecraft Java Edition. It manages separate game instances, Java installations, mod loaders and mods.

**Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.**

## Authentication and game ownership

Every game launch, including single-player, requires a Microsoft account and a live Java Edition license check. The launcher currently requires online access. A new application ID may need [Minecraft service approval](https://aka.ms/mce-reviewappid) before sign-in can succeed.

1. [Microsoft device sign-in](core/auth.cjs) opens the Microsoft verification page in the system browser. The launcher never asks for a password. Only the refresh token is retained as a credential on disk, encrypted with Windows storage.
2. At sign-in and again before each launch, the main process obtains Xbox and Minecraft credentials, queries the [Minecraft entitlements service](https://minecraft.wiki/w/Microsoft_authentication#Checking_game_ownership) and then fetches the Java profile. The same Minecraft access token is used for both requests. A profile or a subscription label alone is insufficient.
3. [The launch handler](main.cjs) only issues a single-use permit after verification. [The game launcher](core/library.cjs) rejects missing, expired and reused permits before preparing Java. If authentication, ownership or profile checks fail, the launcher stops. A saved name cannot authorize play.

See the [ownership tests](tests/ownership.test.cjs) and [desktop sign-in tests](tests/login.cjs). The tests simulate service responses and do not require a personal account. Run `npm ci` and `npm test` with Node.js 24. On Windows x64, run `npm start` for development or `npm run build` to create a portable application. Game files and user data are excluded from this repository.

## 功能

Windows x64 上的个人 Minecraft Java 版启动器。首页沿用 Polaris Dawn 观星插画，角色掌心悬着方块小岛。首页上，鼠标靠近窗口左边缘中段时展开导航，离开后自动收起。打开下载、实例、模组、设置或玩家档案面板后，导航会持续展开，回到首页后恢复原有设置。点击右下角的版本名称，实例列表会从版本区正上方向上展开。菜单右边界和设置分隔线对齐，长列表可独立滚动，底部保留「新建实例」。

## 开始使用

本机程序是 `dist/PolarisLauncher/PolarisLauncher.exe`。使用 `dist/PolarisLauncher-Windows-x64.zip` 时，先把整个目录解压到一个可写的位置，再打开 EXE。应用依赖同目录的 DLL 和 resources 文件夹。便携包不包含 Minecraft、Java、个人档案或存档。

左上角的星标位于 PolarisLauncher 标题左侧，亮点沿星环循环绕行。鼠标移到「启动游戏」或用键盘聚焦时，按钮边缘会亮起一圈流光。动效关闭时保留静态高亮。系统的减少动态效果偏好同样生效。

1. 点击左侧「下载」或首页的「安装游戏」。先按版本号或玩法选择 Minecraft 版本，再选原版、Fabric、Forge 或 NeoForge，确认加载器版本、实例名称和 Java。自制客户端保留入口。点「更换版本」或按 Esc 可以回到上一步，保留搜索条件和手动输入的名称。
2. 安装会从官方源读取清单，检查 Java，按需下载缺少的 Windows x64 运行环境。取消后可用同样的配置重新安装，已通过校验的文件可以复用。旧版和未发布对应加载器的版本可能缺少可用的组合。
3. 安装完成后在右下角选择实例。点击「登录账号」选择拥有 Java 版的 Microsoft 账号，验证成功后点击「启动游戏」。从「模组」页搜索安装模组，或添加本地可信 JAR。模组开关会在 .jar 和 .jar.disabled 之间切换，保留文件。
4. 「实例」页可以打开实例、存档和日志目录，或修复游戏文件。修复会重新校验游戏资源，不替换个人存档。设置里可以调整配色、背景动效、鼠标视差、侧栏自动隐藏、最大内存、启动后最小化和 Java 路径。修改后点击「保存设置」。

## 版本和 Java 怎么选

- 「推荐版」根据玩法和模组支持情况选择，不随新版本发布自动切换。默认推荐 1.21.1 用于长期生存和生电，1.20.1 适合沿用经典整合包，1.8.9 适合指定旧版本的 PvP 服务器。服务器、存档或整合包有明确要求时请优先遵循。
- 「最新版」单独标注最新正式发布的游戏版本，其他普通正式版标为「稳定版」。切到「测试版」可查看快照、预发布版和候选版。测试版仅可安装原版，建议新建世界体验。
- 选好游戏版本后，各加载器会独立查询可用构建。「暂无适配」代表该加载器没有对应的版本。「读取失败」时可以点开该加载器重试，其他可用选项仍可安装。
- 加载器优先使用[Forge 官方推荐](https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json)。没有官方推荐时，PolarisLauncher 只推荐在检查时已发布满 30 天、并通过对应游戏版本的安装和启动前检查的构建。检查涵盖资源、依赖和启动参数，具体模组组合仍需核对。没有合格推荐时请手动选择。
- Minecraft 1.21.1 当前推荐 NeoForge 21.1.268 和 Fabric 0.20.1。Fabric 还需保留 [Fabric Meta](https://meta.fabricmc.net/v2/versions/loader/1.21.1) 的稳定标记。选择框旁单列最新正式构建，官方推荐与最新版有时会相同。新版发布不会自动替换已安装实例的加载器。
- 下载时或右下角「启动设置」中可以选择 Java。程序自动检测启动器、Minecraft、JAVA_HOME、PATH、注册表和常见 JDK 安装目录，列出版本、位数与来源，选中后显示路径。移动或安装了 Java 后可点「重新检测」，也可「手动添加」并选中 bin 目录里的 java.exe。
- 自动匹配根据游戏版本清单选择相同主版本的 64 位 Java。安装和修复时找不到合适的环境会尝试下载。指定路径随实例保存，例如给旧版选择 Java 8 不影响使用 Java 21 的 1.21.1。旧版启动器的全局 Java 选择会保留到原有实例。

## 从 Modrinth 安装模组

1. 进入「下载 → 下载模组」或「模组 → Modrinth」，检查上方的实例名、游戏版本和加载器。切换此处的实例会同步修改首页当前实例。原版需要先选择或创建 Fabric、Forge 或 NeoForge 实例。
2. 输入英文项目名，或试试「投影」「钠」「小地图」「模组菜单」等常用中文别名。别名表没有覆盖全部项目。可按「生电常用」「建筑工具」「性能优化」等分类浏览。前两类使用精选项目列表，仍会过滤不适合当前实例的项目。
3. 进入项目查看兼容版本、更新记录、截图和安装清单。正式版优先，测试版本会标注。检查目标实例、下载大小和必需前置后点击安装。Modrinth 公开查询与下载无需 Microsoft 账号或 CurseForge 密钥。
4. 启动器递归匹配 Modrinth 声明的必需前置，忽略可选和已内嵌的依赖。已安装的相同文件会复用。停用的模组由你决定何时重新启用。出现明确版本冲突或同名文件时会提示。
5. 下载到实例临时目录后会校验大小和 SHA-512，再读取可识别的 Fabric、Forge 和 NeoForge 模组清单。未锁定的前置可能因此换成兼容版本。调整涉及额外项目、替换原有版本或引入测试版时，会列出更新后的清单。作者漏填的前置、特殊版本表达式和游戏内冲突仍可能需要手动检查。
6. 在「本地模组」中点「检查更新」查询已启用的 Modrinth 模组，点「版本」切换或更新。替换旧文件前会将原件存入当前实例的 `polaris-mods/backup-…` 目录，安装记录保存在 `polaris-mods/installed.json`。手动放置的 JAR 仍可通过开关管理。

「模组 → CurseForge」与「设置 → 配置 CurseForge」仅提供 API Key 的本机加密保存和清除。暂未接入 CurseForge 搜索与下载。

## 玩家档案

启动单人和多人游戏都需要联网验证 Microsoft 账号、Java 版许可和游戏角色。未登录时仍可管理实例和模组。迁移旧版会保留实例和存档。以前使用本地名字创建的世界可能按原 UUID 保存背包、位置和成就，首次用正版角色打开前请备份世界。

PolarisLauncher 已内置自己的公开应用 ID。Microsoft 登录参考了 [PCL 的设备码窗口](https://github.com/Meloong-Git/PCL/blob/main/Plain%20Craft%20Launcher%202/Pages/PageLaunch/MyMsgLogin.xaml.vb#L83-L103)，使用[微软设备授权流程](https://learn.microsoft.com/zh-cn/entra/identity-platform/v2-oauth2-device-code)。

1. 还没有保存 Microsoft 账号时，点击首页右上角「微软登录」。也可以点击玩家名，进入「玩家档案」登录或添加另一个 Microsoft 账号。
2. 启动器会复制设备码，打开系统浏览器。在微软验证页粘贴刚刚生成的设备码，核对应用名称和账号后授权。如果网页未打开，可以回到启动器点「打开微软验证页」。不要与他人分享设备码。
3. 授权后回到启动器，等待 Xbox 账号、游戏服务、游戏许可和 Java 角色验证完成。验证成功后自动选中角色，右上角显示角色名和「Microsoft 正版」。进度面板可以暂时收起，点「查看登录」可返回。
4. 选择玩家名可查看角色头像、UUID、验证状态和上次验证时间。每次启动游戏都会自动刷新授权并重新核验许可和角色。取消选择会保留已保存的账号，「移除此账号」会删除对应的本机记录。旧档案、验证时间、基岩版许可和单独的订阅标记均不能授权启动。
5. 失败时面板会标出中断步骤及原因。已通过微软授权且后续验证失败时，可在同一次运行中「重试验证」。未完成的授权只在主进程内存中保留，最长 10 分钟，过期或退出后需重新登录。读取角色成功后才会写入档案，刷新令牌由 Windows 加密保护。刷新失败时保留原来保存的角色。

「玩家档案 → 登录设置」只在开发者使用自己的、已获准的公开应用 ID 时需要更改。原来的自定义 ID 会保留，点「恢复内置 ID」可切回默认值。更换配置只影响新授权。请勿填写密码、应用密钥或玩家名。微软授权完成后如果游戏服务返回 403，请核对 [Mojang 的应用访问审核](https://aka.ms/mce-reviewappid)。此时尚未查询游戏许可，无法由该错误判断账号是否拥有游戏。

如果在「游戏许可」阶段失败，请检查账号、网络和订阅状态。仅当官方服务返回明确的 Java 版许可时才可继续。部分订阅账号可能没有返回此许可，启动器会停止启动并保留已保存的档案。使用本项目时请遵循 [Minecraft 最终用户许可协议](https://www.minecraft.net/eula) 和[使用指南](https://www.minecraft.net/usage-guidelines)。

## 文件与备份

程序在 EXE 旁边创建 PolarisData。迁移前退出游戏和启动器，备份整个目录。请勿公开自己的数据目录。升级启动器时保留 PolarisData，开发构建和便携包均与个人数据分离。

- `library.json` 保存实例列表、设置和上次选择。
- `instances/<实例 ID>/` 分别保存每个实例的 mods、saves、配置、日志和原生库。
- `shared/` 保存共用的版本文件、游戏库和资源。管理模组时使用对应的实例目录。
- `runtime/` 保存自动下载的 Java。程序优先匹配已安装的环境，无需修改系统变量。
- `providers.json` 在保存下载源配置时生成。不要分享此文件。
- `account.json` 在保存登录配置或账号后生成，包含应用 ID 和本机授权记录。迁移到另一台电脑时请重新登录。

## 开发

使用 Node.js 24 和 npm。在仓库根目录运行 `npm ci`，再用 `npm start` 打开开发版。开发数据存放在 .local。运行 `npm test` 验证核心逻辑，`npm run test:desktop` 在 .scratch/ui 验证桌面交互，`npm run build` 生成 Windows 目录和压缩包。构建前先关闭这个目录中的启动器。独立验证可先运行 `node tools/build.cjs --stage`，再运行 `node tests/desktop.cjs --stage`，仅在 .scratch/stage 创建测试档案。附加 `--market` 会在这个隔离目录实际搜索并下载 Modrinth 模组，命令为 `node tests/desktop.cjs --stage --market`。

界面使用 Electron、CSS 和 Canvas。安装与启动基于 [XMCL](https://github.com/Voxelum/minecraft-launcher-core-node)。模组搜索与依赖处理参考 [PCL 的搜索实现](https://github.com/Meloong-Git/PCL/blob/main/Plain%20Craft%20Launcher%202/Modules/Resource/ResourceSearcher.vb)、[Modrinth 版本接口](https://docs.modrinth.com/api/operations/getprojectversions/) 与 [Prism Launcher 的模组下载流程](https://prismlauncher.org/wiki/getting-started/download-mods/)。交互设计参考 [X Minecraft Launcher](https://github.com/Voxelum/x-minecraft-launcher) 和 [动态壁纸示例](https://github.com/Slubs/lively-wallpaper)。[NeoForge 官方文档](https://docs.neoforged.net/user/docs/client/)也说明了分开维护不同模组配置的方式。
