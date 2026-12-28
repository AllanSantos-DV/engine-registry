// engine-kit/app-release.mjs — a release de um APLICATIVO (manifest.apps), não de um motor.
//
// Um app não é provisionado pelo kit: não há home, entry nem lifecycle. O que o registry garante
// é o download — cada asset publicado, com .sha256 e (se o app tiver chave) .sig conferindo.
// Este módulo monta as URLs a partir da entrada e faz essa prova; o CLI é
// `node kit/verify-release.mjs --app <nome>`.
//
// NUNCA lança: devolve { ok:false, reason } com o asset que falhou.
import {createHash} from "node:crypto";
import {mkdirSync, writeFileSync, renameSync} from "node:fs";
import {join} from "node:path";
import {fill} from "./resolve.mjs";
import {verifyBlob, DEFAULT_ALGORITHM} from "./signature.mjs";
import {fetchRefusal} from "./provision.mjs";

/** Acha a entrada `name` em manifest.apps. */
export function findApp(manifest, name) {
  const app = (manifest?.apps ?? []).find((a) => a?.name === name);
  if (!app) {
    const known = (manifest?.apps ?? []).map((a) => a?.name).join(", ") || "(nenhum)";
    return {ok: false, reason: `app "${name}" não existe em manifest.apps (registrados: ${known})`};
  }
  return {ok: true, app};
}

/**
 * Expande os templates da entrada: nome com {version}; checksum e signature com {asset} e
 * {version}. Nome literal (sem placeholder) passa intacto.
 */
export function appAssetUrls(app) {
  const vars = {version: app.version};
  const tag = fill(app.release.tag, vars);
  const base = `https://github.com/${app.release.repo}/releases/download/${tag}`;
  return {
    tag,
    assets: app.release.assets.map((a) => {
      const name = fill(a.name, vars);
      const checksum = fill(a.checksum, {...vars, asset: name});
      const signature = fill(a.signature ?? "{asset}.sig", {...vars, asset: name});
      return {
        name,
        platform: a.platform,
        url: `${base}/${encodeURIComponent(name)}`,
        checksumUrl: `${base}/${encodeURIComponent(checksum)}`,
        signatureUrl: `${base}/${encodeURIComponent(signature)}`,
      };
    }),
  };
}

/**
 * GET anônimo de um asset, usado pelo `verifyAppRelease` e pelo `verify-release`.
 * O prazo é por INATIVIDADE (`idleMs` sem nenhum byte): um link lento que segue recebendo não expira, até o teto
 * absoluto `maxMs`. Conexão que cai no meio do fluxo é retomada com `Range` do ponto recebido, até `retries` vezes;
 * o digest e a assinatura seguem conferidos sobre o arquivo inteiro. Registra o progresso a cada `progressMs` e, na
 * falha, o motivo e a próxima ação.
 * Technical doc: docs/scope/technical/kit.md#kit/app-release.mjs::callback@4
 */
export async function anonymousGet(url, {idleMs = 120000, maxMs = 6 * 3600000, progressMs = 15000, retries = 10, log = () => {}} = {}) {
  const ac = new AbortController(), chunks = [];
  let why, got = 0, next = Date.now() + progressMs, idle, total = 0;
  const stop = (m) => {why ??= m; ac.abort();};
  const arm = () => {clearTimeout(idle); idle = setTimeout(stop, idleMs, `${idleMs / 1000} s sem receber nenhum byte`);};
  const hard = setTimeout(stop, maxMs, `teto de ${maxMs / 60000} min atingido`);
  try {
    for (let tentativa = 0; ; tentativa++) {
      try {
        arm();
        // Sem Authorization de propósito: a promessa do registry é download SEM login.
        const res = await fetch(url, {signal: ac.signal, headers: got ? {range: `bytes=${got}-`} : {}});
        if (!res.ok) {throw new Error(`HTTP ${res.status} em ${url}`);}
        if (got && res.status !== 206) {throw new Error(`o servidor não retomou o download de ${url} (HTTP ${res.status} ao pedir bytes=${got}-)`);}
        total ||= got + +res.headers.get("content-length");
        for await (const c of res.body) {
          arm(); chunks.push(c); got += c.length;
          if (Date.now() >= next) {next = Date.now() + progressMs; log(`baixando ${url.split("/").pop()}: ${(got / 2 ** 20).toFixed(1)}${total > got ? ` de ${(total / 2 ** 20).toFixed(1)}` : ""} MiB`);}
        }
        break;
      } catch (e) {
        if (why || !got || tentativa >= retries || /^HTTP|não retomou/.test(e.message)) throw e;
        log(`conexão caiu em ${(got / 2 ** 20).toFixed(1)} MiB (${e.message}); retomando (${tentativa + 1}/${retries})`);
      }
    }
    return Buffer.concat(chunks, got);
  } catch (e) {
    if (!why) throw e;
    const err = new Error(`download interrompido (${why}) após ${(got / 2 ** 20).toFixed(1)} MiB de ${url}; próxima ação: confira a rede e rode o verify-release de novo`);
    log(err.message);
    throw err;
  } finally {clearTimeout(idle); clearTimeout(hard);}
}

