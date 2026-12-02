type PasswordProvider = { id: string; name: string; kind: "password"; host: string; domains: readonly string[] };
type MicrosoftProvider = { id: string; name: string; kind: "microsoft"; accountType: "personal" | "organization" };
export const mailProviders = [
  { id: "icloud", name: "iCloud", kind: "password", host: "imap.mail.me.com", domains: ["icloud.com", "me.com", "mac.com"] },
  { id: "exchange", name: "Microsoft Exchange", kind: "microsoft", accountType: "organization" },
  { id: "outlook", name: "Outlook.com", kind: "microsoft", accountType: "personal" },
  { id: "netease163", name: "网易 163", kind: "password", host: "imap.163.com", domains: ["163.com"] },
  { id: "netease126", name: "网易 126", kind: "password", host: "imap.126.com", domains: ["126.com"] },
  { id: "qq", name: "QQ 邮箱", kind: "password", host: "imap.qq.com", domains: ["qq.com", "foxmail.com"] },
  { id: "other", name: "其他邮箱", kind: "password", host: "", domains: [] },
] as const satisfies readonly (PasswordProvider | MicrosoftProvider)[];
export type MailProviderId = typeof mailProviders[number]["id"];
export const passwordProviders = mailProviders.filter(provider => provider.kind === "password");
export function passwordProvider(address: string, chosen?: string | null) {
  const domain = address.trim().toLowerCase().split("@").at(-1) ?? "";
  return passwordProviders.find(provider => chosen ? provider.id === chosen : (provider.domains as readonly string[]).includes(domain)) ?? passwordProviders.find(provider => provider.id === "other")!;
}
