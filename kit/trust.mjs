// engine-kit/trust.mjs — RAIZ DE CONFIANÇA local (fecha a circularidade do publicKey).
//
// O problema real: a `publicKey` que valida a assinatura vinha do MESMO `manifest.json` que o kit
// baixa. Quem controla o repo troca o `.tgz`, o `.sig` **e** a chave — e o fail-closed aprova
// tudo, porque as três coisas vêm da mesma origem. Integridade sem raiz de confiança externa é
// uma tranca cuja chave está pendurada na porta.
//
// O que isto resolve (e o que NÃO resolve, dito na cara):
//   • RESOLVE — troca de chave DEPOIS da primeira instalação (repo comprometido, release
//     substituída, rollback com chave nova): a chave fica gravada localmente na primeira vez
//     (TOFU) e qualquer divergência posterior é ABORT, não aviso.
//   • RESOLVE — pin explícito: o consumidor pode passar a chave que ele confia (`trustedKeys`),
//     e aí nem a primeira instalação depende do manifest. É o padrão do vox-engine (chave
//     embutida no consumidor) trazido para cá, sem obrigar todo consumidor a adotá-lo.
//   • NÃO RESOLVE — comprometimento ANTERIOR ao primeiro contato: se o repo já estava tomado na
//     primeira instalação, o TOFU grava a chave do atacante. Só transparência pública (Sigstore/
//     TUF) fecha isso, e essa é decisão de produto — está registrada, não esquecida.
import {homedir} from "node:os";
import {join} from "node:path";
import {verifyBlob, ko} from "./signature.mjs";
import {existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, openSync, closeSync, unlinkSync, statSync, appendFileSync, copyFileSync} from "node:fs";

// Lido a CADA chamada, não no import: assim um teste (ou um consumidor com HOME próprio) pode
// isolar a raiz de confiança sem depender da ordem de carregamento dos módulos. Foi a própria
// suíte que expôs isto — o motor-fake do teste de assinatura gera chave nova a cada execução e
// ficava preso na confiança da execução anterior.
const trustDir = () => process.env.ENGINE_KIT_HOME || join(homedir(), ".engine-kit"); export const trustPath = () => join(trustDir(), "trust.json");

/**
 * Lê a raiz de confiança; ausente é `{}`. Existente e ilegível LANÇA: devolver `{}` faria a próxima gravação apagar
 * a chave do primeiro contato, a maior versão vista e o pin dos outros motores.
 */
export function readTrust(){const f = trustPath(); if (!existsSync(f)) return {}; try {const v = JSON.parse(readFileSync(f, "utf8")); if (v && typeof v == "object" && !Array.isArray(v)) return v;} catch {} const bak = `${f}.bak`; throw Error(`${f} ilegível: nada foi gravado; ${existsSync(bak) ? `restaure a cópia: copie ${bak} sobre ${f}; só se ela também falhar, apague-o de propósito` : `não há ${bak} para restaurar; corrija-o ou apague-o de propósito`} (apagar perde chaves e pins)`);
}

/**
 * Lê, altera e grava a entrada de UM motor sob lock de arquivo, com escrita atômica (tmp + rename):
 * processos concorrentes não perdem gravação e uma queda no meio não deixa `trust.json` pela metade. O conteúdo novo também vai para
 * `trust.json.bak` antes do rename: se a cópia falhar nada é trocado e o erro sobe.
 * @param {string} name motor.
 * @param {(entry:object|undefined)=>object} change recebe a entrada atual e devolve a nova.
 * @returns {object} a entrada gravada; lança se não conseguir.
 */
export function updateEntry(name, change){mkdirSync(trustDir(), {recursive: true}); const lock = `${trustPath()}.lock`, nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); for (let i = 0; ; i++){try {closeSync(openSync(lock, "wx")); break;} catch (e){
      // EPERM: Windows, lock em remoção
if ((e.code !== "EEXIST" && e.code !== "EPERM") || i > 250) throw e; dropStaleLock(lock, 10000); nap(20);}} const tmp = `${trustPath()}.${process.pid}.tmp`; try {const store = readTrust(), next = change(store[name]); writeFileSync(tmp, JSON.stringify({...store, [name]: next}, null, 2)); copyFileSync(tmp, `${trustPath()}.bak`); for (let t = 1; ; nap(50 * t++)) try {renameSync(tmp, trustPath()); break;} catch (e){if (t >= 8 || !/^(EBUSY|EPERM|EACCES)$/.test(e.code)) throw e;} return next;} finally {[lock, tmp].forEach(dropFile);}
}

