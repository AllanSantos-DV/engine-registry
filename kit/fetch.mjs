// engine-kit/fetch.mjs — `npx engine-kit fetch <motor|app>`: baixa e confere, sem instalar.
//
// A mesma raiz de confiança do `ensure`: a chave do primeiro contato vem do manifest.json que viaja DENTRO do
// pacote. Motor: resolve no registry e `fetchArtifact` (sha256 + Ed25519 fail-closed). App: os assets do descritor
// embarcado, conferidos por `verifyAppRelease`. O que passou na conferência vai para `destDir`; nada é instalado nem
// executado, e o HOME do motor não é tocado. NUNCA lança: devolve { ok, reason }.
import {resolve} from "./resolve.mjs";
import {fetchArtifact, fetchRefusal, mkdirRefusal, verifyAuthenticity, fetchBuf, extractTgz, installedVersion, rmTree, SEMVER} from "./provision.mjs";
import {dropFile} from "./trust.mjs";
import {verifyDigest, DEFAULT_ALGORITHM, ko} from "./signature.mjs";
import {accessSync, closeSync, createReadStream, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync} from "node:fs";
import {createHash, randomUUID} from "node:crypto";
import {basename, dirname, join, resolve as absoluto} from "node:path";
import {verifyAppRelease, findApp, appAssetUrls} from "./app-release.mjs";
import {embarcado, pinFor, comPolitica, ATESTADOS} from "./ensure.mjs";
import {verifyRoot} from "./diagnose.mjs";
export {verifyRoot};

/** sha256 (32 bytes) de um arquivo lido em fluxo: o artefato nunca é lido inteiro em memória. */
const digestDe = async (arquivo) => {const h = createHash("sha256"); for await (const pedaco of createReadStream(arquivo)) {h.update(pedaco);} return h.digest();};

/** O que `mkdirSync(dir, { recursive: true })` recusaria, sem criar nada: o primeiro ancestral existente de `dir` tem de ser uma pasta gravável. Lança como o `mkdirSync`. */
const mkdirSemCriar = (dir) => {let d = absoluto(dir); while (!existsSync(d) && d !== dirname(d)) {d = dirname(d);} if (!statSync(d).isDirectory()) {throw new Error(`${d} não é uma pasta`);} accessSync(d, 2);};

/**
 * Roda `produzir(stage)` numa pasta de staging dentro de `destDir` (mesmo volume: o rename é atômico) e só depois entrega os arquivos que ela devolveu, todos ou nenhum:
 * o que já existia sai do caminho e volta se algum rename falhar, e destino que é pasta é recusado. Falha em qualquer passo não toca no que estava em `destDir`.
 * @param {string} destDir pasta de destino.
 * @param {string} quem prefixo da recusa.
 * @param {(m:string) => void} log recebe a linha com o caminho final, dentro da entrega: se ela lançar, a entrega é desfeita.
 * @param {(stage:string) => Promise<{ok:true, files:{path:string}[]} | {ok:false, reason:string}>} produzir grava e confere os arquivos em `stage`.
 * @returns {Promise<object>} o resultado de `produzir` com `files[].path` já em `destDir`, ou a recusa (a exceção de `produzir` vira recusa com a razão dela). Nunca lança.
 */
async function emStage(destDir, quem, log, produzir) {
  const stage = join(destDir, `.engine-kit-fetch-${randomUUID()}`), desfaz = []; let manter;
  try {
    const r = await produzir(stage); if (!r.ok) return r;
    const files = r.files.map((f) => ({...f, path: join(destDir, basename(f.path))}));
    r.files.forEach((f, i) => {const final = files[i].path, guarda = `${f.path}.anterior`, antes = lstatSync(final, {throwIfNoEntry: false}); if (antes?.isDirectory()) throw new Error(`${final} é uma pasta`); if (antes) {renameSync(final, guarda); desfaz.push(() => renameSync(guarda, final));} renameSync(f.path, final); desfaz.push(() => rmSync(final));});
    log(`${quem}gravado em ${files.map((f) => f.path).join(", ")}`);
    return {...r, files};
  } catch (e) {
    for (const u of desfaz.reverse()) try {u();} catch {manter = true;}
    return ko(`${quem}não consegui concluir em ${destDir}: ${e?.message || e}${manter ? ` — o que existia antes ficou em ${stage}` : ""}`);
  } finally {if (!manter) rmTree(stage);}
}

