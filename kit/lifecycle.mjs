// engine-kit/lifecycle.mjs — LIFECYCLE: garante o motor VIVO e devolve como falar com ele.
// Generalização do ensureDaemon.mjs do embed-house. Regra do kit: ele NUNCA adivinha a saúde do
// motor — `healthCheck` é sempre um callback de quem conhece o protocolo (handshake de versão,
// modelo, dimensão…). O kit cuida do que é genérico: ler o runtime.json fresco, subir o processo
// destacado e esperar o auto-anúncio. NUNCA lança.
//
// Dois tipos de motor (`kind`):
//   • daemon — processo longo que anuncia `runtime.json` e responde health. É o fluxo abaixo.
//   • cli    — executável invocado POR EVENTO (ex.: o dispatcher de hooks): não há processo para
//              manter vivo, nem runtime, nem health. Provisionar já é entregar. Forçar um daemon
//              aqui seria inventar um ciclo de vida que o motor não tem. Exceção: o vxk é cli mas
//              delega a um daemon próprio; o kit não o sobe, só o derruba (`shutdown`, via
//              `runtime.shutdownPath`) antes de trocar a instalação.
import {spawn} from "node:child_process";
import {closeSync, mkdirSync, openSync, readFileSync, readSync, statSync, truncateSync} from "node:fs";
import {join} from "node:path";
import {resolve} from "./resolve.mjs";
import {sleep, refuse, say, descritorRecusado} from "./provision.mjs";


/** Resposta `available:false` do ciclo de vida, com o motivo. */
export const unavailable = (reason) => ({available: false, reason});

const runtimeFile = (engine) => join(engine.homeDir, engine.runtime?.runtimeFile ?? "runtime.json");

/** Lê o runtime.json do motor, sem julgar idade. `null` se ausente/ilegível. */
export function readRuntime(engine){try {return JSON.parse(readFileSync(runtimeFile(engine), "utf8"));} catch {return null;}}

/** Lê o runtime.json do motor SE estiver fresco (heartbeat vivo). null se ausente/obsoleto. */
export function readFreshRuntime(engine, {staleMs} = {}){
  // Sem heartbeat declarado o teto é de 2 minutos (120000 ms): NUNCA Infinity, ou um runtime.json de dias atrás passaria como "vivo" e o lifecycle devolveria um motor morto.
const hb = engine.runtime?.heartbeatMs, limit = staleMs ?? (hb ? hb * 3 : 120000); try {return Date.now() - statSync(runtimeFile(engine)).mtimeMs > limit ? null : readRuntime(engine);} catch {return null;}
}

/**
 * Localiza um motor VIVO: lê o runtime (dica de onde procurar) e pergunta ao próprio motor
 * (prova de que está vivo).
 *
 * A ordem importa e custou um bug de produção: antes, o frescor do `runtime.json` **vetava** o
 * handshake — um motor que escreve o arquivo só no boot (o caso do mcp-gateway) era declarado
 * morto depois de 2 minutos de uptime, e o kit tentava subir outro por cima do que estava
 * servindo. Arquivo é DICA (diz a porta); handshake é AUTORIDADE (prova que atende, e que é o
 * motor certo — o healthCheck confere o nome). Runtime velho apontando para porta alheia
 * continua seguro: o handshake não reconhece e o fluxo segue para o spawn.
 */
export async function findAlive(engine, healthCheck){const rt = readRuntime(engine); if (!rt) return null;
  // healthCheck do consumidor que lança = motor não saudável
let health = null; try {health = await healthCheck(rt);} catch {} return health ? {runtime: rt, health} : null;
}

/** Repete `done()` a cada 500 ms até dar verdadeiro (true) ou passar `ms` (false). */
async function until(done, ms){for (const fim = Date.now() + ms; ; await sleep(500)){if (await done()) return true; if (Date.now() >= fim) return false;}}

