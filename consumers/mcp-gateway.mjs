// consumers/mcp-gateway.mjs — adaptador pronto do motor `mcp-gateway`.
//
// Qualquer extensão que queira falar com o agregador MCP importa isto e chama `ensureGateway()`.
// O adaptador sabe o que é específico DESTE motor (handshake do /health, onde mora o bearer
// token, como pedir shutdown antes de uma atualização) — o engine-kit cuida do resto
// (resolver no registry, baixar com SHA256, instalar, subir, esperar o anúncio).
//
//   import { ensureGateway } from "engine-registry/consumers/mcp-gateway.mjs";
//
//   const gw = await ensureGateway({ log });
//   if (!gw.available) { log(`gateway indisponível: ${gw.reason}`); return; }   // degrade SINALIZADO
//   // gw.url   -> http://127.0.0.1:<porta>/mcp
//   // gw.token -> bearer para o header Authorization (cofre DPAPI no HOME padrão; ver readToken)
//
// Contrato: nunca lança.
import { readFileSync, existsSync } from "node:fs";
import { execFileSync, execFile } from "node:child_process";
import { join, dirname, resolve as resolvePath, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { ensureEngine } from "../kit/index.mjs";
import { waitExit } from "../kit/lifecycle.mjs";

const DEFAULT_HOME = join(homedir(), ".mcp-gateway");
const DEFAULT_PORT = 7337;
const ENGINE_NAME = "mcp-gateway";
// manifest.json do próprio engine-registry — mesmo arquivo que declara `install.agentInstructions`
// e `install.extractTo` para este motor (fonte única de verdade; ver schema.json).
const MANIFEST_PATH = join(dirname(dirname(fileURLToPath(import.meta.url))), "manifest.json");

/** HOME do motor, resolvido a cada chamada (respeita override de teste/dev via env). */
function resolveHome() {
  return process.env.MCP_GATEWAY_DATA_DIR || DEFAULT_HOME;
}

/**
 * Descritor do motor `mcp-gateway` lido do manifest.json do registry. Nunca lança: manifest
 * ilegível ou motor ausente do registro → null (quem chama sinaliza, não inventa um default).
 */
function loadEngineDescriptor() {
  try {
    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
    return (manifest.engines ?? []).find((e) => e?.name === ENGINE_NAME) ?? null;
  } catch {
    return null;
  }
}

/** Lê a porta configurada pelo usuário (config.json), caindo no default do motor. */
function configuredPort() {
  try {
    return JSON.parse(readFileSync(join(resolveHome(), "config.json"), "utf8")).port ?? DEFAULT_PORT;
  } catch {
    return DEFAULT_PORT;
  }
}

/**
 * Lê o bearer token pela MESMA regra do daemon (mcp-gateway src/daemon/auth.ts): no HOME de
 * produção (~/.mcp-gateway) no Windows o token mora no cofre DPAPI (segredo MCP_GATEWAY_TOKEN em
 * %LOCALAPPDATA%\Vault, entropia `vault.ps1/v1`) — ordem cofre → env MCP_GATEWAY_TOKEN → arquivo
 * `auth-token` legado. Em qualquer outro HOME (teste/dev, não-Windows) só vale o arquivo
 * `auth-token`. Nunca lança nem loga o valor: ausência → null; falha ao abrir um cofre que
 * existe → null com o motivo em `log` (não finge que o token não existe).
 * @param {{home?:string, defaultHome?:string, env?:object, platform?:string, log?:(m:string)=>void}} [o]
 */
export function readToken({ home = resolveHome(), defaultHome = DEFAULT_HOME, env = process.env, platform = process.platform, log = () => {} } = {}) {
  const p = tokenPlan({ home, defaultHome, env, platform });
  if (p.blob) {
    try {
      const [cmd, args, opts] = p.cmd;
      const out = execFileSync(cmd, args, { ...opts, windowsHide: true, encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "pipe"] }).trim();
      if (out) { return out; }
    } catch (e) {
      log(`mcp-gateway: cofre do token ilegível: ${String(e.message).split("\n")[0]}`);
      return null;
    }
  }
  return p.fallback();
}