/** Lê até `n` bytes de `fd` a partir de `pos`, nunca além do fim do arquivo (`pos` depois do fim lança): o tamanho escrito num zip ou PE hostil não decide a alocação. */
const ler = (fd, pos, n) => {const b = Buffer.alloc(Math.min(n, fstatSync(fd).size - pos)); return b.subarray(0, readSync(fd, b, {position: pos}));};

/** Versão pelo nome no diretório central do zip (lido do fim do arquivo, sem extrair): o wheel `<dist>-<versão>-<tags>.whl` dentro do instalador, ou o `<dist>-<versão>.dist-info/` do próprio wheel. */
const versaoDoZip = (fd, tam) => {const t = ler(fd, Math.max(0, tam - 65557), 65557), e = t.lastIndexOf("PK\x05\x06"); return e < 0 ? undefined : /[\w.]+-(\d[^-/\0]*)(?:-[^/\0]*\.whl|\.dist-info\/)/.exec(ler(fd, t.readUInt32LE(e + 16), t.readUInt32LE(e + 12)).toString())?.[1];};

/** `ProductVersion` do recurso de versão do PE, lido da seção `.rsrc` (o instalador Inno Setup traz o stub no começo e os dados depois). */
const versaoDoPe = (fd) => {const h = ler(fd, 0, 4096), pe = h.readUInt32LE(60), o = h.indexOf(".rsrc\0\0\0", pe); return h.readUInt32LE(pe) === 0x4550 && o > 0 ? /ProductVersion\0+([^\0\s]+)/.exec(ler(fd, h.readUInt32LE(o + 20), h.readUInt32LE(o + 16)).toString("utf16le"))?.[1] : undefined;};

/**
 * A assinatura prova quem publicou o artefato, não qual versão ele é: uma release antiga legitimamente assinada passaria. A versão sai dos bytes do próprio artefato,
 * que a assinatura cobre, sem executá-lo: `.tgz` pelo `package.json` extraído (o `provision` faz a mesma conferência ao instalar; o hash do marcador de extração é calculado em fluxo),
 * `.zip` pelo nome do wheel no diretório central, `.whl` pelo `<dist>-<versão>.dist-info/` do próprio wheel, `.exe` pelo `ProductVersion` do PE. Zip, wheel ou exe sem versão legível é recusado; instalador de outro formato fica como veio.
 * O `package.json` do `.tgz` vale na raiz ou em `package/` (o prefixo do `npm pack`): o `extractTgz` leva esse layout para a raiz, o mesmo que o `provision` instala.
 * @param {string} arquivo artefato já gravado.
 * @param {{name:string, version:string}} engine motor ou app, com a versão que o descritor pede.
 * @returns {Promise<string|null>} o motivo da recusa, ou null se confere. Lança se não consegue ler o artefato.
 */
export async function versaoDivergente(arquivo, engine) {
  const tgz = /\.(tgz|tar\.gz)$/i.test(arquivo), leitor = /\.(zip|whl)$/i.test(arquivo) ? versaoDoZip : /\.exe$/i.test(arquivo) ? versaoDoPe : null;
  if (!tgz && !leitor) return null;
  if (!SEMVER.test(engine.version)) return `${engine.name}: versão "${engine.version}" não é semver (x.y.z)`;
  let got;
  if (leitor) {const fd = openSync(arquivo, "r"); try {got = leitor(fd, fstatSync(fd).size);} catch { /* ilegível */} finally {closeSync(fd);}}
  else {
    const dir = join(verifyRoot(), `${engine.name}-${engine.version}`), marker = join(dir, ".sha256"), hash = (await digestDe(arquivo)).toString("hex");
    let feito = false;
    try {feito = readFileSync(marker, "utf8") === hash && !!installedVersion(dir);} catch { /* sem marcador: extrai */}
    if (!feito) {rmTree(dir); mkdirSync(dir, {recursive: true}); const ex = await extractTgz(arquivo, dir); if (!ex.ok) {rmTree(dir); return `${engine.name}: ${ex.reason}`;} writeFileSync(marker, hash);}
    got = installedVersion(dir);
  }
  return got === engine.version ? null : `${engine.name}: o artefato diz v${got ?? "? (versão ausente/ilegível)"} e o registry pede v${engine.version} → ABORT (arquivo removido)`;
}

