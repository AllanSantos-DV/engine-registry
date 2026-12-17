// engine-kit/fetch.mjs — `npx engine-kit fetch <motor|app>`: baixa e confere, sem instalar.
//
// A mesma raiz de confiança do `ensure`: a chave do primeiro contato vem do manifest.json que viaja DENTRO do
// pacote. Motor: resolve no registry e `fetchArtifact` (sha256 + Ed25519 fail-closed). App: os assets do descritor
// embarcado, conferidos por `verifyAppRelease`. O que passou na conferência vai para `destDir`; nada é instalado nem
// executado, e o HOME do motor não é tocado. NUNCA lança: devolve { ok, reason }.
import { resolve } from "./resolve.mjs";
import { fetchArtifact, fetchRefusal, mkdirRefusal, verifyAuthenticity, fetchBuf, extractTgz, installedVersion, rmTree, SEMVER } from "./provision.mjs";
import { dropFile } from "./trust.mjs";
import { verifyDigest, DEFAULT_ALGORITHM } from "./signature.mjs";
import { accessSync, createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve as absoluto } from "node:path";
import { verifyAppRelease, findApp, appAssetUrls } from "./app-release.mjs";
import { embarcado, pinFor } from "./ensure.mjs";
import { verifyRoot } from "./diagnose.mjs";
export { verifyRoot };

/** sha256 (32 bytes) de um arquivo lido em fluxo: o artefato nunca é lido inteiro em memória. */
const digestDe = async (arquivo) => {
  const h = createHash("sha256");
  for await (const pedaco of createReadStream(arquivo)) { h.update(pedaco); }
  return h.digest();
};

/** O que `mkdirSync(dir, { recursive: true })` recusaria, sem criar nada: o primeiro ancestral existente de `dir` tem de ser uma pasta gravável. Lança como o `mkdirSync`. */
const mkdirSemCriar = (dir) => {
  let d = absoluto(dir);
  while (!existsSync(d) && d !== dirname(d)) { d = dirname(d); }
  if (!statSync(d).isDirectory()) { throw new Error(`${d} não é uma pasta`); }
  accessSync(d, 2);
};

/**
 * A assinatura prova quem publicou o artefato, não qual versão ele é: uma release antiga legitimamente assinada passaria. Só confere
 * artefato `.tgz` (o `provision` faz a mesma conferência ao instalar); instalador de outro formato fica como veio.
 * O hash do marcador de extração é calculado em fluxo.
 * @returns {Promise<string|null>} o motivo da recusa, ou null se confere.
 */
export async function versaoDivergente(arquivo, engine) {
  if (!/\.(tgz|tar\.gz)$/i.test(arquivo)) { return null; }
  if (!SEMVER.test(engine.version)) { return `${engine.name}: versão "${engine.version}" não é semver (x.y.z)`; }
  const dir = join(verifyRoot(), `${engine.name}-${engine.version}`);
  const marker = join(dir, ".sha256");
  const hash = (await digestDe(arquivo)).toString("hex");
  let feito = false;
  try { feito = readFileSync(marker, "utf8") === hash; } catch { /* sem marcador: extrai */ }
  if (!feito) {
    rmTree(dir);
    mkdirSync(dir, { recursive: true });
    const ex = await extractTgz(arquivo, dir);
    if (!ex.ok) { rmTree(dir); return `${engine.name}: ${ex.reason}`; }
    writeFileSync(marker, hash);
  }
  const got = installedVersion(dir);
  return got === engine.version ? null : `${engine.name}: o artefato diz v${got ?? "? (package.json ausente/ilegível)"} e o registry pede v${engine.version} → ABORT (arquivo removido)`;
}

/**
 * Confere os sidecars contra o artefato já gravado e os grava ao lado dele, `<arquivo>.sha256` e `<arquivo>.sig`, cada um por .part (com o pid no nome) e rename.
 * A conferência é a do `provision`: o sha256 do sidecar é o hash do artefato gravado e a assinatura Ed25519 confere, sobre esse hash, com a chave dada.
 * Falha apaga o que gravou. Nunca lança.
 * @param {string} arquivo artefato.
 * Motor atestado (o artefato já passou pelo atestado Sigstore e o `provision` não busca o .sig): `atestado:true` grava só o .sha256.
 * @param {{sha256:Buffer|string, sig?:Buffer|string, publicKey?:string, algorithm?:string, atestado?:boolean}} sidecars os bytes dos sidecars e a chave do manifest embarcado; `sig` e `publicKey` só são dispensados com `atestado`.
 * @returns {Promise<{ok:true, paths:string[]} | {ok:false, reason:string}>} `paths` = o .sha256 e, fora do `atestado`, o .sig gravados.
 */
