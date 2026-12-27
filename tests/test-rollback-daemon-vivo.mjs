// test-rollback-daemon-vivo.mjs — a volta do `ensureEngine` não troca a pasta enquanto o daemon novo, doente, segue vivo.
//
// A versão nova sobe e anuncia, mas não passa no healthCheck do consumidor e recusa o `shutdown` (HTTP 500), então o daemon continua vivo: o `ensure` devolve `available:false` com a razão e o caminho da pasta anterior, sem apagar nada,
// e não entrega a versão anterior como a que atende enquanto a nova segue viva por baixo.
// Essa pasta é a única cópia boa: o sweep do `doctor --fix` (pid do `ensure` já morto, sem lock) não a apaga.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA, ENGINE_KIT_HOME e TEMP numa pasta temporária, registry em servidor local, download injetado; todo daemon lançado morre por PID.
//
//   node tests/test-rollback-daemon-vivo.mjs
import "./_tmp.mjs";
import "./_casa-isolada.mjs";
import { createServer } from "node:http";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { RUNTIME, SOBE } from "./_daemon-falso.mjs";

const ROOT = mkdtempSync(join(tmpdir(), "ee-rollback-vivo-"));
const { ensureEngine, generateKeyPairHex, signBlob } = await import("../kit/index.mjs");
const { tarBinary } = await import("../kit/provision.mjs");
const { diagnoseEngines, planoDoFix, limparSobras } = await import("../kit/diagnose.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${String(detail).slice(0, 400)}` : ""}`); };

const HOME = join(ROOT, "motor"), PIDS = join(HOME, "pids.txt");
mkdirSync(HOME, { recursive: true });
const registraPid = `import { appendFileSync } from 'node:fs';\nappendFileSync(new URL('../pids.txt', import.meta.url), process.pid + '\\n');\n`;
const DOENTE = SOBE
  .replace("res.writeHead(200).end('ok'); return; }\n  if (req.url === '/shutdown'", "res.writeHead(503).end('doente'); return; }\n  if (req.url === '/shutdown'")
  .replace("res.writeHead(200).end('ok'); setTimeout(() => process.exit(0), 50); return;", "res.writeHead(500).end('recusa'); return;");
if (DOENTE === SOBE || !DOENTE.includes("500") || !DOENTE.includes("503")) throw new Error("o daemon doente não foi derivado do SOBE");
// Antes do handler de `_tmp.mjs`, que apaga a pasta onde os daemons anotam o PID.
process.prependListener("exit", () => {
  let pids = [];
  try { pids = readFileSync(PIDS, "utf8").split("\n").filter(Boolean).map(Number); } catch { /* nenhum daemon subiu */ }
  for (const p of pids) { try { process.kill(p); } catch { /* já saiu */ } }
});

const owner = generateKeyPairHex(), artefatos = {};
for (const [version, fonte] of [["1.0.0", SOBE], ["1.1.0", DOENTE]]) {
  const src = join(ROOT, `src-${version}`);
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, "package.json"), JSON.stringify({ name: "motor", version }));
  writeFileSync(join(src, "e.mjs"), registraPid + fonte);
  const tgz = `${src}.tgz`;
  execFileSync(tarBinary(), ["-czf", tgz, "-C", src, "."], { stdio: "ignore", windowsHide: true });
  const blob = readFileSync(tgz);
  artefatos[version] = { blob, sig: signBlob(blob, owner.privateKeyHex) };
}
const fetcher = async (url) => {
  const [, version, file] = /download\/v([^/]+)\/(.+)$/.exec(url) ?? [];
  const a = artefatos[version];
  if (!a) { throw Object.assign(new Error("HTTP 404"), { status: 404 }); }
  if (file.endsWith(".sha256")) { return Buffer.from(`${createHash("sha256").update(a.blob).digest("hex")}  e.tgz`); }
  return file.endsWith(".sig") ? a.sig : a.blob;
};

