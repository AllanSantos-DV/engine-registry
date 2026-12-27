// test-rollback-guardada.mjs — o ciclo de vida da pasta `<bin>.old-<pid>.guardada`, a única cópia local da versão anterior quando a volta de versão do `ensureEngine` falha.
//
// O que precisa ser verdade:
//   1. o `doctor` (só leitura) lista a pasta como aviso por motor, sem apagá-la e sem pedir ação (exit code intacto);
//   2. a versão que não subiu entra na quarentena mesmo quando a volta falha: com a anterior de volta ao bin, o `ensure` seguinte não reinstala a ruim;
//   3. a pasta permanece enquanto o motor não responde de novo, e some quando ele responde na versão anterior ou numa versão nova boa; só o nome exato é apagado.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA, ENGINE_KIT_HOME e TEMP numa pasta temporária, registry em servidor local, download injetado; todo daemon lançado morre por PID.
//
//   node tests/test-rollback-guardada.mjs
import "./_tmp.mjs";
import "./_casa-isolada.mjs";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { RUNTIME, SOBE } from "./_daemon-falso.mjs";

const ROOT = mkdtempSync(join(tmpdir(), "ee-rollback-guardada-"));
const { ensureEngine, generateKeyPairHex, signBlob } = await import("../kit/index.mjs");
const { tarBinary } = await import("../kit/provision.mjs");
const { failedVersions } = await import("../kit/trust.mjs");
const { diagnoseEngines, detailLines, planoDoFix } = await import("../kit/diagnose.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${String(detail).slice(0, 400)}` : ""}`); };

const HOME = join(ROOT, "motor"), BIN = join(HOME, "bin"), PIDS = join(HOME, "pids.txt");
mkdirSync(HOME, { recursive: true });
const registraPid = `import { appendFileSync } from 'node:fs';\nappendFileSync(new URL('../pids.txt', import.meta.url), process.pid + '\\n');\n`;
const DOENTE = SOBE
  .replace("res.writeHead(200).end('ok'); return; }\n  if (req.url === '/shutdown'", "res.writeHead(503).end('doente'); return; }\n  if (req.url === '/shutdown'")
  .replace("res.writeHead(200).end('ok'); setTimeout(() => process.exit(0), 50); return;", "res.writeHead(500).end('recusa'); return;");
if (DOENTE === SOBE || !DOENTE.includes("500") || !DOENTE.includes("503")) throw new Error("o daemon doente não foi derivado do SOBE");
const pids = () => { try { return readFileSync(PIDS, "utf8").split("\n").filter(Boolean).map(Number); } catch { return []; } };
const matar = async () => { for (const p of pids()) { try { process.kill(p); } catch { /* já saiu */ } } await new Promise((res) => setTimeout(res, 400)); };
// Antes do handler de `_tmp.mjs`, que apaga a pasta onde os daemons anotam o PID.
process.prependListener("exit", () => { for (const p of pids()) { try { process.kill(p); } catch { /* já saiu */ } } });

const owner = generateKeyPairHex(), artefatos = {};
for (const [version, fonte] of [["1.0.0", SOBE], ["1.1.0", DOENTE], ["1.2.0", SOBE]]) {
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

const instalada = (dir = BIN) => JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;
const healthCheck = async (rt) => {
  try { return (await fetch(`http://127.0.0.1:${rt.port}/health`, { signal: AbortSignal.timeout(1500) })).status === 200 && rt.version !== "1.1.0" ? { ok: true } : null; } catch { return null; }
};
const ensure = () => ensureEngine("motor", {
  healthCheck, fetcher, refresh: true, bootTimeoutMs: 4000,
  registryUrl: `http://127.0.0.1:${registry.address().port}/manifest.json`, trustedKeys: { motor: owner.publicKeyHex },
});
const doctor = async () => {
  const dx = await diagnoseEngines({ only: "motor", local: true, manifest: { engines: [descritor()] } });
  if (!dx.ok) throw new Error(dx.reason);
  return dx.rows[0];
};

console.log("== a v1.0.0 sobe: sem pasta guardada, o doctor não avisa de nenhuma ==");
const primeira = await ensure();
check("instala e sobe a v1.0.0", primeira.available === true && instalada() === "1.0.0", primeira.reason);
check("o doctor não lista pasta guardada", !(await doctor()).warns.some((w) => /guardada/.test(w)));

console.log("\n== a v1.1.0 sobe doente e recusa o shutdown: a volta falha e a anterior fica guardada ==");
oferecida = "1.1.0";
const r = await ensure();
const guardada = /pasta anterior: (.+?)(?: →|$)/.exec(r.reason ?? "")?.[1];
check("o ensure devolve available:false e o caminho da pasta guardada", r.available === false && /\.old-\d+\.guardada$/.test(guardada ?? "") && existsSync(guardada) && instalada(guardada) === "1.0.0", r.reason);
check("a versão que não subiu entra na quarentena mesmo com a volta falha", failedVersions("motor").includes("1.1.0"), JSON.stringify(failedVersions("motor")));

console.log("\n== o doctor lista a pasta guardada, só leitura ==");
const row = await doctor();
const aviso = `guardada: ${guardada} — única cópia local da versão anterior; engine-kit rollback motor`;
check("o aviso traz o caminho e o comando do rollback", row.warns.includes(aviso), JSON.stringify(row.warns));
check("a linha de detalhe do doctor traz o aviso", (await detailLines(row)).includes(`aviso: ${aviso}`));
check("o achado é informativo: não pede ação (exit code do doctor intacto)", row.needsWork === false && row.state === "OK", `${row.state} needsWork=${row.needsWork}`);
check("o doctor não apaga a pasta e o --fix não a põe nas sobras", existsSync(guardada) && !planoDoFix([row]).sobras.includes(guardada));

console.log("\n== antes de o motor responder de novo, a pasta permanece ==");
const outra = await ensure();
check("com a v1.1.0 doente ainda no bin o ensure segue indisponível", outra.available === false, JSON.stringify(outra).slice(0, 200));
check("a pasta guardada permanece", existsSync(guardada) && instalada(guardada) === "1.0.0");

console.log("\n== o dono devolve a anterior ao bin: a ruim fica em quarentena e a pasta guardada some ==");
await matar();
rmSync(BIN, { recursive: true, force: true });
cpSync(guardada, BIN, { recursive: true });
const volta = await ensure();
check("o ensure sobe a v1.0.0 sem reinstalar a v1.1.0 (quarentena)", volta.available === true && instalada() === "1.0.0" && volta.engine?.quarantined?.version === "1.1.0", JSON.stringify(volta).slice(0, 300));
check("o motor respondeu na versão anterior: a pasta guardada some", !existsSync(guardada));

console.log("\n== versão nova boa: some só a guardada de nome exato ==");
const exata = `${BIN}.old-424242.guardada`;
const intactos = [`${BIN}.old-424242`, `${BIN}.old-abc.guardada`, `${BIN}.guardada`, `${BIN}x.old-424242.guardada`, join(HOME, "outro.old-424242.guardada")];
for (const p of [exata, ...intactos]) { mkdirSync(p, { recursive: true }); writeFileSync(join(p, "marca"), "x"); }
oferecida = "1.2.0";
const nova = await ensure();
check("sobe a v1.2.0", nova.available === true && instalada() === "1.2.0", nova.reason);
check("a guardada de nome exato some", !existsSync(exata));
check("o que não tem o nome exato fica", intactos.every((p) => existsSync(p)), intactos.filter((p) => !existsSync(p)).join(", "));

await matar();
registry.close();
await new Promise((res) => setTimeout(res, 300));
console.log(failures === 0 ? "\n== TUDO VERDE ==" : `\n== ${failures} FALHA(S) ==`);
process.exit(failures === 0 ? 0 : 1);
