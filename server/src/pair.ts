// Prints a QR code the KakawDex app can scan to connect to this server.
// Usage: npm run pair [-- --url https://my-mac.tailnet.ts.net]
import qrcode from "qrcode-terminal";
import { loadConfig } from "./config.js";

const config = loadConfig();
const urlArg = process.argv.indexOf("--url");
const url = urlArg > -1 ? process.argv[urlArg + 1] : `http://${config.host}:${config.port}`;
if (config.host === "127.0.0.1" && urlArg === -1) {
  console.warn("Warning: KAKAWDEX_HOST is 127.0.0.1, so your phone cannot reach this address. Set it to your Tailscale IP or pass --url.\n");
}
const payload = JSON.stringify({ kakawdex: 1, url, token: config.token });
qrcode.generate(payload, { small: true }, (qr: string) => {
  console.log(qr);
  console.log(`Scan with KakawDex → ${url}`);
  console.log(`On a computer (web app), paste this into the server field instead:\n${payload}\n`);
  console.log("The QR and the line above contain your API token. Don't share them.");
});
