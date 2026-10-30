# Mailbox

中文邮箱工作台，基于 Next.js、TypeScript、Tailwind CSS、shadcn/ui、Prisma 和 SQLite。

## 功能与限制

- 三栏工作台，支持鼠标与键盘切换邮件，列表与正文独立滚动。
- 支持本地账户登录，以及浅色、深色和系统主题。
- 导航可收起；邮件工作台最小宽度为 1024px。

当前尚未接入邮件数据，搜索、邮箱切换和邮件操作尚未启用。

## 本地开发

推荐 Node.js 24 LTS 和 npm 11。在项目根目录执行：

```bash
npm ci
cp .env.example .env.local
npm run db:generate
npm run db:migrate
npm run dev
```

访问 `http://localhost:3000`，首次使用时创建账户，之后通过登录页进入；首次设置完成后注册入口关闭。Mailbox 登录账户与添加的邮箱账户相互独立。

## 环境配置

完整示例见 [.env.example](.env.example)。

| 配置 | 用途 |
| --- | --- |
| `APP_URL` | 必须与浏览器访问地址一致，包括协议和端口；生产环境使用外部 HTTPS 地址。 |
| `DATABASE_URL` | SQLite 文件位置，默认 `file:./data/mailbox.db`；相对路径以项目根目录为基准。 |

修改服务端配置后重启应用。数据库和账户恢复命令需使用与应用相同的环境；Prisma CLI 及这些脚本未指定 `NODE_ENV` 时按生产环境加载配置。使用独立开发配置时，在相应命令前加 `NODE_ENV=development`。

## 检查与构建

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

请求测试依赖上述生产构建：

```bash
npm run test:e2e
```

## 生产运行

首次部署完成环境配置后执行：

```bash
npm run db:migrate
npm run build
npm start
```

数据目录必须可写并持久保存。已有部署升级前，先停止应用并备份完整数据目录。构建不会自动迁移数据库；恢复时使用完整备份和匹配的代码版本。

## 账户恢复

在部署设备上使用与应用相同的环境，将“你的用户名”替换为实际本地用户名：

- 忘记密码：`npm run auth:reset-password -- --username "你的用户名"`，在交互式终端输入新密码。

重置密码后，该用户的所有会话失效，注册入口保持关闭。
