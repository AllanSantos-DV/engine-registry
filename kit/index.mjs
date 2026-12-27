// engine-kit — a dependência que as extensões importam para consumir um MOTOR.
//
// Um motor (embed-house, vox-engine, mcp-gateway…) é infraestrutura compartilhada: instala UMA vez
// por máquina, em `~/.<motor>`, e serve N consumidores. O consumidor não empacota o motor nem
// duplica a lógica de "achar ou baixar" — declara a dependência e chama `ensureEngine`.
//
//   import { ensureEngine } from "engine-kit";
//   const r = await ensureEngine("embed-house", { healthCheck: async (rt) => { ... } });
//   if (!r.available) { /* degrade sinalizado — NUNCA silencioso */ }
//
// Contrato: nenhuma função lança. Falha vira `{ ok:false | available:false, reason }` para o
// consumidor decidir (fail-loud no caller, não no kit).
export {resolve, DEFAULT_REGISTRY_URL, expandHome, target, fill} from "./resolve.mjs";
export {provision, satisfiesPin, fetchArtifact} from "./provision.mjs";
export {lifecycle, readRuntime, readFreshRuntime, shutdown, stopEngine} from "./lifecycle.mjs";
export {verifyBlob, signBlob, generateKeyPairHex, publicKeyFromHex, privateKeyFromHex, publicKeyHexFromPrivateHex, SUPPORTED_ALGORITHMS, DEFAULT_ALGORITHM, SIGNATURE_BYTES,
} from "./signature.mjs";
export {SIGNING_DIR, keyPathFor} from "./keystore.mjs";

import {resolve, platformReason} from "./resolve.mjs";
import {existsSync} from "node:fs";
import {join} from "node:path";
import {provision, satisfiesPin, installedVersion, autoUpdateEnabled, renameRetry, rmTree, binDirOf, guardadas} from "./provision.mjs";
import {lifecycle, findAlive, shutdown, unavailable} from "./lifecycle.mjs";
import {pinOf, setPin, recordSwap, embeddedManifest, failedVersions} from "./trust.mjs";

/**
 * Solta o pin do motor (`engine-kit pin`): volta a receber atualizações. Nunca lança.
 * @returns {{ok:true, was:string|null} | {ok:false, reason:string}} `was` = pin anterior.
 */
export const unpin = (name) => setPin(name, null);

/**
 * Fixa o motor na versão exata (`engine-kit pin`): a atualização automática o pula. Não instala; `ensureEngine({ version })` traz o artefato.
 * @returns {{ok:true, was:string|null} | {ok:false, reason:string}} `was` = pin anterior.
 */
export const pin = setPin;

/** Registry fora e sem cache: um motor já vivo continua atendendo, descrito pelo manifest embarcado. */
async function vivoSemRegistry(name, healthCheck, reason){try {const {engine} = await resolve(name, {manifest: embeddedManifest()}); if (!engine) return null; const alive = await findAlive(engine, healthCheck); return alive && {available: true, ...alive, engine: {...engine, installedVersion: installedVersion(binDirOf(engine)), registryReason: reason}};} catch {return null;}
}

/**
 * RESOLVE → PROVISION → LIFECYCLE numa chamada: o caminho que 99% dos consumidores querem.
 * @param {string} name nome do motor no registry.
 * @param {object} opts
 * @param {(runtime:object)=>Promise<object|null>} opts.healthCheck validação de saúde/protocolo (obrigatória).
 * @param {string=} opts.version versão-alvo do descritor (default: a do registry); uma instalada da mesma major e
 *        igual ou maior é reusada. Motor fixado pelo dono (`engine-kit pin`) fica na versão exata fixada; o pin só atende
 *        a versão pedida da mesma major e igual ou menor que ele (outra major, ou maior que o pin, é `available:false`).
 * @param {boolean=} opts.allowNetwork permite baixar/atualizar (default true).
 * Com `ENGINE_KIT_NO_AUTO_UPDATE` ligado (no process.env ou em `opts.env`) e sem `version`, um motor já instalado de versão menor
 *        que a do registry segue em uso e `engine.updateAvailable` traz a versão nova.
 * @param {Record<string,string>=} opts.trustedKeys chaves públicas FIXADAS pelo consumidor
 *        (`{ "<motor>": "<hex>" }`). Divergência com o registry = ABORT. Default no registry público: a chave do
 *        manifest embarcado no pacote; motor fora dele não instala sem `trustedKeys`. Com `registryUrl` próprio vale TOFU:
 *        a chave da 1ª instalação é gravada e qualquer troca posterior aborta.
 * @param {string=} opts.registryUrl URL do manifest (default: registry público; testes apontam para um local).
 * @param {(url:string,timeoutMs:number)=>Promise<Buffer>=} opts.fetcher download injetável (testes).
 * @param {(()=>Promise<void>)|false=} opts.onBeforeReplace shutdown do motor antes de sobrescrever (Windows). Sem ele, o kit usa o
 *        `shutdownPath` do descritor (motor sem `shutdownPath` não é tocado); `false` desliga.
 * @param {boolean=} opts.allowDowngrade com `version`, instala EXATAMENTE essa versão mesmo que haja uma maior da mesma major (rollback);
 *        o pin do dono continua mandando.
 * Atualização que não sobe: o kit guarda a pasta anterior do swap até o motor novo responder; se ele não responde, a anterior volta, sobe de novo e
 *        `engine.rolledBack = { version, reason }` diz o que falhou. Se a volta também falha (a pasta anterior sumiu, o rename falha ou o daemon novo não confirma a saída no `shutdown`),
 *        nada é trocado e `available:false` traz a razão e o caminho da pasta anterior, renomeada para `<bin>.old-<pid>.guardada` (o `doctor --fix` só varre `.old-<pid>`: é a única cópia boa; o `doctor` a lista); `engine-kit rollback <motor>` volta à versão anterior. A versão que não subiu entra na quarentena (`via: "falha"` no histórico). A pasta guardada é apagada quando o motor responde de novo, numa versão que não está em quarentena.
 * @returns {Promise<{available:true, runtime:object, health:object, engine:object} | {available:false, reason:string}>}
 */
