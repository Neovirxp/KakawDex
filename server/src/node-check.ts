// Imported first by index.ts: the native SQLite module only loads on the Node version it was built for,
// and under a watcher an old Node otherwise fails quietly and leaves nothing listening.
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(
    `KakawDex needs Node 22.13 or newer; this is Node ${process.versions.node} (${process.execPath}).\n` +
      `Switch with \`nvm use\` in the repo (or put Node 22 first in PATH) and start again.`,
  );
  process.exit(1);
}
export {};