/** O primeiro bundle da resposta da API que passa sozinho na conferência do `provision`: é o que o `--de-arquivo` vai reler. Lança se nenhum passa. */
const bundleQueConfere = async (engine, arquivo, resposta, publicKey) => {
  const digest = await digestDe(arquivo);
  for (const a of JSON.parse(resposta).attestations) {
    const so = async () => JSON.stringify({attestations: [a]});
    if ((await verifyAuthenticity(engine, digest, {fetcher: so, trustedKeys: {[engine.name]: publicKey}, log: () => {}})).ok) return a.bundle;
  }
  throw new Error(`${engine.name}: nenhum atestado da resposta confere de novo, não gravo o bundle`);
};

/**
 * Confere os sidecars contra o artefato já gravado e os grava ao lado dele, `<arquivo>.sha256` e `<arquivo>.sig`; o `fetch` chama com o artefato ainda no staging, de onde tudo segue junto para o destino.
 * A conferência é a do `provision`: o sha256 do sidecar é o hash do artefato gravado e a assinatura Ed25519 confere, sobre esse hash, com a chave dada.
 * Falha apaga o que gravou. Nunca lança.
 * @param {string} arquivo artefato.
 * Motor atestado (o artefato já passou pelo atestado Sigstore e o `provision` não busca o .sig): `atestado:true` grava o .sha256 e, com `bundle`, o `<arquivo>.sigstore.json`.
 * @param {{sha256:Buffer|string, sig?:Buffer|string, publicKey?:string, algorithm?:string, atestado?:boolean, bundle?:object}} sidecars os bytes dos sidecars e a chave do manifest embarcado; `sig` e `publicKey` só são dispensados com `atestado`.
 * @returns {Promise<{ok:true, paths:string[]} | {ok:false, reason:string}>} `paths` = o .sha256 e, fora do `atestado`, o .sig gravados.
 */