/** Remove o arquivo `p`; ausente não é erro. */
export const dropFile = (p) => {try {unlinkSync(p);} catch {}};

/** Apaga `lock` se passou de `ms` sem ser liberado (o dono morreu); outro processo pode tê-lo liberado antes, e isso não é erro. */
export const dropStaleLock = (lock, ms) => {try {if (Date.now() - statSync(lock).mtimeMs > ms) unlinkSync(lock);} catch {}};

/** Mensagem que a chave anterior assina para legitimar a nova. */
export const rotationBlob = (name, key) => Buffer.from(`engine-kit:rotate:${name}:${String(key).toLowerCase()}`);

/** A chave nova é legítima só se `anchor` (a que a máquina já confia) a assinou em `rotation: {from, signature}`. */
const rotationSigned = (name, publicKey, rotation, anchor) => !!(anchor && String(rotation?.from).toLowerCase() === anchor && verifyBlob(rotationBlob(name, publicKey), Buffer.from(String(rotation?.signature), "hex"), anchor).ok);

/** `k` em minúsculas (a chave hex vale sem distinguir caixa); o doctor compara chaves por aqui, como o `checkTrust`. */
export const lc = (k) => k?.toLowerCase?.();

/**
 * Confronta a chave que veio do registry com a raiz de confiança local. Chave diferente só passa com `rotation`
 * assinada pela chave que a máquina já confia (fixada ou gravada); sem isso é ABORT.
 * @returns {{ok:true, tofu:boolean, rotated?:boolean} | {ok:false, reason:string}} lança só com trust.json ilegível (`readTrust`).
 */
export function checkTrust(engineName, publicKey, {trustedKeys, rotation, plano, por = "consumidor"} = {}){publicKey = lc(publicKey); const pin = trustedKeys?.[engineName], pinned = lc(pin); if (pin !== undefined && !/^[0-9a-f]{64}$/.test(pinned)) return ko(`${engineName}: pin inválido em trustedKeys (esperado chave hex de 64 caracteres) → ABORT`); if (pinned && pinned !== publicKey && !rotationSigned(engineName, publicKey, rotation, pinned)) return ko(`${engineName}: chave do registry ≠ chave FIXADA pelo ${por} → ABORT (registry pode estar comprometido)`); const store = readTrust(), known = lc(store[engineName]?.publicKey), mudou = () => ko(`${engineName}: a chave pública MUDOU desde a primeira instalação sem rotação assinada pela chave anterior → ABORT. Rotação legítima exige que o registry publique a assinatura da chave antiga; se você não rotacionou, ele pode estar comprometido (entrada em ${trustPath()}).`);
  // Não poder gravar a raiz não impede a instalação, mas vira `saved:false`: a próxima execução repete o TOFU.
const grava = (change, ok) => {if (plano) return ok; try {return lc(updateEntry(engineName, change).publicKey) === publicKey ? ok : mudou();} catch {return {...ok, saved: false};}}; if (known && known !== publicKey){if (!rotationSigned(engineName, publicKey, rotation, known)) return mudou(); return grava((e) => (lc(e?.publicKey) === known ? {...e, publicKey, rotatedFrom: known, rotatedAt: new Date().toISOString()} : e), {ok: true, tofu: false, rotated: true});} if (known) return {ok: true, tofu: false}; return grava((e) => (e?.publicKey ? e : {...e, publicKey, firstSeen: new Date().toISOString(), source: pinned ? "pinned" : "tofu"}), {ok: true, tofu: true});
}

/** `history.jsonl`, ao lado do `trust.json`: uma linha JSON por troca de versão. */
export const historyPath = () => join(trustDir(), "history.jsonl");

/**
 * Anexa a troca `from` → `to` do motor ao histórico local. Falha de escrita não derruba a instalação: vira aviso em stderr.
 * @param {string} engine motor.
 * @param {string|null} from versão que estava instalada (null na primeira instalação).
 * @param {string} to versão agora instalada.
 * @param {string} via ensure, auto-update, version, rollback ou falha. Na volta, a maior vista passa a ser a versão que voltou, a que está instalada. `falha` é a volta que não aconteceu: `to` é a versão que não subiu e segue instalada.
 */