let oferecida = "1.0.0";
const descritor = () => ({
  name: "motor", version: oferecida, kind: "daemon", summary: "fixture", home: HOME, runtime: RUNTIME,
  install: { type: "github-release", repo: "x/y", tag: "v{version}", asset: "e.tgz", checksum: "{asset}.sha256", extractTo: "bin", entry: "bin/e.mjs", publicKey: owner.publicKeyHex, signatureRequired: true },
});
const registry = createServer((_q, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ engines: [descritor()] })));
await new Promise((r) => registry.listen(0, "127.0.0.1", r));

const instalada = (dir = join(HOME, "bin")) => JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;
const healthCheck = async (rt) => {
  try { return (await fetch(`http://127.0.0.1:${rt.port}/health`, { signal: AbortSignal.timeout(1500) })).status === 200 && rt.version === "1.0.0" ? { ok: true } : null; } catch { return null; }
};
const ensure = (log = () => {}) => ensureEngine("motor", {
  healthCheck, fetcher, refresh: true, bootTimeoutMs: 4000, log,
  registryUrl: `http://127.0.0.1:${registry.address().port}/manifest.json`, trustedKeys: { motor: owner.publicKeyHex },
});

console.log("== a v1.1.0 sobe doente e recusa o shutdown: a volta não troca a pasta ==");
const primeira = await ensure();
check("instala e sobe a v1.0.0", primeira.available === true && instalada() === "1.0.0", primeira.reason);

oferecida = "1.1.0";
const logs = [];
const r = await ensure((m) => logs.push(m));
const anterior = /pasta anterior: (.+?)(?: →|$)/.exec(r.reason ?? "")?.[1];
check("o ensure devolve available:false: a v1.0.0 não é anunciada como a que atende com a v1.1.0 viva", r.available === false && !r.engine, JSON.stringify(r).slice(0, 300));
check("a razão diz por que o daemon novo não saiu e traz o caminho da pasta anterior", /HTTP 500/.test(r.reason ?? "") && !!anterior, r.reason);
check("o log não anuncia uma volta que não houve", !logs.some((m) => /voltei para/.test(m)), logs.join(" | "));
check("o bin continua com a v1.1.0 (nada foi apagado nem trocado)", existsSync(join(HOME, "bin", "package.json")) && instalada() === "1.1.0");
check("a pasta anterior existe, íntegra, com a v1.0.0", !!anterior && existsSync(anterior) && instalada(anterior) === "1.0.0", anterior);

console.log("\n== o sweep do doctor --fix não apaga a única cópia boa ==");
let guardada = anterior;
if (anterior && /\.old-\d+/.test(anterior)) {
  const morto = spawnSync(process.execPath, ["--version"], { windowsHide: true }).pid;
  guardada = anterior.replace(/\.old-\d+/, `.old-${morto}`);
  renameSync(anterior, guardada);
}
const stage = join(HOME, "stage-9.9.9");
mkdirSync(stage, { recursive: true });
writeFileSync(join(stage, "x"), "sobra de verdade");
const dx = await diagnoseEngines({ only: "motor", local: true, manifest: { engines: [descritor()] } });
if (!dx.ok) throw new Error(dx.reason);
const plano = planoDoFix(dx.rows);
check("o plano do --fix lista a sobra de verdade (stage-<semver>)", plano.sobras.includes(stage), JSON.stringify(plano.sobras));
const falhas = limparSobras(dx.rows, plano.sobras, () => {});
check("o sweep remove a sobra de verdade", falhas === 0 && !existsSync(stage));
check("o sweep mantém a pasta anterior (pid do ensure morto, sem lock)", !!guardada && existsSync(guardada) && instalada(guardada) === "1.0.0", guardada);

registry.close();
await new Promise((res) => setTimeout(res, 300));
console.log(failures === 0 ? "\n== TUDO VERDE ==" : `\n== ${failures} FALHA(S) ==`);
process.exit(failures === 0 ? 0 : 1);