/** Onde o token mora (cofre DPAPI só no HOME de produção do Windows) e o comando que o abre, sem executar nada. */
function tokenPlan({ home, defaultHome, env, platform }) {
  const legacy = () => {
    try { return readFileSync(join(home, "auth-token"), "utf8").trim() || null; } catch { return null; }
  };
  const isProd = platform === "win32" && resolvePath(home).toLowerCase() === resolvePath(defaultHome).toLowerCase();
  const vaultDir = env.VAULT_DIR?.trim() || join(env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Vault");
  const blob = join(vaultDir, "MCP_GATEWAY_TOKEN.dpapi");
  if (!isProd) { return { fallback: legacy }; }
  const script = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; " +
    "$b=[IO.File]::ReadAllBytes($env:MCPGW_BLOB); [Console]::Out.Write([Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b,[Text.Encoding]::UTF8.GetBytes('vault.ps1/v1'),'CurrentUser')))";
  return {
    blob: existsSync(blob),
    cmd: ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { env: { ...env, MCPGW_BLOB: blob } }],
    fallback: () => env.MCP_GATEWAY_TOKEN?.trim() || legacy(),
  };
}

/**
 * Mesma regra de {@link readToken}, sem bloquear o event loop: o PowerShell do cofre roda assíncrono e, passado
 * `timeoutMs`, o token vira null com o motivo em `log` (a ativação do host não espera um cofre que não responde).
 * @param {{home?:string, defaultHome?:string, env?:object, platform?:string, log?:(m:string)=>void, timeoutMs?:number,
 *   run?:(cmd:string, args:string[], opts:object)=>Promise<string>}} [o] `run` é injetável (testes).
 */
export async function readTokenAsync({ home = resolveHome(), defaultHome = DEFAULT_HOME, env = process.env, platform = process.platform, log = () => {}, timeoutMs = 5000, run = runPowershell } = {}) {
  const p = tokenPlan({ home, defaultHome, env, platform });
  if (p.blob) {
    const [cmd, args, opts] = p.cmd;
    let timer;
    try {
      const out = (await Promise.race([
        run(cmd, args, { ...opts, timeout: timeoutMs }),
        new Promise((_, no) => { timer = setTimeout(() => no(Error(`sem resposta em ${timeoutMs}ms`)), timeoutMs); }),
      ])).trim();
      if (out) { return out; }
    } catch (e) {
      log(`mcp-gateway: cofre do token ilegível: ${String(e.message).split("\n")[0]}`);
      return null;
    } finally { clearTimeout(timer); }
  }
  return p.fallback();
}

const runPowershell = (cmd, args, opts) => new Promise((ok, no) => {
  execFile(cmd, args, { windowsHide: true, encoding: "utf8", ...opts }, (e, out) => (e ? no(e) : ok(out)));
});

/**
 * Handshake do gateway: confirma que quem atende na porta é MESMO este motor e já está
 * servindo. `degraded` é ACEITO — significa que o gateway está de pé e atendendo, com um
 * ou mais backends em reconexão; `starting` não serve (ainda conectando pela primeira vez).
 * Com `qualquerEstado` só a identidade é conferida: antes da troca, um gateway que não serve também é drenado.
 */
async function healthCheck(_runtime, port = configuredPort(), qualquerEstado) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) { return null; }
    const h = await res.json();
    return h?.name === "mcp-gateway" && (qualquerEstado || ["ok", "degraded"].includes(h.status)) ? { ...h, port } : null;
  } catch {
    return null;
  }
}

/**
 * Derruba o daemon antes de sobrescrever os arquivos (Windows trava arquivo em uso). Primeiro pede
 * `POST /admin/drain` com `{reason, waitMs}`: o daemon espera as chamadas em curso (até `waitMs`),
 * responde e sai com 0. Só se o gateway não drenar (sem a rota, token recusado, sem resposta em
 * `drainMs` + 15 s ou ainda vivo `drainMs` depois de responder) cai no SIGTERM, que no Windows mata
 * na hora.
 */
export async function onBeforeReplace({ home = resolveHome(), drainMs = 60000, reason = "engine-kit: atualização do mcp-gateway", log = () => {} } = {}) {
  let rt;
  try { rt = JSON.parse(readFileSync(join(home, "runtime.json"), "utf8")); } catch { return; }
  if (!rt?.pid) { return; }
  const outro = async (qualquerEstado) => !(await healthCheck(null, rt.port ?? 0, qualquerEstado)) && (log("mcp-gateway: a porta do runtime.json não responde como o gateway: o pid não será sinalizado"), true);
  const token = await readTokenAsync({ home, log });
  if (await outro(true)) { return; }
  try {
    const res = await fetch(`http://127.0.0.1:${rt.port}/admin/drain`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ reason, waitMs: drainMs }),
      signal: AbortSignal.timeout(drainMs + 15000),
    });
    if (res.ok && await waitExit(rt.pid, drainMs)) { return; }
    log(`mcp-gateway: drain HTTP ${res.status}, ainda vivo; sinalizando`);
  } catch (e) { log(`mcp-gateway: drain falhou (${e.message}); sinalizando`); }
  if (await outro()) { return; }
  try { process.kill(rt.pid, "SIGTERM"); } catch { return; }
  await waitExit(rt.pid, 1500);
}

