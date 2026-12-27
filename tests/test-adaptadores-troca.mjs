// test-adaptadores-troca.mjs — os adaptadores repassam o estado de troca que o ensureEngine devolve.
//
// `rolledBack`, `quarantined`, `trust` e `trustHint` já saem do `ensureEngine`; sem o repasse, quem usa o adaptador não os via.
// Os campos são opcionais: motor sem troca nem TOFU devolve a resposta de sempre.
// Hermético: HOME, trust.json e histórico isolados, registry local, download injetado, gateway falso numa porta livre.
//
//   node tests/test-adaptadores-troca.mjs
import "./_tmp.mjs";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const ROOT = mkdtempSync(join(tmpdir(), "adaptadores-troca-"));
const GW_HOME = join(ROOT, ".mcp-gateway");
const NL_HOME = join(ROOT, ".copilot", "neural-link"), NL_BIN = join(NL_HOME, "runtimes", "neural-link");
Object.assign(process.env, { HOME: ROOT, USERPROFILE: ROOT, ENGINE_KIT_HOME: join(ROOT, "trust-home"), MCP_GATEWAY_DATA_DIR: GW_HOME, LOCALAPPDATA: join(ROOT, "local"), VAULT_DIR: join(ROOT, "vault") });
delete process.env.MCP_GATEWAY_TOKEN;
delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
const { ensureGateway } = await import("../consumers/mcp-gateway.mjs");
const { ensureNeuralLink } = await import("../consumers/neural-link.mjs");
const { generateKeyPairHex, signBlob } = await import("../kit/index.mjs");
const { tarBinary } = await import("../kit/provision.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${detail ? ` — ${detail}` : ""}`); };

const owner = generateKeyPairHex();
const RUIM = "9.9.10";
const versaoNoDisco = () => { try { return JSON.parse(readFileSync(join(GW_HOME, "bin", "package.json"), "utf8")).version; } catch { return null; } };

const gateway = createServer((q, res) => res.writeHead(q.method === "POST" ? (setTimeout(() => { gateway.closeAllConnections(); gateway.close(() => setTimeout(() => gateway.listen(port, "127.0.0.1"), 1500)); }, 50), 200) : versaoNoDisco() === RUIM ? 503 : 200, { "content-type": "application/json" }).end(JSON.stringify({ name: "mcp-gateway", status: "ok", backends: [] })));
await new Promise((r) => gateway.listen(0, "127.0.0.1", r));
const port = gateway.address().port;

mkdirSync(join(GW_HOME, "bin"), { recursive: true });
writeFileSync(join(GW_HOME, "bin", "mcp-gateway.mjs"), "process.exit(0);\n");
writeFileSync(join(GW_HOME, "bin", "package.json"), JSON.stringify({ name: "mcp-gateway", version: "9.9.9" }));
writeFileSync(join(GW_HOME, "config.json"), JSON.stringify({ port }));
writeFileSync(join(GW_HOME, "runtime.json"), JSON.stringify({ port }));
writeFileSync(join(GW_HOME, "auth-token"), "senha-de-teste\n");

mkdirSync(NL_BIN, { recursive: true });
writeFileSync(join(NL_BIN, "nl.mjs"), "process.exit(0);\n");
writeFileSync(join(NL_BIN, "install.js"), "export const install = () => ({ written: [], companions: { selados: [] } });\n");
writeFileSync(join(NL_BIN, "package.json"), JSON.stringify({ name: "neural-link", version: "9.9.9", type: "module" }));

const src = join(ROOT, `src-${RUIM}`);
mkdirSync(src, { recursive: true });
writeFileSync(join(src, "package.json"), JSON.stringify({ name: "mcp-gateway", version: RUIM }));
writeFileSync(join(src, "mcp-gateway.mjs"), "process.exit(0);\n");
execFileSync(tarBinary(), ["-czf", `${src}.tgz`, "-C", src, "."], { stdio: "ignore", windowsHide: true });
const blob = readFileSync(`${src}.tgz`);
const sig = signBlob(blob, owner.privateKeyHex);
const baixados = [];
const fetcher = async (url) => {
  const [, version, file] = /download\/v([^/]+)\/(.+)$/.exec(url) ?? [];
  if (version !== RUIM) { throw Object.assign(new Error("HTTP 404"), { status: 404 }); }
  if (file.endsWith(".sha256")) { return Buffer.from(`${createHash("sha256").update(blob).digest("hex")}  mcp-gateway.tgz`); }
  if (file.endsWith(".sig")) { return sig; }
  baixados.push(version);
  return blob;
};

let oferecida = "9.9.9";
const install = (asset, entry, extra = {}) => ({ type: "github-release", repo: "x/y", tag: "v{version}", asset, checksum: "{asset}.sha256", extractTo: "bin", entry, publicKey: owner.publicKeyHex, signatureRequired: true, ...extra });
const registry = createServer((_q, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ engines: [
  { name: "mcp-gateway", version: oferecida, kind: "daemon", summary: "fixture", home: GW_HOME, install: install("mcp-gateway.tgz", "bin/mcp-gateway.mjs"), runtime: { transport: "http", runtimeFile: "runtime.json", healthPath: "/health", shutdownPath: "/admin/shutdown", defaultPort: port, heartbeatMs: 30000 } },
  { name: "neural-link", version: "9.9.9", kind: "cli", summary: "fixture", home: NL_HOME, install: install("nl.tgz", "runtimes/neural-link/nl.mjs", { extractTo: "runtimes/neural-link" }) },
] })));
await new Promise((r) => registry.listen(0, "127.0.0.1", r));
const registryUrl = `http://127.0.0.1:${registry.address().port}/manifest.json`;
const chaves = { "mcp-gateway": owner.publicKeyHex, "neural-link": owner.publicKeyHex };