/** Espera o processo sair (até `ms`). true = saiu. */
export const waitExit = (pid, ms) => until(() => {try {process.kill(pid, 0); return false;} catch {return true;}}, ms);

/** Pede `path` à porta local do motor com as opções `init` do `fetch` e o prazo `ms`. */
const local = (port, path, ms, init) => fetch(`http://127.0.0.1:${port}${path}`, {...init, signal: AbortSignal.timeout(ms)});

/** Sem pid no runtime, a saída do motor se vê pela porta: true = recusou conexão (até `ms`). */
const portClosed = (port, ms) => until(() => local(port, "/", 1000).then(() => false, (e) => e?.cause?.code === "ECONNREFUSED"), ms);

/**
 * Pede ao motor que se encerre, usando SÓ o que o registry declara.
 *
 * Existe porque no Windows um arquivo em uso não pode ser sobrescrito: atualizar um daemon vivo
 * falha com EPERM no meio do swap. O kit continua não adivinhando nada — se o descritor não
 * declara `shutdownPath`, ele não tenta; se declara um token, o token vem do campo declarado do
 * runtime.json, no cabeçalho declarado. Sem declaração, sem token (e não se inventa um: seria um
 * endpoint de desligar aberto no loopback).
 *
 * O token só vai a quem responde como o motor: antes do POST o `healthPath` da porta do anúncio precisa dar 200 ou 503 (o contrato de `probeHealth`); outro HTTP recusa com a razão e nada é enviado.
 * Sem resposta no prazo de 2 s (motor TRAVADO) ou com a conexão recusada o pedido segue, e o POST falha visível se ninguém atende.
 *
 * @returns {Promise<{ok:true, stopped:boolean} | {ok:false, reason:string}>} nunca lança.
 */
const NADA = {ok: true, stopped: false};
export async function shutdown(engine, {log = () => {}, timeoutMs = 90000, waitBusyMs = 120000, semRelaunch = false} = {}){const declared = engine.runtime?.shutdownPath; if (!declared) return NADA; const bad = descritorRecusado(engine, true); if (bad) return bad; const path = semRelaunch ? declared.replace(/([?&])relaunch=1&?/, "$1").replace(/[?&]$/, "") : declared;

  // Runtime SEM gate de frescor: um motor que só escreve o arquivo no boot (caso do mcp-gateway)
  // seria considerado "morto" aqui e o shutdown viraria no-op — e aí o swap de arquivos falharia
  // no Windows com EPERM, exatamente o problema que esta função existe para evitar.
const rt = readRuntime(engine);
  // Sem porta, ou com pid morto, não há o que derrubar: o token não deve ir a uma porta que pode ser de outro processo.
if (!rt?.port || (rt.pid ? await waitExit(rt.pid, 0) : !readFreshRuntime(engine))) return NADA; const {shutdownTokenField: field, shutdownTokenHeader: header} = engine.runtime, headers = field && header && rt[field] ? {[header]: rt[field]} : {};
  // O pid vivo não prova que a porta do anúncio ainda é do motor (daemon morto sem limpar o runtime.json, pid e porta reaproveitados): o token só vai a quem responde o `healthPath` como motor.
  // Sem resposta no prazo da sonda é o motor TRAVADO, que é justamente o que se derruba; porta que recusa a conexão cai no POST, que falha visível.
const health = engine.runtime.healthPath ?? "/health", visto = await local(rt.port, health, 2000).then((r) => r.status, () => 0); if (![0, 200, 503].includes(visto)) return refuse(engine, `a porta ${rt.port} do anúncio respondeu HTTP ${visto} em ${health}: não confirmei que é o motor e não enviei o token`);

try {const res = await local(rt.port, path, timeoutMs, {method: "POST", headers});
    // 202 = aceito, mas o motor está ocupado e só fecha quando o trabalho em curso acabar (vxk com build rodando);
    // 503 = já está fechando. Nos dois o swap só é seguro depois que o processo sair.
const adiado = res.status === 202 || res.status === 503; if (!res.ok && !adiado) return refuse(engine, `shutdown respondeu HTTP ${res.status}`); say(log, engine, `shutdown pedido (pid ${rt.pid ?? "?"}, HTTP ${res.status})`); if (adiado) say(log, engine, `ocupado, aguardando até ${waitBusyMs / 1000}s o trabalho em curso acabar`);
    // O motor responde ANTES de sair. Sem esta espera, o swap ainda encontra o arquivo em uso.
const ate = adiado ? waitBusyMs : 15000; if (!(await (rt.pid ? waitExit(rt.pid, ate) : portClosed(rt.port, ate)))) return refuse(engine, "ainda ocupado após o pedido; rode de novo depois"); return {...NADA, stopped: true};} catch (e){return refuse(engine, `shutdown falhou (${e?.message || e})`);}
}