export async function ensureEngine(name, opts = {}){const {healthCheck, version, allowNetwork = true, registryUrl, log = () => {}, bootTimeoutMs, onBeforeReplace, env, trustedKeys, refresh, fetcher, allowDowngrade} = opts; let pin; try {pin = pinOf(name);} catch (e){return unavailable(e.message);} if (pin && version && !satisfiesPin(pin, version)) return unavailable(`${name} fixado em v${pin}; o consumidor pede v${version} → engine-kit unpin ${name}`); const r = await resolve(name, {version: pin ?? version, allowNetwork, registryUrl, refresh}); if (!r.ok) return await vivoSemRegistry(name, healthCheck, r.reason) ?? unavailable(r.reason); const fora = platformReason(r.engine); if (fora) return unavailable(fora); const entryPath = join(r.engine.homeDir, r.engine.install.entry), bin = binDirOf(r.engine), previous = existsSync(entryPath) ? installedVersion(bin) : null, ruins = failedVersions(name), livre = !version && !pin && previous, ruim = livre && ruins.includes(r.engine.version), keep = (!autoUpdateEnabled({...process.env, ...env}) || r.engine.runtime?.updatePath || ruim) && livre && !satisfiesPin(previous, r.engine.version); const parar = async () => {const s = await shutdown(r.engine, {log}); if (!s.ok) throw Error(s.reason);}; let installed = previous, extra = {}, previousDir; if (keep){const v = r.engine.version; extra = {updateAvailable: v}; if (ruim){extra.quarantined = {version: v}; log(`[engine-kit] ${name}: v${v} em quarentena (não subiu aqui); sai com versão nova ou --version ${v}`);}} else {const antes = onBeforeReplace === undefined ? () => parar().catch((e) => log(`aviso: ${e.message} — o swap pode falhar com o motor vivo`)) : onBeforeReplace || undefined; const p = await provision(r.engine, {log, allowNetwork, onBeforeReplace: antes, trustedKeys, keepPrevious: true, exact: !!pin || (allowDowngrade && !!version), ...(fetcher && {fetcher})}); if (!p.ok) return unavailable(p.reason); installed = p.version; previousDir = p.previousDir;} const live = () => lifecycle(r.engine, entryPath, {healthCheck, log, bootTimeoutMs, env}); let l = await live(); if (!l.available && previousDir){const failed = {version: installed, reason: l.reason}; try {if (!existsSync(previousDir)) throw Error("não há versão anterior para voltar"); await parar(); rmTree(bin); await renameRetry(previousDir, bin);} catch (e){try {const g = `${previousDir}.guardada`; await renameRetry(previousDir, g); previousDir = g;} catch {} recordSwap(name, previous, failed.version, "falha"); return unavailable(`${l.reason}; a volta para v${previous} falhou (${e.code || e.message}); pasta anterior: ${previousDir} → engine-kit rollback ${name}`);} installed = previous; recordSwap(name, failed.version, previous, "rollback"); log(`[engine-kit] ${name}: v${failed.version} não subiu (${failed.reason}) — voltei para v${previous}`); l = await live(); extra.rolledBack = failed;} else if (previousDir){
    // a anterior só serviria à volta, que não houve
try {rmTree(previousDir);} catch {}} if (!l.available) return {...l, ...extra}; if (!ruins.includes(installed)) for (const g of guardadas(bin)) try {rmTree(g);} catch {} return {...l, engine: {...r.engine, installedVersion: installed, ...extra, ...(registryUrl && !trustedKeys?.[name] && {trust: "tofu", trustHint: `registry próprio sem chave fixada: a chave da 1ª instalação é gravada; passe trustedKeys: { "${name}": "<chave>" } para não depender dela`})}};
}