export function recordSwap(engine, from, to, via){if (from === to) return; try {appendFileSync(historyPath(), `${JSON.stringify({ts: new Date().toISOString(), engine, from, to, via})}\n`);} catch (e){console.warn(`[engine-kit] ${engine}: histórico não gravado em ${historyPath()} (${e.message})`);} if (via === "rollback") to && noteVersion(engine, to, true), noteAttestation(engine, 0, 1);}

/** Versões do motor que não subiram aqui: o `from` de cada volta (via rollback) e o `to` de cada volta que falhou (via falha), salvo se a versão subiu de novo depois. Linha ilegível não conta. */
export const failedVersions = (name) => {const s = new Set(); try {for (const l of readFileSync(historyPath(), "utf8").split("\n")) try {const e = JSON.parse(l); if (e.engine === name){s.delete(e.to); const f = {rollback: e.from, falha: e.to}[e.via]; f && s.add(f);}} catch {}} catch {} return [...s];};

/** O manifest embarcado no pacote. Lança se for ilegível. */
export const embeddedManifest = () => JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));

/** O motor no manifest embarcado, ou undefined: dele vêm a chave do primeiro contato e a política de atestado (`install.attestation`), que a do registry nunca substitui. Lança se esse manifest for ilegível. */
export const embeddedEngine = (name) => embeddedManifest().engines.find((e) => e.name === name);

/** Chave do primeiro contato: a do manifest embarcado no pacote, só no registry público. Lança se esse manifest for ilegível. */
export function firstContactKeys(name, registryUrl){const key = !registryUrl && embeddedEngine(name)?.install?.publicKey; if (key) return {[name]: key};}

/** Compara versões: negativo, zero ou positivo. Pré-release vem antes da versão final; build metadata não conta. */
export const cmpVer = (a, b) => {const n = (x, y) => String(x).localeCompare(String(y), "en", {numeric: true}), [[c, p], [d, q]] = [a, b].map((v) => String(v).split("+")[0].split(/-(.*)/)); return n(c, d) || !p - !q || n(p, q);};

/** Motivo do ABORT se `version` é menor que a maior já instalada do motor (anti-rollback); falsy se pode seguir. Com trust.json ilegível devolve a razão do erro (não lança). */
export function rollbackReason(name, version){try {const max = readTrust()[name]?.maxVersion; return max && cmpVer(version, max) < 0 && `${name}: v${version} < v${max} já instalada → ABORT (rollback; downgrade só com --version)`;} catch (e){return `${name}: ${e.message}`;}}

/** Versão em que o dono fixou o motor nesta máquina (`engine-kit pin`), ou undefined. */
export const pinOf = (name) => readTrust()[name]?.pin;

/**
 * Fixa (`version`) ou solta (null) um motor em trust.json; os outros motores não mudam.
 * @returns {{ok:true, was:string|null} | {ok:false, reason:string}} `was` = pin anterior; nunca lança.
 */
export function setPin(name, version){try {if (!version && !pinOf(name)) return {ok: true, was: null}; let was = null; updateEntry(name, (e) => {const entry = {...e}; was = entry.pin ?? null; if (version) entry.pin = version; else delete entry.pin; return entry;}); return {ok: true, was};} catch (e){return ko(e.message);}}

/** Grava a identidade do atestado Sigstore que conferiu na instalação do motor (`{repositorio, workflow, ref, integradoEm}`), guardando a da instalação anterior; sem atestado, apaga a vigente. Com `volta`, a gravada passa a ser a da versão que voltou. Nunca lança: a falha vale na próxima instalação. */
export function noteAttestation(name, atestado, volta){try {updateEntry(name, (e) => ({...e, attestation: volta ? e?.prevAttestation : atestado, prevAttestation: volta ? undefined : e?.attestation}));} catch {}}

/** Grava `version` como a maior vista do motor, se superar a registrada; com `volta`, grava mesmo que seja menor (a versão que não subiu deixa de valer). Nunca lança: trust.json ilegível ou sem escrita vale na próxima instalação. */
export function noteVersion(name, version, volta){try {const max = readTrust()[name]?.maxVersion; if (volta || !max || cmpVer(version, max) > 0) updateEntry(name, (e) => (!volta && e?.maxVersion && cmpVer(version, e.maxVersion) <= 0 ? e : {...e, maxVersion: version}));} catch {}}
