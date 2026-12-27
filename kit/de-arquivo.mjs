// engine-kit/de-arquivo.mjs — o plano do `ensure --de-arquivo --dry-run` e do `import --de-pasta --dry-run`: o artefato local é conferido quando o ensure o leria, a instalação e o trust.json ficam como estavam.
import {copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync} from "node:fs";
import {join} from "node:path"; import {ensureCommand, recusaAtestado, recusaOrigem} from "./ensure.mjs";
import {fetchCommand} from "./fetch.mjs"; import {dropFile, dropStaleLock, trustPath} from "./trust.mjs";
import {alive, verifyRoot} from "./diagnose.mjs"; import {LOCK_STALE_MS} from "./provision.mjs"; import {ownVersion} from "./update.mjs";

/**
 * Reserva a pasta de conferência do motor, sempre a mesma por versão do kit (`engine-kit/cache/<versão>/conferir-<motor>`), sob um lock ao lado dela.
 * Apaga as pastas de versões anteriores do kit e a sobra de um processo morto no meio. Espera quem a está usando; o lock de um dono morto é reclamado na hora.
 * @param {string} name motor do manifest.
 * @returns {Promise<{pasta:string, soltar:Function}>} `soltar` apaga a pasta e libera o lock; lança se o lock não puder ser criado.
 */
async function reservarPasta(name) {
  const cache = join(verifyRoot(), "..", "cache"), versao = ownVersion(), pasta = join(cache, versao, `conferir-${name}`), lock = `${pasta}.lock`, fim = Date.now() + 2 * LOCK_STALE_MS;
  mkdirSync(join(cache, versao), {recursive: true});
  for (const n of readdirSync(cache)) {if (n.localeCompare(versao, "en", {numeric: true}) < 0) {rmSync(join(cache, n), {recursive: true, force: true});}}
  for (;;) {
    try {writeFileSync(lock, String(process.pid), {flag: "wx"}); break;}
    catch (e) {if (!["EEXIST", "EPERM"].includes(e.code) || Date.now() > fim) {throw e;}}
    let dono = 0; try {dono = Number(readFileSync(lock, "utf8"));} catch {}
    if (dono && !alive(dono)) {dropFile(lock); continue;}
    dropStaleLock(lock, LOCK_STALE_MS); await new Promise((r) => setTimeout(r, 200));
  }
  const vivo = setInterval(() => {const s = Date.now() / 1000; try {utimesSync(lock, s, s);} catch {}}, LOCK_STALE_MS / 3).unref();
  const soltar = () => {clearInterval(vivo); try {rmSync(pasta, {recursive: true, force: true});} finally {dropFile(lock);}};
  try {rmSync(pasta, {recursive: true, force: true}); mkdirSync(pasta);} catch (e) {soltar(); throw e;}
  return {pasta, soltar};
}

/**
 * Plano do `ensure` de um motor cujo artefato sai do disco. Depois do plano do `ensureCommand({dryRun})` (mesmas recusas), o `fetchCommand` confere sha256, assinatura Ed25519 e
 * versão do artefato na pasta de conferência do motor, com uma cópia do `trust.json` e um cache de extração próprios; tudo é apagado no fim, e a instalação, o histórico e o `trust.json` reais não mudam.
 * Caminho inexistente é recusado antes de qualquer plano, inclusive em `reusar`. Plano que não lê o arquivo (`reusar`, `manter`: a execução real também não o lê) volta com `conferido:false`, sem conferir nada.
 * Motor atestado é recusado como no `ensure --de-arquivo`. Nunca lança.
 * @param {string} name motor.
 * @param {Function} fetcher `fetcherDeArquivo` ou `fetcherDePasta`.
 * @param {object=} opts as do `ensureCommand`, menos `fetcher`.
 * @returns {Promise<{ok:true, dryRun:true, plan:string, conferido:boolean} | {ok:false, reason:string}>}
 */
export async function planoDeArquivo(name, fetcher, opts = {}) {
  const recusa = recusaOrigem(fetcher) ?? recusaAtestado(name, opts); if (recusa) return recusa;
  const plano = await ensureCommand(name, {...opts, fetcher, dryRun: true, autoUpdate: true, quarentena: false}); if (!plano.ok) return plano;
  if (!/^(instalar|atualizar)$/.test(plano.plan)) return {...plano, conferido: false};
  const antes = {ENGINE_KIT_HOME: process.env.ENGINE_KIT_HOME, LOCALAPPDATA: process.env.LOCALAPPDATA};
  let reserva;
  try {
    const trust = trustPath(); reserva = await reservarPasta(name); const {pasta} = reserva; mkdirSync(join(pasta, "kit"));
    if (existsSync(trust)) copyFileSync(trust, join(pasta, "kit", "trust.json"));
    Object.assign(process.env, {ENGINE_KIT_HOME: join(pasta, "kit"), LOCALAPPDATA: join(pasta, "local")});
    const f = await fetchCommand(name, {version: opts.version, registryUrl: opts.registryUrl, bundled: opts.bundled, manifest: opts.manifest, fetcher, destDir: join(pasta, "artefato")});
    return f.ok ? {...plano, conferido: true} : f;
  } catch (e) {return {ok: false, reason: `${name}: não consegui conferir o artefato local: ${e.message}`};}
  finally {
    for (const [k, v] of Object.entries(antes)) {if (v === undefined) {delete process.env[k];} else {process.env[k] = v;}}
    reserva?.soltar();
  }
}