export async function salvarSidecars(arquivo, { sha256, sig, publicKey, algorithm = DEFAULT_ALGORITHM, atestado = false }) {
  let digest;
  try { digest = await digestDe(arquivo); } catch (e) { return { ok: false, reason: `não consegui ler ${arquivo}: ${e.message}` }; }
  const dito = String(sha256).trim().split(/\s+/)[0].toLowerCase();
  if (dito !== digest.toString("hex")) { return { ok: false, reason: `sidecar .sha256 (${dito.slice(0, 12)}…) não é o hash do artefato gravado → ABORT` }; }
  if (!atestado) {
    const v = verifyDigest(digest, sig, publicKey, { algorithm });
    if (!v.ok) { return v; }
  }
  const gravar = [[`${arquivo}.sha256`, sha256], ...(atestado ? [] : [[`${arquivo}.sig`, sig]])];
  const tmp = (p) => `${p}.${process.pid}.part`;
  try {
    for (const [p, bytes] of gravar) { writeFileSync(tmp(p), bytes); renameSync(tmp(p), p); }
  } catch (e) {
    for (const [p] of gravar) { dropFile(p); dropFile(tmp(p)); }
    return { ok: false, reason: `não consegui gravar os sidecars: ${e.message}` };
  }
  return { ok: true, paths: gravar.map(([p]) => p) };
}

/**
 * @param {string} name motor (do registry) ou app (de `manifest.apps`) do manifest embarcado.
 * @param {object} opts
 * @param {string=} opts.version versão pedida (default: a do registry para motor, a do manifest embarcado para app).
 * @param {string=} opts.registryUrl manifest remoto (default: registry público).
 * @param {string=} opts.destDir pasta de destino (default: a pasta atual).
 * @param {object=} opts.bundled manifest embarcado (testes injetam).
 * @param {object=} opts.manifest manifest do registry já carregado (testes).
 * @param {Function=} opts.fetcher download injetável do motor (testes).
 * @param {Function=} opts.appGet download injetável do app (testes).
 * @param {boolean=} opts.soMotor recusa o que não é motor do manifest embarcado (o app que um documento do `export` citasse).
 * @param {boolean=} opts.dryRun só planeja: resolve o descritor como o fetch, repete as recusas do `fetchArtifact` (`fetchRefusal`, a pasta de destino que não se poderia criar, conferida sem criá-la, e as de autenticidade que se sabem sem baixar: `verifyAuthenticity` com `plano`; o atestado Sigstore só é conferido no fetch real, com o artefato baixado) e devolve `{ ok, dryRun, plan:"baixar", kind, version, files:{name, path, size}[] }` sem baixar o artefato nem criar a pasta de destino (consulta o registry e atualiza o cache do descritor); `size` só vem de `install.size` do descritor do motor, senão null.
 * @param {boolean=} opts.comAssinaturas só motor: grava também `<artefato>.sha256` e `<artefato>.sig`, os que foram conferidos (`salvarSidecars`); o motor atestado não tem .sig e grava só o .sha256, e os lista em `files` com `sidecar`.
 * @returns {Promise<{ok:true, kind:"engine"|"app", version:string, files:{path:string, signed?:boolean, sidecar?:string}[]} | {ok:false, reason:string}>}
 */
