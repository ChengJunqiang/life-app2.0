# Life App

Vue 3 + TypeScript + Vite + Capacitor 7 手机客户端，与电脑端 `life-web` 共用现有 `life-api`。iPhone 和 Android 使用同一套业务页面，原生工程分别位于 `ios/` 和 `android/`。

## 数据与功能

```text
iPhone / Android App ── HTTP / HTTPS ── life-api ── MySQL
电脑 life-web       ── HTTP / HTTPS ──────┘     └── Redis 登录会话
```

- 密码登录、原生 App 生物识别快捷登录、后台锁定、退出和登录过期处理。
- 云端新增记账、账目明细、筛选、分页、查看、修改和删除。
- 年度/月度收入支出、结余、12 个月趋势和月度支出分类。
- 有财务明细权限的普通用户可在底部「分析」查看个人支出报告，按分类、支付方式或交易项目查看去向，按日、周或月查看趋势。点按排行或柱形可查看对应明细。
- 分类和支付方式读取服务端数据字典，统计沿用 Web 版的接口与口径。
- 登录后选择「咖啡」查看个人咖啡统计。没有财务权限的账号登录后直接进入该页。首次使用时，在同一环境的 EatWhat 中选择「关联 Life」→「生成关联码」，保持登录，在 5 分钟内将一次性关联码填入 Life。关联一次即可在 App 和网页共用。
- 咖啡统计按周、月、年展示自制和外购杯数、饮用天数、偏好排行及高分回顾。月历从周一开始，今天有描边，喝过咖啡的日子各标一杯。周和年视图保留杯数趋势图。可按风味筛选并查看手记详情。管理员也只能查看自己关联账号的记录。解除关联不会删除 EatWhat 手记。

登录后可在底部“设置”中切换“隐藏收入”，首次使用默认开启，并按账号在本机记住选择。隐藏期间不展示收入明细、收入合计、收入趋势及相关结余；账目页默认查询支出，仍可筛选转入、转出。关闭后恢复全部类型及收入查看、录入。

此偏好不会修改或删除云端记录。本机只为该偏好保存一个布尔值。

业务数据只通过 API 读写，不在 App 中保存账目数据库，没有 IndexedDB、离线队列或手动同步。App 不保存密码。未开启原生快捷登录时，会话只保存在当前进程内存中，冷启动需重新登录。断网不能提交记账；保存得到服务端确认后才显示成功。对于写入超时等无法确认结果的情况，应先查询账目确认，再决定是否重试，避免重复记账。

旧版本已经写入 IndexedDB 的内容不会自动上传，也不会在升级时删除。如果旧 App 中有尚未上传的账目，请在更换客户端前保留原始数据并单独安排导出迁移。

## 生物识别快捷登录

在已录入生物特征的手机上首次用密码登录后，可选择开启快捷登录。也可以进入「设置 → 登录与安全」开关此功能。普通浏览器继续使用密码登录。