/**
 * Desliga o motor vivo pelo `shutdownPath` declarado no registry. Recusa motor que não declara um.
 * @param {string} name
 * @param {{registryUrl?:string, manifest?:object, log?:(m:string)=>void}} [opts]
 * @returns {Promise<{ok:true, stopped:boolean, staleCache?:true} | {ok:false, reason:string}>} nunca lança; `staleCache` = registry inacessível, descritor do cache.
 */
export async function stopEngine(name, {registryUrl, manifest, log} = {}){const r = await resolve(name, {registryUrl, refresh: true, ...(manifest && {manifest})}); if (!r.ok) return r; if (!r.engine.runtime?.shutdownPath){const por = r.engine.kind === "cli" ? "é kind=cli, roda por evento e não tem processo para desligar" : "o kit não sabe desligá-lo (quem o sobe é o consumidor ou o próprio motor)"; return {ok: false, reason: `${name} não declara shutdownPath no registry: ${por}`};} const s = await shutdown(r.engine, {log, semRelaunch: true}); return s.ok && r.engine.staleCache ? {...s, staleCache: true} : s;
}

/** Sobe o executável `exe` (com `args`, p.ex. o script que o node executa; `opts` são opções do `spawn`, como `cwd` e `env`), sem janela, com a saída no fim de `arquivoLog`; o log acima de 64 KiB é truncado antes de lançar (o de um daemon vivo também: ele segue anexando no fim); devolve `{pid, from, dead}`: `from` é o tamanho do log antes de lançar (`fimDoLog` lê dali em diante) e `dead` ganha a causa se o processo morrer. */
export const launchDetached = (exe, arquivoLog, args = [], opts) => {mkdirSync(join(arquivoLog, ".."), {recursive: true}); const fd = openSync(arquivoLog, "a"), n = statSync(arquivoLog).size, from = n > 65536 ? (truncateSync(arquivoLog), 0) : n, c = spawn(exe, args, {detached: true, stdio: ["ignore", fd, fd], windowsHide: true, ...opts}), boot = {pid: c.pid, from}; c.once("exit", (code, signal) => {boot.dead = {code, signal};}).once("error", (e) => {boot.dead = {error: e?.cause?.code ?? e?.message ?? String(e)};}); closeSync(fd); c.unref(); return boot;
};

/** Tira do texto o `token` do anúncio do daemon e qualquer sequência de 24+ caracteres `[A-Za-z0-9+/=_-]` (hexadecimal, base64 e token de URL podem ser segredo). */
export const omitir = (texto, token) => (token ? texto.replaceAll(String(token), "[omitido]") : texto).replace(/[A-Za-z0-9+/=_-]{24,}/g, "[omitido]");