export async function fetchCommand(name, { version, registryUrl, destDir = process.cwd(), bundled, manifest, fetcher, appGet, comAssinaturas = false, soMotor = false, dryRun = false, log = () => {} } = {}) {
  const { local, reason } = embarcado(bundled);
  if (!local) { return { ok: false, reason }; }
  if (dryRun && comAssinaturas) { return { ok: false, reason: "--dry-run não combina com --com-assinaturas" }; }

  const pinned = (local.engines ?? []).find((e) => e.name === name);
  if (pinned) {
    const publicKey = pinned.install?.publicKey;
    if (!publicKey) { return { ok: false, reason: `${name}: o manifest embarcado não traz publicKey → sem chave do primeiro contato não baixo (ABORT)` }; }
    const { pin, reason: recusa } = pinFor(name, version, local);
    if (recusa) { return { ok: false, reason: recusa }; }
    const r = await resolve(name, { version: version ?? pin, registryUrl, refresh: true, ...(manifest ? { manifest } : {}) });
    if (r.ok && r.engine.status === "pending-release") { return { ok: false, reason: `${name} ainda não publicou release (status: pending-release)` }; }
    if (!r.ok) { return { ok: false, reason: r.reason }; }
    if (dryRun) { const recusa = fetchRefusal(r.engine, destDir) ?? mkdirRefusal(destDir, r.engine, mkdirSemCriar); if (recusa) { return recusa; } let auth; try { auth = await verifyAuthenticity(r.engine, null, { plano: true, trustedKeys: { [name]: publicKey } }); } catch (e) { auth = { ok: false, reason: `${name}: ${e.message}` }; } if (!auth.ok) { return auth; } return { ok: true, dryRun: true, plan: "baixar", kind: "engine", version: r.engine.version, files: [{ name: r.engine.assetName, path: join(destDir, r.engine.assetName), size: Number.isSafeInteger(r.engine.install.size) && r.engine.install.size >= 0 ? r.engine.install.size : null }], ...(r.engine.staleCache ? { staleCache: true } : {}) }; }
    const vistos = {};
    const guarda = async (url, ...resto) => {
      const bytes = await (fetcher ?? fetchBuf)(url, ...resto);
      if (url === r.engine.checksumUrl || url === r.engine.signatureUrl) { vistos[url] = bytes; }
      return bytes;
    };
    const f = await fetchArtifact(r.engine, { log, destDir, trustedKeys: { [name]: publicKey }, ...(comAssinaturas ? { fetcher: guarda } : fetcher ? { fetcher } : {}) });
    if (!f.ok) { return f; }
    const dif = await versaoDivergente(f.path, r.engine).catch((e) => `${name}: conferência da versão falhou: ${e.message}`);
    if (dif) { rmSync(f.path, { force: true }); return { ok: false, reason: dif }; }
    const files = [{ path: f.path, signed: f.signed, ...(f.attested ? { attested: true } : {}) }];
    if (comAssinaturas) {
      const s = await salvarSidecars(f.path, { sha256: vistos[r.engine.checksumUrl], sig: vistos[r.engine.signatureUrl], publicKey: r.engine.install?.publicKey ?? publicKey, algorithm: r.engine.install?.signatureAlgorithm, atestado: f.attested === true });
      if (!s.ok) { rmSync(f.path, { force: true }); return { ok: false, reason: `${name}: ${s.reason}` }; }
      files.push(...s.paths.map((path) => ({ path, sidecar: path.endsWith(".sig") ? "sig" : "sha256" })));
    }
    return { ok: true, kind: "engine", version: f.version, files, ...(r.engine.staleCache ? { staleCache: true } : {}) };
  }

  if (soMotor) { return { ok: false, reason: `"${name}" não é motor deste engine-kit: o documento do export só traz motores` }; }
  if (registryUrl) { return { ok: false, reason: `${name} é app: vem só do manifest embarcado no pacote, então --registry-url não se aplica` }; }
  const found = findApp(local, name);
  if (!found.ok) {
    const names = (list) => (list ?? []).map((x) => x.name).join(", ") || "(nenhum)";
    return { ok: false, reason: `"${name}" não é motor nem app deste engine-kit (motores: ${names(local.engines)}; apps: ${names(local.apps)}) → atualize o kit (npx engine-kit@latest fetch ${name})` };
  }
  if (comAssinaturas) { return { ok: false, reason: `${name} é app: --com-assinaturas vale só para motor` }; }
  if (version && !SEMVER.test(version)) { return { ok: false, reason: `${name}: versão "${version}" não é semver (x.y.z)` }; }
  const app = version ? { ...found.app, version } : found.app;
  if (app.release.signatureRequired && !app.release.publicKey) { return { ok: false, reason: `${name}: signatureRequired sem publicKey na entrada do app` }; }
  if (dryRun) { const recusa = mkdirRefusal(destDir, app, mkdirSemCriar); if (recusa) { return recusa; } return { ok: true, dryRun: true, plan: "baixar", kind: "app", version: app.version, files: appAssetUrls(app).assets.map((a) => ({ name: a.name, path: join(destDir, a.name), size: null })) }; }
  const v = await verifyAppRelease(app, { log, destDir, ...(appGet ? { get: appGet } : {}) });
  return v.ok ? { ok: true, kind: "app", version: app.version, files: v.assets.map((a) => ({ path: a.path, signed: a.signed })) } : v;
}