/**
 * Baixa TODOS os assets da entrada e confere sha256 e, havendo publicKey, a assinatura — mais a
 * metade negativa (adulterado é recusado).
 * @param opts.get  fetcher injetável (testes); padrão = GET anônimo.
 * @param opts.destDir  se vier, grava os assets conferidos nessa pasta, só depois de TODOS conferirem (.part → rename).
 * @returns {Promise<{ok:true, assets:object[]} | {ok:false, reason:string}>}
 */
export async function verifyAppRelease(app, {get = anonymousGet, log = () => {}, destDir} = {}) {
  const {publicKey, signatureRequired} = app.release;
  if (signatureRequired && !publicKey) return {ok: false, reason: "signatureRequired sem publicKey na entrada do app — corrija antes de anunciar"};
  const algorithm = app.release.signatureAlgorithm ?? DEFAULT_ALGORITHM;
  const {assets} = appAssetUrls(app);
  const recusa = assets.map((a) => fetchRefusal({assetName: a.name, version: app.version, name: app.name}, destDir, true)).find(Boolean);
  if (recusa) return recusa;
  const results = [];
  const blobs = [];

  for (const a of assets) {
    let blob, sha;
    try {blob = await get(a.url);} catch (e) {return {ok: false, reason: `${a.name}: asset não baixou — ${e.message}`};}
    try {sha = String(await get(a.checksumUrl)).trim().split(/\s+/)[0].toLowerCase();}
    catch (e) {return {ok: false, reason: `${a.name}: sidecar .sha256 não baixou — ${e.message}`};}

    const actual = createHash("sha256").update(blob).digest("hex");
    if (actual !== sha) {return {ok: false, reason: `${a.name}: SHA256 divergente (release=${sha.slice(0, 12)}… baixado=${actual.slice(0, 12)}…)`};}

    let signed = false;
    if (publicKey) {
      let sig;
      try {sig = await get(a.signatureUrl);} catch (e) {return {ok: false, reason: `${a.name}: sidecar .sig não baixou — ${e.message}`};}
      const v = verifyBlob(blob, sig, publicKey, {algorithm});
      if (!v.ok) {return {ok: false, reason: `${a.name}: ${v.reason}`};}
      if (verifyBlob(Buffer.concat([blob, Buffer.from([0])]), sig, publicKey, {algorithm}).ok) return {ok: false, reason: `${a.name}: a verificação ACEITOU um artefato adulterado — contrato quebrado`};
      signed = true;
    }
    log(`${a.name}: sha256 ${actual} OK${signed ? `, assinatura ${algorithm} OK` : ""}`);
    results.push({name: a.name, platform: a.platform, sha256: actual, signed});
    blobs.push(blob);
  }
  if (destDir) {
    try {
      mkdirSync(destDir, {recursive: true});
      results.forEach((r, i) => {
        r.path = join(destDir, r.name);
        writeFileSync(`${r.path}.part`, blobs[i]);
        renameSync(`${r.path}.part`, r.path);
      });
    } catch (e) {return {ok: false, reason: `não consegui gravar em ${destDir}: ${e.message}`};}
  }
  return {ok: true, assets: results};
}
