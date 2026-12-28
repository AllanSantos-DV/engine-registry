// engine-kit/lock.mjs — `engine-kit lock [motor...]` e `engine-kit check --lock [arquivo]`: a trava de motores de um projeto.
//
// O lock diz, por motor, nome, versão, o sha256 do artefato da release e o sha256 dos arquivos instalados: nenhum caminho, usuário ou máquina.
// O sha256 do artefato só é gravado depois de o `.sig` da release conferi-lo contra a publicKey do manifest EMBARCADO; o `check --lock` não usa rede.
// NUNCA lança: devolve { ok, reason }.
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {buscarVisivel} from "./busca.mjs";
import {embarcado} from "./ensure.mjs";
import {arquivosInstalados, gravarJson, pastasInstaladas} from "./export-import.mjs";
import {verifyInstall} from "./diagnose.mjs";
import {hashTree} from "./provision.mjs";
import {resolve} from "./resolve.mjs";
import {sha256, verifyDigest} from "./signature.mjs";

export const LOCK_FILE = "engine-kit.lock.json";
const HEX = /^[0-9a-f]{64}$/;

/** sha256 das linhas `sha256  caminho`, em ordem de caminho, dos arquivos do registro lidos do disco agora (sem registro, todos os da pasta). */
function sha256DosArquivos(bin) {
  const {fonte, arquivos} = arquivosInstalados(bin), disco = fonte === "disco" ? arquivos : hashTree(bin);
  return sha256(Object.keys(arquivos).sort().map((f) => `${disco[f] ?? "ausente"}  ${f}\n`).join(""), "hex");
}

/**
 * O sha256 do artefato da release, pelo sidecar `.sha256`, conferido pelo `.sig`. Lança se não conferir.
 * A cópia em disco de um sidecar que não confere é buscada de novo: sem isso uma resposta ruim travaria todo lock seguinte.
 */
async function artefatoAssinado(engine, opts) {
  const {publicKey, signatureAlgorithm: algorithm} = engine.install;
  if (!publicKey) throw Error("o manifest embarcado não declara publicKey: não há como conferir o artefato");
  const busca = {...opts, recurso: `artefato de ${engine.name} v${engine.version}`, proximoPasso: "Rode `engine-kit lock` de novo com rede.", emUso: true};
  const soma = (t) => {const h = t.trim().split(/\s+/)[0].toLowerCase(); if (!HEX.test(h)) throw Error("sidecar .sha256 sem um sha256"); return h;};
  let motivo;
  for (const imutavel of [true, false]) {
    const s = await buscarVisivel(engine.checksumUrl, {...busca, imutavel, validar: soma});
    if (!s.ok) throw Error(s.reason);
    const assinatura = (t) => {const v = verifyDigest(Buffer.from(s.dados, "hex"), Buffer.from(t, "latin1"), publicKey, {algorithm}); if (!v.ok) throw Error(v.reason);};
    const a = await buscarVisivel(engine.signatureUrl, {...busca, imutavel, validar: assinatura, codificacao: "latin1"});
    if (a.ok) return s.dados;
    motivo = a.reason;
    if (s.origem !== "disco") break;
  }
  throw Error(motivo);
}

/**
 * `engine-kit lock [motor...]`: grava `engine-kit.lock.json` em `dir` com os motores pedidos (sem nomes, todos os instalados).
 * Qualquer motor que não se possa travar (ausente, adulterado, artefato que não confere) recusa o lock inteiro, sem gravar.
 * @param {string[]} nomes
 * @param {{bundled?:object, dir?:string, buscar?:Function, log?:Function, avisar?:Function}=} opts `bundled` = manifest embarcado (testes).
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
        const integro = verifyInstall(r.engine);
        if (integro.state === "ADULTERADO" || integro.state === "ILEGÍVEL") throw Error(`instalação ${integro.state} (${integro.detail})`);
        engines.push({name, version: aqui.version, artifactSha256: await artefatoAssinado(r.engine, rede), filesSha256: sha256DosArquivos(aqui.bin)});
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