- 请先更新配套的 `life-api`，再更新 App。旧版只保存了 12 小时会话，升级后首次需要输入密码并完成一次生物验证。Web 登录不受影响。
- Android 使用 Android Keystore 创建不可导出的签名私钥，每次签名都通过系统强生物识别授权。iOS 真机使用 Secure Enclave 签名，Keychain 里的密钥引用绑定本机和当前生物特征集。App 不向服务器发送指纹、人脸或私钥。
- Android 上能解锁屏幕的人脸不一定能用于快捷登录。点击开关会重新检测并显示原因。若提示需要录入，可点「前往系统设置」添加符合要求的指纹或人脸。返回 Life 后会自动复查，再点开关并通过系统验证才会开启。
- 本机已录入且符合要求的生物特征都可以通过验证。每个环境和服务地址仅保存最近一次授权的账号凭证。Web 存储仅记录偏好及待清理标志。原生桥接日志已禁用。
- 冷启动、进入后台满 5 分钟或遇到会话过期时，App 获取一次性验证请求。系统验证身份后用本机私钥签名，服务端验证签名并签发新的 12 小时会话。App 再请求 `GET /life/auth/info` 确认账号和最新权限。仅在内存里保留普通会话。
- 设备绑定从首次登记或最近一次成功生物登录起有效 90 天。修改密码、账号被删除、设备绑定失效或系统使密钥失效时，需用密码重新绑定。主动退出或关闭开关会删除本机密钥并请求服务端解除绑定。切换账号也会清除旧的本机密钥。
- 取消验证、网络失败、限流或一次性请求过期时可以重试。后台锁定会保留草稿，退出改用密码会清除草稿。会话过期后并发请求共用一次验证，查询至多重试一次，记账写入需用户确认后再提交。
- 当前云端 API 使用 HTTP。一次性签名无法加密网络传输，密码、会话、设备登记请求和账目仍有被截获或篡改的风险。部署 HTTPS 网关后，请切换到 HTTPS。

真机回归时，分别验证首次同意和拒绝、冷启动、取消与重试、后台未满和已满 5 分钟、断网、修改生物特征、会话过期、关闭开关及退出后重启。确认应用切换器不显示账目，锁定期间无法操作已打开的编辑表单。

## 默认 API 与开发覆盖

App 按 Vite 模式选择 API，登录页面无需填写地址。只在需要覆盖默认值时设置对应变量。

| 环境 | 选择方式 | 默认基础地址 | 覆盖变量 |
| --- | --- | --- | --- |
| DEV | 默认，或 `LIFE_APP_ENV=dev` | `http://123.56.173.230/life-api-test` | `VITE_API_BASE_URL` |
| PROD | `LIFE_APP_ENV=prod` 或 `--mode prod` | `http://123.56.173.230` | `VITE_PROD_API_BASE_URL` |

DEV 登录请求走 `/life-api-test/life/auth/login`，PROD 走 `/life/auth/login`。两者共用一个 IP。旧的 `.env.local` 或打包脚本如果把 `VITE_API_BASE_URL` 设为裸 IP，请删掉该覆盖。Vite 会拒绝与所选环境不匹配的阿里云路径。

使用 Node 20 或更新版本，在此目录安装依赖：

```bash
npm ci
```

本地热重载可在 `.env.development.local` 中指定本机 API，避免开发地址进入安装包。

```dotenv
VITE_API_BASE_URL=http://127.0.0.1:3081
```

配置的是 API 服务的基础地址，**不要追加 `/life`**，客户端会自行追加各业务路径。如果 HTTPS 反向代理统一使用路径前缀，可填写 `https://example.com/api`，使后端业务路径成为 `/api/life/...`。不要填写 MySQL 连接地址、数据库账号或密码。Vite 环境变量会进入前端资源，不能存放秘密。

修改环境文件后需要重启开发服务。已有安装包需要重新构建并同步原生资源。除上述阿里云地址外，打包时只接受 HTTPS 服务地址。

开发构建还允许 `localhost`、`127.0.0.1`、`::1` 和 Android 模拟器宿主 `10.0.2.2` 的 HTTP API。iOS 模拟器可用 `http://127.0.0.1:3081`；真机的 `localhost` 指手机本身，开发覆盖应使用可访问的 HTTPS 地址。原生 ATS、Android 明文流量和 WebView 策略独立生效；客户端策略不会允许任意 HTTP 或关闭证书验证。

## Web 开发与非构建检查

```bash
npm run web
npm run typecheck
npm test
```

Web 开发地址默认为 `http://localhost:5174`。也可以从上一级目录执行 `npm run app:web`。

自动化测试使用模拟 API，不连接阿里云、不读写真实数据库。类型检查及模拟测试通过，不等于云端部署或手机运行验证。

## PROD 皮肤与 API

