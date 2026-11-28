import { isValidMailboxAddress, normalizeMailboxAddress } from "./mailbox-addresses";
import { MailInputError } from "./types";

export function mailboxInput(input: { address: string; name?: string }) {
  const address = normalizeMailboxAddress(input.address);
  const name = input.name?.trim() || null;
  if (!isValidMailboxAddress(address) || (name && name.length > 80)) {
    throw new MailInputError("请填写有效的邮箱地址，名称不超过 80 个字符。");
  }
  return { address, name };
}