/** O fim do log a partir do byte `from` (0: o log todo), até 5 linhas e 400 caracteres numa linha só, sem segredo; lê no máximo os últimos 64 KiB. `""` se o log não existe ou não abre. */
export const fimDoLog = (log, token, from = 0) => {try {const n = statSync(log).size, at = Math.max(from, n - 65536), b = Buffer.alloc(n - at), fd = openSync(log); let o = 0; try {for (let k = 1; k && o < b.length; o += k) k = readSync(fd, b, o, b.length - o, at + o);} finally {closeSync(fd);} return omitir(String(b.subarray(0, o)).trim().split("\n").slice(-5).join(" | "), token).slice(-400);} catch {return "";}};

/** O texto de um filho lançado que saiu (o `dead` do `launchDetached`): "saiu ao subir (código N | sinal S | causa do erro)". */
export const saiuAoSubir = ({code, signal, error}) => `saiu ao subir (${error ?? (signal ? `sinal ${signal}` : `código ${code}`)})`;

/**
 * Garante o motor vivo.
 * @param engine   descritor resolvido (resolve.mjs)
 * @param entryPath caminho do entrypoint instalado (provision.mjs)
 * @param healthCheck (runtimeInfo) => Promise<object|null> — validação de saúde/protocolo DO MOTOR.
 * A saída do motor que sobe vai para `<home>/run/boot.log` (`engine-kit log <motor>` mostra o fim dele); se ele sai ao subir ou não anuncia no prazo, a razão traz esse fim, sem o token; a saída do filho encerra a espera após 3 s, janela para a instância que venceu a corrida anunciar.
 * @returns {Promise<{available:true, runtime:object, health:object} | {available:false, reason:string}>}
 */
export async function lifecycle(engine, entryPath, {healthCheck, log = () => {}, bootTimeoutMs = 60000, nodePath = process.execPath, env} = {}){
  // 0) MOTOR CLI: não existe daemon a subir nem runtime a esperar — o binário provisionado É a
  //    entrega. Sai ANTES da exigência de healthCheck: cobrar handshake de quem não tem protocolo
  //    de rede seria uma barreira artificial.
if (engine.kind === "cli"){say(log, engine, `motor kind=cli (invocado por evento) — sem processo para manter vivo`); return {available: true, kind: "cli", bin: entryPath, runtime: null, health: null};} if (typeof healthCheck !== "function") return unavailable("healthCheck é obrigatório (o kit não adivinha o protocolo do motor)");

  // 1) FAST PATH: já vivo? (runtime diz onde; o handshake do motor prova que sim)
const alive = await findAlive(engine, healthCheck); if (alive){say(log, engine, `fast-path (já vivo)`); return {available: true, ...alive};}

  // 2) SOBE. A corrida por singleton é resolvida DENTRO do motor (port-lock/bind); quem perde sai.
  // Ambiente limpo (fora do fork do host), saída em `bootLog`.
const bad = descritorRecusado(engine); if (bad) return unavailable(bad.reason); const bootLog = join(engine.homeDir, "run", "boot.log"); let boot; try {boot = launchDetached(nodePath, bootLog, [entryPath], {env: {...process.env, NODE_OPTIONS: "", COPILOT_SDK_PATH: "", ...env}}); log(`[engine-kit] motor disparado: ${nodePath} ${entryPath}`);} catch (e){log(`[engine-kit] falha ao subir motor (sinalizado): ${e?.message || e}`); return unavailable(`${engine.name}: spawn falhou`);} let fim = Date.now() + bootTimeoutMs, token, n = 0; for (;; await sleep(1000)){const up = await findAlive(engine, healthCheck); if (up) return {available: true, ...up}; token = readRuntime(engine)?.[engine.runtime?.shutdownTokenField] ?? token; if (Date.now() >= fim || boot.dead && ++n > 3) break;} return unavailable(`${engine.name}: ${boot.dead ? saiuAoSubir(boot.dead) : `não anunciou em ${bootTimeoutMs}ms`}; fim de ${bootLog}: ${fimDoLog(bootLog, token, boot.from) || "(vazio)"}`);
}