普通运行和打包默认使用测试配色。正式环境使用「松绿工作台」配色。PROD 单独读取 `.env.prod.local` 或命令行中的 `VITE_PROD_API_BASE_URL`，不会继承 DEV 的覆盖。

```bash
LIFE_APP_ENV=prod npm run web           # 浏览器运行
LIFE_APP_ENV=prod npm run dev:ios       # iOS 热重载
LIFE_APP_ENV=prod npm run dev:android   # Android 热重载
LIFE_APP_ENV=prod npm run build         # 构建 Web 资源
LIFE_APP_ENV=prod npm run cap:sync      # 构建并同步到 iOS / Android
```

也可以给 Vite 传 `--mode prod`，例如 `npm run web -- --mode prod`。切换环境时，请重启当前热重载服务。`npm run preview` 使用 `dist/` 中已构建好的环境和皮肤。

## 双平台原生工程

DEV 和 PROD 可以在同一台手机上同时安装。首次安装独立 DEV 版需要重新登录并按需开启生物识别。旧 DEV 版曾使用正式版标识 `com.life.mobile`，安装新 DEV 版不会覆盖旧 DEV 版。

| 环境 | 桌面名称 | Android applicationId / iOS Bundle ID |
| --- | --- | --- |
| DEV | Life Dev | `com.life.mobile.dev` |
| PROD | Life | `com.life.mobile` |

`capacitor.config.ts` 按同步的 `dist/` 资源选择名称和应用标识，热重载时按正在运行的 Vite 环境选择。切换环境后，请重新同步对应平台再打包。只有 `prod` 模式使用正式版标识和 API，Vite 默认的 `production` 模式仍使用 DEV。iOS 真机签名需覆盖对应的 Bundle ID。

Android Debug 和 Release 都只允许向 `123.56.173.230` 发出 HTTP 请求。使用默认云端地址时，打包页面的 `connect-src` 只允许应用自身和所选环境的 API 路径。Capacitor 根据同步的页面策略启用混合内容，HTTPS 配置无需此例外。按主机限制明文连接需要 Android 7.0（API 24）或以上，使用 HTTPS 的安装包仍支持 API 23。

发布配置不依赖电脑开发服务器。iOS 和 Android 工程源码都应纳入 Git，Pods、Gradle 输出、复制的 Web 资源、个人签名和本机 SDK 路径由 `.gitignore` 排除。

如需补建缺失的工程：

```bash
npm run cap:prepare
# 或只准备一个平台
npm run cap:prepare -- android
```

此命令只生成原生工程及 Android 依赖描述，不编译、不同步旧 Web 包，也不覆盖已有工程。原生工程未包含本次功能的已构建资源，第一次运行前仍需完成下面的构建与同步。

**以下命令会构建 Web 资源或原生应用，需在准备好工具链后由你明确启动。**

准备发布资源并同步到两个平台：

```bash
npm run cap:sync
npm run cap:ios
npm run cap:android
```

`cap:sync` 包含 Web 构建和 Capacitor 同步。随后在 Xcode / Android Studio 中运行、签名或打包。iOS 使用 Xcode 和 CocoaPods，当前工程最低 iOS 15.4（账目表单使用 WebView 原生支持的 HTML 对话框）。Android 使用 Android Studio、JDK 21 和 Android SDK 35。签名证书、Apple Team、Android keystore 等由本机工具链配置，不写入仓库。

开发时启动模拟器并使用热重载（也会进行原生编译）：

```bash
npm run dev:ios
npm run dev:android
```

默认热重载页面地址为 iOS 模拟器 `127.0.0.1:5174`、Android 模拟器 `10.0.2.2:5174`。真机可通过 `LIFE_APP_HOST` 指定电脑局域网地址，例如 `LIFE_APP_HOST=192.168.1.20 npm run dev:ios`；该变量控制页面热重载地址，不是 API 地址。退出时脚本清理原生配置中的热重载 `server.url`；发布前仍应重新执行 `cap:sync`，确保复制的是当前发布资源。

