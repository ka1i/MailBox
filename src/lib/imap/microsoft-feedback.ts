export const microsoftMessages: Record<string,string> = {
  oauth_unconfigured: "当前发行版尚未配置 Microsoft 连接，请联系项目维护者。",
  oauth_expired: "验证码已过期，请重新获取。",
  oauth_invalid: "授权请求已失效，请重新选择 Microsoft 登录。",
  oauth_cancelled: "已取消 Microsoft 授权，你可以重新登录。",
  oauth_unavailable: "Microsoft 授权暂时不可用，请重试。企业邮箱也可能需要管理员允许此应用或设备码登录。",
  reauthorization_required: "Microsoft 授权已失效，请重新使用 Microsoft 登录。",
  authentication: "Microsoft 已授权，但邮箱连接失败。请确认登录名正确、账户匹配且已启用 IMAP，再重新登录。",
  invalid_configuration: "Microsoft 邮箱连接暂未启用，请联系管理员。",
  duplicate_mailbox: "此邮箱已添加，请在已有邮箱中重新授权。",
  configuration_changed: "连接配置已改变，请刷新并重新授权。",
  connection: "无法连接 Microsoft 邮箱，请稍后重试。",
  tls: "无法验证 Microsoft 邮箱服务器证书，连接已取消。",
  timeout: "Microsoft 邮箱连接超时，请稍后重试。",
  credential_unavailable: "凭据暂不可用，请联系管理员检查加密配置。",
};
export function microsoftErrorCode(error: unknown) {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string" && error.code in microsoftMessages) return error.code;
  return "oauth_unavailable";
}
