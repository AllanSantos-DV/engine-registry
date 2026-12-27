#!/usr/bin/env node
// engine-kit/verify-release.mjs — prova o CAMINHO REAL depois de publicar.
//
//   node kit/verify-release.mjs <motor> [--manifest <path>]
//   node kit/verify-release.mjs --app <nome> [--manifest <path>]   # aplicativo: TODOS os assets
//   node kit/verify-release.mjs --all [--json] [--manifest <path>] # todos os motores e apps do catálogo, um por vez; --json: uma linha {ok,total,entradas}
//
// Baixa do release público exatamente o que um consumidor baixaria (asset + .sha256 + .sig),
// usando as URLs montadas a partir do manifest, e confere as garantias:
//   integridade (sha256 bate), autenticidade (assinatura confere com a publicKey do registry)
//   e versão (os bytes do artefato dizem a versão que o manifest anuncia, motor e app).
//
// Por que existe: "publiquei" não é prova. Asset faltando, .sig esquecido, tag errada e artefato
// do build anterior só aparecem quando um consumidor tenta instalar — em produção. Este passo
// puxa isso para dentro do publish. Também prova a metade negativa: adulterado é RECUSADO.
import {writeFileSync, mkdirSync} from "node:fs";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {versaoDivergente, verifyRoot} from "./fetch.mjs";
import {resolve} from "./resolve.mjs";
import {verifyBlob, sha256, DEFAULT_ALGORITHM} from "./signature.mjs";
import {findApp, appAssetUrls, verifyAppRelease, anonymousGet} from "./app-release.mjs";
import {publishArgs, die} from "./publish-args.mjs";
import {verificarTodos} from "./verify-all.mjs";

const USAGE = "uso: node kit/verify-release.mjs <motor> [--manifest <path>]\n" +
              "     node kit/verify-release.mjs --app <nome> [--manifest <path>]\n" +
              "     node kit/verify-release.mjs --all [--manifest <path>]";
const {appName, engineName, todos, manifest, manifestPath} = publishArgs(USAGE, {all: true});

/** Falha alto se a versão que os bytes do artefato dizem não é a que o manifest anuncia: sha256 e assinatura provam quem publicou, não qual versão é. */
const conferirVersao = async (arquivo, entrada) => {const d = await versaoDivergente(arquivo, entrada); if (d) die(`${d.replace(/ → ABORT \(arquivo removido\)$/, "")} — o artefato publicado não é a versão anunciada`);};
const grab = (url) => anonymousGet(url, {log: (m) => console.log(`  ${m}`)});

if (todos) {
  const self = fileURLToPath(import.meta.url);
  const rodar = (extra) => {const r = spawnSync(process.execPath, [self, ...extra, "--manifest", manifestPath], {encoding: "utf8", windowsHide: true}); return {ok: r.status === 0, saida: `${r.stdout}${r.stderr}`};};
  const json = process.argv.includes("--json");
  const r = await verificarTodos(manifest, {rodar, log: json ? () => {} : console.log});
  if (json) {console.log(JSON.stringify({ok: r.ok, total: r.total, entradas: r.entradas}));}
  process.exit(r.ok ? 0 : 1);
}

// Aplicativo: não há asset único nem provision — baixa TODOS os assets da entrada, anônimo.
if (appName) {
  const f = findApp(manifest, appName);
  if (!f.ok) die(f.reason);
  const {tag} = appAssetUrls(f.app);
  console.log(`app            : ${f.app.name} v${f.app.version}`);
  console.log(`release        : ${f.app.release.repo} @ ${tag}`);
  if (!f.app.release.publicKey) console.warn("AVISO: app sem publicKey — integridade será verificada, AUTENTICIDADE não.");
  const r = await verifyAppRelease(f.app, {destDir: join(verifyRoot(), `app-${f.app.name}-${f.app.version}`), log: (m) => console.log(`  OK  ${m}`), get: grab});
  if (!r.ok) die(r.reason);
  for (const a of r.assets) {await conferirVersao(a.path, f.app);}
  console.log(`\nOK: os ${r.assets.length} assets de ${f.app.name} v${f.app.version} baixam sem login, conferem e trazem a versão anunciada.`);
  process.exit(0);
}

const r = await resolve(engineName, {manifest});
if (!r.ok) die(r.reason);
const engine = r.engine;

console.log(`motor          : ${engine.name} v${engine.version}`);
console.log(`origem         : ${engine.install.repo}`);
console.log(`asset          : ${engine.assetUrl}`);

let asset, sha, sig;
try {asset = await grab(engine.assetUrl);} catch (e) {die(`asset não baixou — ${e.message}`);}
try {sha = String(await grab(engine.checksumUrl)).trim().split(/\s+/)[0].toLowerCase();}
catch (e) {die(`sidecar .sha256 não baixou — ${e.message}`);}

const actual = sha256(asset, "hex");
if (actual !== sha) {die(`SHA256 divergente (release=${sha.slice(0, 12)}… baixado=${actual.slice(0, 12)}…)`);}
console.log(`sha256         : ${actual} OK`);

mkdirSync(verifyRoot(), {recursive: true});
const staged = join(verifyRoot(), `${engine.name}-${engine.version}-${engine.assetName}`);
writeFileSync(staged, asset);
await conferirVersao(staged, engine);
console.log(`versão no .tgz : v${engine.version} OK`);

const publicKey = engine.install.publicKey;
if (!publicKey) {
  if (engine.install.signatureRequired) die("signatureRequired sem publicKey no manifest — corrija antes de anunciar");
  console.warn("AVISO: motor sem publicKey no registry — integridade verificada, AUTENTICIDADE não.");
  process.exit(0);
}

try {sig = await grab(engine.signatureUrl);} catch (e) {die(`sidecar .sig não baixou — ${e.message} (a release saiu SEM assinatura)`);}

const algorithm = engine.install.signatureAlgorithm ?? DEFAULT_ALGORITHM;
const v = verifyBlob(asset, sig, publicKey, {algorithm});
if (!v.ok) die(v.reason);

// A metade negativa: se um artefato adulterado passasse, a verificação positiva não valeria nada.
if (verifyBlob(Buffer.concat([asset, Buffer.from([0])]), sig, publicKey, {algorithm}).ok) die("a verificação ACEITOU um artefato adulterado — contrato quebrado, NÃO anuncie esta release");

console.log(`assinatura     : ${algorithm} OK (e artefato adulterado é RECUSADO)`);
console.log("\nOK: a release publicada instala pelo caminho real de um consumidor.");
