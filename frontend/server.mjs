import { createServer } from "node:http";
import { readFile, readFileSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)));
const projectRoot = resolve(root, "..");
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

function readEnvFile(path) {
  let contents;
  try {
    contents = readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
  return Object.fromEntries(
    contents
      .split(/\r?\n/)
      .map((line) => line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/))
      .filter(Boolean)
      .map(([, key, raw]) => {
        const value = raw.replace(/^(['"])(.*)\1$/, "$2");
        return [key, value];
      }),
  );
}

function getConfig() {
  const values = {
    ...readEnvFile(resolve(root, ".env.example")),
    ...readEnvFile(resolve(projectRoot, ".env")),
    ...readEnvFile(resolve(root, ".env")),
    ...process.env,
  };
  return {
    network: values.NETWORK || "preprod",
    providerType: values.PROVIDER_TYPE || "koios",
    vestingScriptAddress: values.VESTING_SCRIPT_ADDRESS || "",
    settingsPolicyId: values.SETTINGS_POLICY_ID || "",
    settingsAddress: values.SETTINGS_ADDRESS || "",
    settingsPaused: /^(true|false)$/i.test(values.SETTINGS_PAUSED ?? "")
      ? values.SETTINGS_PAUSED.toLowerCase()
      : "",
  };
}

createServer((request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }

  const pathname = new URL(request.url, "http://localhost").pathname;
  if (pathname === "/config.json") {
    response.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
    });
    response.end(request.method === "HEAD" ? undefined : JSON.stringify(getConfig()));
    return;
  }

  let relativePath;
  try {
    relativePath = decodeURIComponent(
      pathname === "/" ? "/index.html" : pathname === "/README" ? "/../README.md" : pathname,
    );
  } catch {
    response.writeHead(400).end("Bad request");
    return;
  }
  const path = resolve(root, `.${relativePath}`);
  const allowedPath = path === resolve(projectRoot, "README.md") || path.startsWith(`${root}${sep}`);
  if (!allowedPath) {
    response.writeHead(403).end("Forbidden");
    return;
  }
  readFile(path, (error, content) => {
    if (error) {
      response.writeHead(error.code === "ENOENT" ? 404 : 500).end("Not found");
      return;
    }
    response.writeHead(200, {
      "Content-Type": mimeTypes[extname(path)] ?? "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(request.method === "HEAD" ? undefined : content);
  });
}).listen(Number(process.env.PORT || 4173), "127.0.0.1", () => {
  console.log(`StreamVault frontend: http://127.0.0.1:${Number(process.env.PORT || 4173)}`);
});
