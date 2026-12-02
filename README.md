# Mailbox

用于集中查看和整理多个邮箱的中文邮箱工作台，基于 Next.js、TypeScript、Tailwind CSS、shadcn/ui、Prisma 和 SQLite。

## 功能与限制

- 多邮箱三栏工作台，支持搜索、未读筛选、星标、分页及本地邮件整理；当前视图保留在 URL 中。
- 添加邮箱时验证收信连接，成功后保存；手动分批同步远程 INBOX，已读、星标和移动等操作只影响本地数据。
- iCloud、QQ、网易及其他兼容 IMAP 的邮箱使用授权码或应用密码；Outlook.com / Hotmail、Microsoft 365 / Exchange Online 使用 Microsoft 设备码授权。
- 支持本地账户登录、两步验证、会话管理，以及浅色、深色和系统主题。
- 导航可收起，导航与邮件列表宽度可拖动或用键盘调整；邮件工作台最小宽度为 1024px。

暂不支持发送、回复、转发、附件下载、标签管理和后台自动收信。自动化测试使用本地服务，真实邮箱服务商尚未完成端到端验证。

## 本地开发

推荐 Node.js 24 LTS 和 npm 11。在项目根目录执行：

```bash
npm ci
cp .env.example .env.local
npm run db:migrate
npm run dev
```

访问 `http://localhost:3000`，首次使用时创建账户，之后通过登录页进入；首次设置完成后注册入口关闭。Mailbox 登录账户与添加的邮箱账户相互独立。

首次设置不会创建邮箱或邮件。登录后在「邮箱管理」中连接真实邮箱，再手动同步收件箱。

## 环境配置

完整示例见 [.env.example](.env.example)。

| 配置 | 用途 |
| --- | --- |
| `APP_URL` | 必须与浏览器访问地址一致，包括协议和端口；生产环境使用外部 HTTPS 地址。 |
| `DATABASE_URL` | SQLite 文件位置，默认 `file:./data/mailbox.db`；相对路径以项目根目录为基准。 |
| `IMAP_ALLOWED_HOSTS` | 允许连接的完整 IMAP 主机名，以逗号分隔；默认留空禁用收信连接，仅支持证书验证的 TLS 993。 |
| `MICROSOFT_CLIENT_ID` | 可选的公共应用 ID 覆盖，供开发或私有发行版使用；普通用户使用发行版内置 ID。需将 `outlook.office365.com` 加入 IMAP 允许列表。 |

Microsoft 接入使用公共客户端设备码授权：使用者点击连接，在微软页面输入验证码并登录，授权令牌加密保存在本机数据库。此流程不需要应用密钥或公网回调地址，邮箱仍需启用 IMAP，组织策略也可能要求管理员批准。

发行方需统一注册支持个人和组织账户的公共应用，启用公共客户端流程并配置 Exchange Online 委托权限 `IMAP.AccessAsUser.All`。当前源码尚未配置发行方应用 ID，真实接入前需在 `src/lib/imap/microsoft-application.ts` 填入项目自己的 ID；普通用户无需自行注册。自动化测试使用模拟应用和邮箱，尚未完成真实账号验证。

升级设备码授权后，原 Microsoft 邮箱需重新授权一次，已有邮件会保留。

修改服务端配置后重启应用。数据库和账户恢复命令需使用与应用相同的环境；Prisma CLI 及这些脚本未指定 `NODE_ENV` 时按生产环境加载配置。使用独立开发配置时，在相应命令前加 `NODE_ENV=development`。

## 检查与构建

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

请求和浏览器测试依赖上述生产构建。首次运行浏览器测试前安装 Chromium：

```bash
npm run test:e2e
npx playwright install chromium --only-shell
npm run test:browser
```

## 生产运行

首次部署完成环境配置后执行：

```bash
npm run db:migrate
npm run build
npm start
```

数据目录必须可写并持久保存。启用两步验证或保存收信凭据时，会在数据库同目录生成 `encryption.key`。**已有部署升级前，先停止应用，并将数据库与密钥所在的完整数据目录一起备份。** 构建不会自动迁移数据库。恢复时使用同一备份的完整数据目录和匹配的代码版本；不能用新生成的密钥替代原密钥。

## 账户恢复

在部署设备上使用与应用相同的环境，将“你的用户名”替换为实际本地用户名：

- 忘记密码：`npm run auth:reset-password -- --username "你的用户名"`，在交互式终端输入新密码。
- 验证器与恢复码均丢失：`npm run auth:reset-2fa -- --username "你的用户名"`，关闭两步验证并撤销恢复码，密码不变。

两种操作都会使该用户的所有会话失效，注册入口保持关闭。