## 接入现有 life-api

使用现有接口，无需新增 `/life/sync/*`：

| 功能 | 接口 |
| --- | --- |
| 登录图形验证码 | `POST /life/auth/captcha` |
| 登录 / 当前用户 / 退出 | `POST /life/auth/login`、`GET /life/auth/info`、`POST /life/auth/logout` |
| 关联 / 解除 EatWhat | `POST /life/journals/link`、`POST /life/journals/unlink` |
| 个人咖啡统计 / 手记详情 | `GET /life/journals/stats`、`GET /life/journals/coffee/:id` |
| 分类 / 支付方式 | `GET /life/dictionaries/options/query?type=item_type`、`type=pay_type` |
| 明细 / 单条详情 | `GET /life/items/query`、`GET /life/items/query/:id` |
| 新增 / 修改 / 删除 | `POST /life/items/create`、`PUT /life/items/update`、`DELETE /life/items/delete` |
| 总额 / 月度 / 分类统计 | `GET /life/items/reports/total/query`、`monthly/query`、`by-type/query` |

请求使用 JSON 和 `Authorization: Bearer ...`。客户端同时检查 HTTP 状态和现有 API 的业务 `status`；部分字典接口成功时没有 `status`。金额可能由 MySQL 返回字符串，客户端统一转换用于展示。

正常登录使用预设服务地址，通过 JSON 提交账号密码。API 按账号或来源 IP 统计连续失败，达到 3 次后会在登录错误中返回 `captchaRequired: true`；App 随后调用 `POST /life/auth/captcha`，显示 API 自己生成的 5 位 PNG 图形验证码，无需域名或外部验证脚本。客户端不自行判定失败阈值。

验证码有效期为 2 分钟。登录提交将 `captchaId` 和 `captchaCode` 一并放在 JSON body。每次提交后清除旧图片和答案，失败仍需验证时重新获取，不自动重试登录。图片加载失败、过期或未填写答案时不会降级为密码登录，可点击“刷新验证码”重试。切换账号或服务地址立即清除密码和旧挑战，过时响应不会覆盖当前页面。密码、验证码和会话凭证不会放入 URL。只有在用户同意并通过系统验证后，原生端才会保留设备签名密钥。API 必须部署对应版本并强制校验，客户端显示不能替代后端检查。

只有拥有财务管理 `item` 权限的普通用户或管理员可以进入 App 的记账与财务统计页面。咖啡统计独立于财务权限。服务端逐请求检查权限与数据归属。HTTP 403 显示权限错误，429 提示稍后重试，503 提示服务暂不可用。这些错误不会误清除仍有效的登录。登录请求的 401 也不会触发另一个已登录会话的过期处理。

云端部署与联调需核对：

1. 阿里云 `life-api` Node 服务使用对应版本，并配置其 MySQL 和 Redis 连接。当前登录依赖 Redis，不是只安装 MySQL 即可使用。
2. 核对现有数据库表结构、数据字典和迁移数据，用真实业务账号验证权限及统计口径。
3. 配置 HTTPS 反向代理。浏览器请求需允许开发地址，打包后的 WebView 来源分别为 iOS `capacitor://localhost` 和 Android `https://localhost`；如收紧 CORS，保留对应来源及 `Authorization`、`Content-Type` 请求头。
4. 与 `life-api` 的安全分支配套部署，配置服务端限流、权限及会话撤销；核对旧密码迁移行为后再开放公网。客户端校验不能替代后端保护。
5. 默认使用预设阿里云 API；如需切换 HTTPS 或开发服务，在构建时覆盖地址，再执行云端接口联调及 iPhone / Android 真机验证。

财务数据范围由 `life-api` 决定。管理员在现有 Web/API 中默认可查看所有用户的账目，App 沿用该规则。转出和转入保留独立类型，不计入统计中的收入、支出和结余。
