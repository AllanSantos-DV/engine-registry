// engine-kit/lock.mjs — `engine-kit lock [motor...]` e `engine-kit check --lock [arquivo]`: a trava de motores de um projeto.
//
// O lock diz, por motor, nome, versão, o sha256 do artefato da release e o sha256 dos arquivos instalados: nenhum caminho, usuário ou máquina.
// O sha256 do artefato é sempre o de um artefato cuja assinatura (publicKey do manifest EMBARCADO) e versão conferiram; o `check --lock` não usa rede.
// Instalação sem registro de hashes só é travada depois de conferida arquivo a arquivo contra esse artefato; aí ganha o registro.
// NUNCA lança: devolve { ok, reason }.
import {mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {basename, join} from "node:path";
import {anuncio} from "./busca.mjs";
import {artefatoRegistrado, registrarArtefato} from "./artefatos.mjs";
import {embarcado} from "./ensure.mjs";
import {arquivosInstalados, gravarJson, pastasInstaladas} from "./export-import.mjs";
import {verifyInstall, verifyRoot} from "./diagnose.mjs";
import {fetchCommand} from "./fetch.mjs";
import {extractTgz, FILES_MANIFEST, hashTree} from "./provision.mjs";
import {resolve} from "./resolve.mjs";
import {sha256} from "./signature.mjs";

export const LOCK_FILE = "engine-kit.lock.json";
const HEX = /^[0-9a-f]{64}$/;

/** sha256 das linhas `sha256  caminho`, em ordem de caminho, dos arquivos do registro lidos do disco agora (sem registro, todos os da pasta). */
function sha256DosArquivos(bin) {
  const {fonte, arquivos} = arquivosInstalados(bin), disco = fonte === "disco" ? arquivos : hashTree(bin);
  return sha256(Object.keys(arquivos).sort().map((f) => `${disco[f] ?? "ausente"}  ${f}\n`).join(""), "hex");
}

/**
 * O sha256 do artefato instalado: o registrado pelo `ensure` (sem rede) ou, sem registro, o do artefato baixado agora pelo `fetch`, que confere
 * sha256, assinatura e a versão pelos bytes. O `.sha256` solto não serve: a assinatura cobre o hash, não a versão. Lança se não conferir.
 * @param {{bundled:object, fetcher?:Function, log?:Function, avisar?:Function, semRegistro?:string|false}} opts `semRegistro` = pasta instalada sem registro de hashes: baixa sempre, compara-a com o conteúdo do artefato e grava o registro.
 */
async function artefatoDe(name, version, {bundled, fetcher, log = console.error, avisar, semRegistro}) {
  const registrado = !semRegistro && artefatoRegistrado(name, version); if (registrado) return registrado;
  const dizer = anuncio(`artefato de ${name} v${version}`, "o motor instalado segue rodando; resolva o motivo e rode `engine-kit lock` de novo", {log, ...(avisar && {avisar})});
  const destDir = join(verifyRoot(), "..", "lock", `${name}-${process.pid}`);
  dizer("inicio", "baixando para conferir assinatura e versão");
  try {
    const f = await fetchCommand(name, {version, bundled, manifest: bundled, destDir, log, ...(fetcher && {fetcher})});
    if (!f.ok) throw Error(f.reason);
    const sha = hashTree(destDir)[basename(f.files[0].path)];
    if (semRegistro) await adotar(name, f.files[0].path, join(destDir, "extraido"), semRegistro);
    registrarArtefato(name, version, sha);
    dizer("conclusao", "conferido");
    return sha;
  } catch (e) {
    dizer("falha", `degradado: ${e.message}`);
    throw e;
  } finally {rmSync(destDir, {recursive: true, force: true});}
}

/** Grava em `bin` o registro de hashes do artefato, se os arquivos dele em disco forem os mesmos; senão lança nomeando-os. */
async function adotar(name, tgz, dir, bin) {
  mkdirSync(dir);
  const ex = await extractTgz(tgz, dir); if (!ex.ok) throw Error(ex.reason);
  const doArtefato = hashTree(dir), disco = hashTree(bin), difere = Object.keys(doArtefato).filter((f) => disco[f] !== doArtefato[f]);
  if (difere.length) throw Error(`instalação sem registro de hashes difere do artefato assinado: ${difere.join(", ")}; para reinstalar, rode \`engine-kit stop ${name}\`, apague ${bin} e rode \`engine-kit ensure ${name}\``);
  writeFileSync(join(bin, FILES_MANIFEST), JSON.stringify(doArtefato));
}

/**
 * `engine-kit lock [motor...]`: grava `engine-kit.lock.json` em `dir` com os motores pedidos (sem nomes, todos os instalados).
 * Qualquer motor que não se possa travar (ausente, adulterado, artefato que não confere) recusa o lock inteiro, sem gravar.
 * @param {string[]} nomes
 * @param {{bundled?:object, dir?:string, fetcher?:Function, log?:Function, avisar?:Function}=} opts `bundled` = manifest embarcado; `fetcher` = download (testes).
 * @returns {Promise<{ok:true, file:string, engines:{name:string, version:string, artifactSha256:string, filesSha256:string}[]} | {ok:false, reason:string}>}
 */
export async function lockCommand(nomes = [], {bundled, dir = ".", ...rede} = {}) {
  let engines;
  const falhas = [];
  try {
    const p = pastasInstaladas(bundled); if (!p.ok) return p;
    const {local} = embarcado(bundled);
    const pedidos = nomes.length ? [...new Set(nomes)] : p.engines.filter((e) => !e.repetido).map((e) => e.name);
    if (!pedidos.length) return {ok: false, reason: "nenhum motor instalado aqui: nada para travar"};
    engines = [];
    for (const name of pedidos.sort()) {
      try {
        const aqui = p.engines.find((e) => e.name === name);
        if (!aqui) throw Error("não instalado aqui pelo engine-kit");
        const r = await resolve(name, {manifest: local, version: aqui.version}); if (!r.ok) throw Error(r.reason);
        if (!r.engine.install.publicKey) throw Error("o manifest embarcado não declara publicKey: não há como conferir o artefato");
        const integro = verifyInstall(r.engine);
        if (integro.state === "ADULTERADO" || integro.state === "ILEGÍVEL") throw Error(`instalação ${integro.state} (${integro.detail})`);
        engines.push({name, version: aqui.version, artifactSha256: await artefatoDe(name, aqui.version, {...rede, bundled: local, semRegistro: integro.state === "SEM-REGISTRO" && aqui.bin}), filesSha256: sha256DosArquivos(aqui.bin)});
      } catch (e) {falhas.push(`${name}: ${e.message}`);}
    }
  } catch (e) {return {ok: false, reason: e.message};}
  if (falhas.length) return {ok: false, reason: falhas.join("; ")};
  const file = join(dir, LOCK_FILE), g = gravarJson(file, {formato: 1, engines});
  return g.ok ? {ok: true, file, engines} : g;
}

/**
 * `engine-kit check --lock [arquivo]`: compara a versão e o sha256 dos arquivos instalados com os do lock. Sem rede e sem gravar.
 * O `artifactSha256` não é reconferido: o kit não guarda o artefato depois de extraí-lo.
 * @param {string=} file
 * @param {{bundled?:object}=} opts `bundled` = manifest embarcado (testes).
 * @returns {{ok:boolean, file:string, engines:{name:string, version:string, differences:string[]}[]} | {ok:false, reason:string}}
 */
export function checkLockCommand(file = LOCK_FILE, {bundled} = {}) {
  let doc;
  try {doc = JSON.parse(readFileSync(file, "utf8"));} catch (e) {return {ok: false, reason: `não consegui ler ${file}: ${e.message}`};}
  const travado = (e) => typeof e?.name === "string" && typeof e.version === "string" && HEX.test(e.artifactSha256) && HEX.test(e.filesSha256);
  if (doc?.formato !== 1 || !Array.isArray(doc.engines) || !doc.engines.length || !doc.engines.every(travado)) return {ok: false, reason: `${file} não é um lock do engine-kit (formato 1, com name, version, artifactSha256 e filesSha256 por motor)`};
  const p = pastasInstaladas(bundled); if (!p.ok) return p;
  const engines = doc.engines.map(({name, version, filesSha256}) => {
    const aqui = p.engines.find((e) => e.name === name), differences = [];
    if (!aqui) differences.push(`não instalado (o lock pede v${version})`);
    else {
      if (aqui.version !== version) differences.push(`versão instalada v${aqui.version}, o lock pede v${version}`);
      try {
        if (sha256DosArquivos(aqui.bin) !== filesSha256) {
          const i = verifyInstall(aqui.engine);
          differences.push(`arquivos instalados diferem do lock${i.state === "ADULTERADO" ? ` (${i.detail})` : ""}`);
        }
      } catch (e) {differences.push(e.message);}
    }
    return {name, version, differences};
  });
  return {ok: engines.every((e) => !e.differences.length), file, engines};
}