console.log("== ensureGateway: estado de troca ==\n");

{
  const gw = await ensureGateway({ registryUrl, refresh: true, bootTimeoutMs: 1500 });
  check("registry próprio sem chave fixada: o retorno traz trust tofu e a dica", gw.available === true && gw.trust === "tofu" && /trustedKeys/.test(gw.trustHint), JSON.stringify({ a: gw.available, t: gw.trust, r: gw.reason }));
  check("sem troca: nem quarantined nem rolledBack", gw.quarantined === undefined && gw.rolledBack === undefined);
}

{
  const gw = await ensureGateway({ registryUrl, refresh: true, bootTimeoutMs: 1500, trustedKeys: chaves });
  check("chave fixada: o retorno não traz trust nem trustHint", gw.available === true && gw.trust === undefined && gw.trustHint === undefined, JSON.stringify({ a: gw.available, t: gw.trust, r: gw.reason }));
}

oferecida = RUIM;
{
  const gw = await ensureGateway({ registryUrl, refresh: true, bootTimeoutMs: 1500, trustedKeys: chaves, fetcher });
  check("a versão nova não sobe: o gateway anterior segue e o retorno traz rolledBack", gw.available === true && gw.version === "9.9.9" && gw.rolledBack?.version === RUIM && /saiu ao subir/.test(gw.rolledBack.reason), JSON.stringify({ a: gw.available, v: gw.version, rb: gw.rolledBack, r: gw.reason }));
  check("a volta não vira quarentena na mesma chamada", gw.quarantined === undefined);
}

{
  const gw = await ensureGateway({ registryUrl, refresh: true, bootTimeoutMs: 1500, trustedKeys: chaves, fetcher });
  check("registry ainda oferece a que falhou: o retorno traz quarantined", gw.available === true && gw.quarantined?.version === RUIM && gw.rolledBack === undefined, JSON.stringify({ a: gw.available, q: gw.quarantined, r: gw.reason }));
  check("a quarentena não baixa de novo e mantém updateAvailable", baixados.length === 1 && gw.updateAvailable === RUIM && gw.version === "9.9.9", JSON.stringify({ baixados, u: gw.updateAvailable }));
}

console.log("\n== ensureNeuralLink: estado de troca ==\n");

{
  const n = await ensureNeuralLink({ registryUrl, version: "9.9.9", refresh: true });
  check("registry próprio sem chave fixada: o retorno traz trust tofu e a dica", n.available === true && n.trust === "tofu" && /trustedKeys/.test(n.trustHint), JSON.stringify({ a: n.available, t: n.trust, r: n.reason }));
  check("o resto da resposta segue igual", n.entryPath === join(NL_BIN, "nl.mjs") && n.version === "9.9.9" && n.registerError === undefined && n.quarantined === undefined && n.rolledBack === undefined, JSON.stringify(n));
}

{
  const n = await ensureNeuralLink({ registryUrl, version: "9.9.9", refresh: true, trustedKeys: chaves });
  check("chave fixada: o retorno não traz trust nem trustHint", n.available === true && n.trust === undefined && n.trustHint === undefined, JSON.stringify({ a: n.available, t: n.trust, r: n.reason }));
}

gateway.close();
registry.close();
await new Promise((r) => setTimeout(r, 300));
rmSync(ROOT, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