export async function salvarSidecars(arquivo, {sha256, sig, publicKey, algorithm = DEFAULT_ALGORITHM, atestado = false, bundle}) {
  let digest;
  try {digest = await digestDe(arquivo);} catch (e) {return ko(`não consegui ler ${arquivo}: ${e.message}`);}
  const dito = String(sha256).trim().split(/\s+/)[0].toLowerCase();
  if (dito !== digest.toString("hex")) return ko(`sidecar .sha256 (${dito.slice(0, 12)}…) não é o hash do artefato gravado → ABORT`);
  if (!atestado) {const v = verifyDigest(digest, sig, publicKey, {algorithm}); if (!v.ok) {return v;}}
  const gravar = [[`${arquivo}.sha256`, sha256], ...(atestado ? [] : [[`${arquivo}.sig`, sig]]), ...(bundle ? [[`${arquivo}.sigstore.json`, JSON.stringify(bundle)]] : [])];
  try {for (const [p, bytes] of gravar) writeFileSync(p, bytes);}
  catch (e) {for (const [p] of gravar) dropFile(p); return ko(`não consegui gravar os sidecars: ${e.message}`);}
  return {ok: true, paths: gravar.map(([p]) => p)};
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
 * @param {boolean=} opts.comAssinaturas só motor: grava também `<artefato>.sha256` e `<artefato>.sig`, os que foram conferidos (`salvarSidecars`); o motor atestado não tem .sig e grava o .sha256 e o `<artefato>.sigstore.json` que conferiu, e os lista em `files` com `sidecar`.
 * @returns {Promise<{ok:true, kind:"engine"|"app", version:string, files:{path:string, signed?:boolean, sidecar?:string}[]} | {ok:false, reason:string}>}
 */
export async function fetchCommand(name, {version, registryUrl, destDir = process.cwd(), bundled, manifest, fetcher, appGet, comAssinaturas = false, soMotor = false, dryRun = false, log = () => {}} = {}) {
  const {local, reason} = embarcado(bundled);
  if (!local) return {ok: false, reason};
  if (dryRun && comAssinaturas) return ko("--dry-run não combina com --com-assinaturas");

  const pinned = (local.engines ?? []).find((e) => e.name === name);
  if (pinned) {
    const publicKey = pinned.install?.publicKey;
    if (!publicKey) return ko(`${name}: o manifest embarcado não traz publicKey → sem chave do primeiro contato não baixo (ABORT)`);
    const {pin, reason: recusa} = pinFor(name, version, local);
    if (recusa) return ko(recusa);
    const r = await resolve(name, {version: version ?? pin, registryUrl, refresh: true, ...(manifest ? {manifest} : {})});
    if (r.ok && r.engine.status === "pending-release") return ko(`${name} ainda não publicou release (status: pending-release)`);
    if (!r.ok) return ko(r.reason);
    const previa = fetchRefusal(r.engine, destDir); if (previa) return previa;
    if (dryRun) {const recusa = mkdirRefusal(destDir, r.engine, mkdirSemCriar); if (recusa) {return recusa;} let auth; try {auth = await verifyAuthenticity(r.engine, null, {plano: true, trustedKeys: {[name]: publicKey}});} catch (e) {auth = ko(`${name}: ${e.message}`);} if (!auth.ok) {return auth;} return {ok: true, dryRun: true, plan: "baixar", kind: "engine", version: r.engine.version, files: [{name: r.engine.assetName, path: join(destDir, r.engine.assetName), size: Number.isSafeInteger(r.engine.install.size) && r.engine.install.size >= 0 ? r.engine.install.size : null}], ...(r.engine.staleCache ? {staleCache: true} : {})};}
    const vistos = {}, guarda = async (url, ...resto) => {const bytes = await (fetcher ?? fetchBuf)(url, ...resto); if (url === r.engine.checksumUrl || url === r.engine.signatureUrl) {vistos[url] = bytes;} if (ATESTADOS.test(url)) {vistos.atestados = bytes;} return bytes;};
    return emStage(destDir, `${name}: `, log, async (stage) => {
      const engine = comPolitica(r.engine, fetcher, pinned, registryUrl), f = await fetchArtifact(engine, {log, destDir: stage, trustedKeys: {[name]: publicKey}, ...(comAssinaturas ? {fetcher: guarda} : fetcher ? {fetcher} : {})});
      if (!f.ok) return f;
      const dif = await versaoDivergente(f.path, r.engine), files = [{path: f.path, signed: f.signed, ...(f.attested ? {attested: true} : {})}];
      if (dif) return ko(dif);
      const bundle = comAssinaturas && f.attested ? await bundleQueConfere(engine, f.path, vistos.atestados, publicKey) : undefined;
      const s = comAssinaturas && await salvarSidecars(f.path, {sha256: vistos[r.engine.checksumUrl], sig: vistos[r.engine.signatureUrl], publicKey: r.engine.install?.publicKey ?? publicKey, algorithm: r.engine.install?.signatureAlgorithm, atestado: f.attested === true, bundle});
      if (s && !s.ok) return ko(`${name}: ${s.reason}`);
      return {ok: true, kind: "engine", version: f.version, files: files.concat(s ? s.paths.map((path) => ({path, sidecar: path.endsWith(".sig") ? "sig" : path.endsWith(".sigstore.json") ? "sigstore" : "sha256"})) : []), ...(r.engine.staleCache ? {staleCache: true} : {})};
    });
  }

  if (soMotor) return ko(`"${name}" não é motor deste engine-kit: o documento do export só traz motores`);
  if (registryUrl) return ko(`${name} é app: vem só do manifest embarcado no pacote, então --registry-url não se aplica`);
  const found = findApp(local, name);
  if (!found.ok) {const names = (list) => (list ?? []).map((x) => x.name).join(", ") || "(nenhum)"; return ko(`"${name}" não é motor nem app deste engine-kit (motores: ${names(local.engines)}; apps: ${names(local.apps)}) → atualize o kit (npx engine-kit@latest fetch ${name})`);}
  if (comAssinaturas) return ko(`${name} é app: --com-assinaturas vale só para motor`);
  if (version && !SEMVER.test(version)) return ko(`${name}: versão "${version}" não é semver (x.y.z)`);
  const app = version ? {...found.app, version} : found.app;
  if (app.release.signatureRequired && !app.release.publicKey) return ko(`${name}: signatureRequired sem publicKey na entrada do app`);
  if (dryRun) {const recusa = mkdirRefusal(destDir, app, mkdirSemCriar); if (recusa) {return recusa;} return {ok: true, dryRun: true, plan: "baixar", kind: "app", version: app.version, files: appAssetUrls(app).assets.map((a) => ({name: a.name, path: join(destDir, a.name), size: null}))};}
  return emStage(destDir, `${name}: `, log, async (stage) => {const v = await verifyAppRelease(app, {log, destDir: stage, ...(appGet ? {get: appGet} : {})}); if (!v.ok) return v; for (const a of v.assets) {const d = await versaoDivergente(a.path, app); if (d) return ko(d);} return {ok: true, kind: "app", version: app.version, files: v.assets.map((a) => ({path: a.path, signed: a.signed}))};});
}
