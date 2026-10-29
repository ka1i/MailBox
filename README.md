# Mailbox

中文邮箱工作台，基于 Next.js、TypeScript、Tailwind CSS、shadcn/ui。

## 功能与限制

- 三栏工作台，支持鼠标与键盘切换邮件，列表与正文独立滚动。
- 支持浅色、深色和系统主题。
- 导航可收起；邮件工作台最小宽度为 1024px。

当前尚未接入邮件数据，搜索、邮箱切换和邮件操作尚未启用。

## 本地开发

推荐 Node.js 24 LTS 和 npm 11。在项目根目录执行：

```bash
npm ci
npm run dev
```

访问 `http://localhost:3000/inbox`，根路径会自动进入收件箱。

## 检查与构建

```bash
npm run lint
npx tsc --noEmit
npm run build
```

## 生产运行

完成构建后启动生产服务：

```bash
npm start
```
