// Loaded only by the local integration-test child server. Product TLS options
// and certificate verification remain intact; only this fixture's port moves.
import tls from "node:tls";
import { syncBuiltinESMExports } from "node:module";
const originalConnect = tls.connect;
const fixturePort = Number(process.env.MAILBOX_TEST_IMAP_PORT);
if (!Number.isInteger(fixturePort) || fixturePort < 1 || fixturePort > 65535) {
  throw new Error("Invalid local IMAP fixture port");
}
tls.connect = function (options, ...rest) {
  if (options && typeof options === "object" && ["localhost", "imap.mail.me.com"].includes(options.host) && Number(options.port) === 993) {
    return originalConnect.call(this, { ...options, host: "127.0.0.1", port: fixturePort, servername: "localhost" }, ...rest);
  }
  throw new Error("The integration fixture forbids other TLS destinations");
};
syncBuiltinESMExports();