/**
 * Caminho do pacote de instruções para agente, dentro do HOME do motor. Composto a partir do
 * MESMO `install.agentInstructions` declarado no manifest.json (fonte única de verdade — mudar
 * o manifest muda o consumer, nunca o contrário) e de `install.extractTo` (a pasta onde o
 * `provision` REALMENTE desempacota o artefato — ver kit/provision.mjs: `binDir = join(home,
 * install.extractTo ?? "bin")`). Sem isso o caminho apontaria para <home>/docs/... enquanto o
 * artefato desempacotado mora em <home>/<extractTo>/docs/... — dois lugares diferentes.
 * Função pura: só resolve o caminho, não toca rede (o manifest.json lido é o arquivo estático
 * empacotado junto com este módulo, não uma chamada ao registry remoto).
 * @returns {string|null} null quando o manifest não declara `agentInstructions` para o motor.
 */
export function instructionsPath() {
  const engine = loadEngineDescriptor();
  const rel = engine?.install?.agentInstructions;
  if (!rel) { return null; }
  const extractTo = engine.install.extractTo ?? "bin";
  if (rel.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(rel) || rel.split(/[\\/]+/).includes("..")) {
    return null;
  }
  const home = resolvePath(resolveHome());
  const candidate = resolvePath(home, extractTo, rel);
  if (candidate !== home && !candidate.startsWith(`${home}${sep}`)) {
    return null;
  }
  return candidate;
}

/**
 * Carrega o pacote de instruções do disco (sem rede, sem healthcheck). Host-agnóstico:
 * devolve o conteúdo cru para qualquer cliente MCP decidir o que fazer com ele.
 * @returns {{available:true, path:string, content:string} | {available:false, reason:string}}
 */
export function readInstructions() {
  const path = instructionsPath();
  if (!path) {
    return { available: false, reason: "manifest.json não declara um caminho seguro para as instruções do mcp-gateway" };
  }
  try {
    return { available: true, path, content: readFileSync(path, "utf8") };
  } catch (e) {
    return { available: false, reason: e.message };
  }
}

/**
 * Garante o agregador MCP instalado e vivo. `token: null` com `available:true` vem com `tokenReason`.
 * `staleCache` marca descritor de cache vencido (registry inacessível); `updateAvailable` traz a versão do registry quando `ENGINE_KIT_NO_AUTO_UPDATE` manteve a instalada; `version` é a instalada.
 * `quarantined` e `rolledBack` dizem a versão que não subiu (mantida de lado, ou desfeita nesta chamada); `trust: "tofu"` e `trustHint` avisam registry próprio sem chave fixada.
 * @returns {Promise<{available:true, url:string, token:string|null, tokenReason?:string, port:number, backends:string[], health:object, version?:string, staleCache?:true, quarantined?:{version:string}, rolledBack?:{version:string, reason:string}, trust?:"tofu", trustHint?:string, instructions:ReturnType<typeof readInstructions>}
 *                  | {available:false, reason:string}>}
 */
export async function ensureGateway({ log = () => {}, version, allowNetwork = true, bootTimeoutMs = 45000, registryUrl, fetcher, refresh, trustedKeys } = {}) {
  const r = await ensureEngine("mcp-gateway", {
    healthCheck,
    onBeforeReplace: () => onBeforeReplace({ log }),
    log,
    version,
    allowNetwork,
    bootTimeoutMs,
    registryUrl,
    fetcher,
    refresh,
    trustedKeys,
    env: { MCP_GATEWAY_DATA_DIR: resolveHome() },
  });
  if (!r.available) { return r; }

  const port = r.health.port ?? configuredPort();
  const token = await readTokenAsync({ log });
  return {
    available: true,
    url: `http://127.0.0.1:${port}/mcp`,
    token,
    ...(token ? {} : { tokenReason: "token do gateway não encontrado (cofre, MCP_GATEWAY_TOKEN, auth-token no HOME do motor); o /mcp pode responder 401" }),
    version: r.engine.installedVersion,
    ...(r.engine.staleCache ? { staleCache: true } : {}),
    ...(r.engine.registryReason ? { registryReason: r.engine.registryReason } : {}),
    ...(r.engine.updateAvailable ? { updateAvailable: r.engine.updateAvailable } : {}),
    ...(r.engine.quarantined ? { quarantined: r.engine.quarantined } : {}),
    ...(r.engine.rolledBack ? { rolledBack: r.engine.rolledBack } : {}),
    ...(r.engine.trust ? { trust: r.engine.trust, trustHint: r.engine.trustHint } : {}),
    port,
    backends: r.health.backends ?? [],
    health: r.health,
    instructions: readInstructions(),
  };
}
