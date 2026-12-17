// engine-kit/resolve.mjs — RESOLVE: descobre o descritor de um motor no registry.
// Ordem: cache local fresco -> registry remoto -> cache obsoleto (degradação sinalizada).
// NUNCA lança: devolve { ok:false, reason } para o consumidor decidir (fail-loud no caller).
import { mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { join, isAbsolute } from "node:path";
import { homedir } from "node:os";
import { fetchBuf, descritorRecusado, foraDoHome } from "./provision.mjs";
import { sha256 } from "./signature.mjs";

export const DEFAULT_REGISTRY_URL = "https://raw.githubusercontent.com/AllanSantos-DV/engine-registry/main/manifest.json";

const CACHE_DIR = join(homedir(), ".engine-kit"), CACHE = join(CACHE_DIR, "manifest.json");
// 6h
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/** Expande `~` e placeholders de plataforma. */
export function expandHome(p) { return p.startsWith("~") ? join(homedir(), p.slice(1).replace(/^[/\\]/, "")) : p; }

export const target = () => `${process.platform}-${process.arch}`;

/** Motivo da recusa quando o motor não tem build para esta máquina (`platforms` do descritor), ou null. */
export const platformReason = ({ name, platforms: p = [] }, plat = target()) => p.length && !p.includes("any") && !p.includes(plat) ? `${name} não tem build para ${plat} (suporta: ${p.join(", ")})` : null;

/** Substitui {version}, {platform}, {arch}, {asset} num template. */
export const fill = (tpl, vars) => String(tpl).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));

/** Cada registry tem o seu cache: o descritor de um registry próprio nunca serve ao público. */
const cacheFile = (url) => (url === DEFAULT_REGISTRY_URL ? CACHE : join(CACHE_DIR, `manifest-${sha256(url, "hex").slice(0, 12)}.json`));

function readCache(file) { try { return { manifest: JSON.parse(readFileSync(file, "utf8")), stale: Date.now() - statSync(file).mtimeMs > CACHE_TTL_MS }; } catch { return null; } }

/**
 * Devolve o descritor do motor `name`, já com caminhos expandidos e URLs montadas.
 * @param opts.manifest manifest JÁ carregado (pula rede e cache) — usado pelo publish para
 *        conferir a release contra o manifest LOCAL que ele acabou de escrever, e por testes.
 * @returns {Promise<{ok:true, engine:object} | {ok:false, reason:string}>}
 */
export async function resolve(name, { registryUrl = DEFAULT_REGISTRY_URL, allowNetwork = true, timeoutMs = 10000, version, manifest: given, refresh } = {}) {
  let manifest = null; const cacheAt = cacheFile(registryUrl), cached = given ? null : readCache(cacheAt);
  // Sinalizações marcadas ONDE acontecem (não deduzidas depois):
  //  • degraded  → tentou a rede, falhou, e caiu num cache VENCIDO (descritor pode estar velho);
  //  • offline   → não se falou com o registry nesta resolução (rede desabilitada ou falha).
  let degraded = false, offline = false;

  // `refresh` ignora o cache fresco de propósito. Sem isso, quem já resolveu uma vez fica com o
  // descritor congelado pelo TTL inteiro: publiquei três versões seguidas do mcp-gateway e o
  // consumidor continuou instalando a primeira, porque o cache tinha 6 minutos de vida. Cache
  // acelera o caminho quente (reusar o que já está instalado); INSTALAR ou DIAGNOSTICAR quer a
  // verdade do registry, e essas operações são raras — pagar uma requisição não pesa.
  const useCache = cached && !cached.stale && !refresh;

  // Com manifest entregue na mão ou cache fresco não se falou com o registry (offline).
  if (given) { manifest = given; offline = true; }
  else if (useCache) { manifest = cached.manifest; offline = true; }
  else {
    if (allowNetwork) {
      try {
        manifest = JSON.parse(await fetchBuf(registryUrl, timeoutMs));
        // o cache é best-effort
        try { mkdirSync(CACHE_DIR, { recursive: true }); writeFileSync(cacheAt, JSON.stringify(manifest, null, 2)); } catch {}
      } catch (e) { if (!cached) { return { ok: false, reason: `registry inacessível (${e.message}) e sem cache` }; } }
    } else if (!cached) { return { ok: false, reason: "sem cache do registry e rede desabilitada" }; }
    // AQUI é a degradação real: sem rede (ou rede falhou) e o cache está vencido
    if (!manifest) { manifest = cached.manifest; offline = true; degraded = cached.stale; }
  }

  const found = (manifest.engines ?? []).find((e) => e.name === name); if (!found) { return { ok: false, reason: `motor "${name}" não existe no registry` }; }

  const v = version ?? found.version, vars = { version: v, platform: process.platform, arch: process.arch }; const install = { ...found.install, ...found.install?.byPlatform?.[target()] }, asset = fill(install.asset, vars);
  const base = `https://github.com/${install.repo}/releases/download/${fill(install.tag, vars)}`;
  // Sidecar de assinatura: template opcional, default `<asset>.sig`. A URL é sempre montada —
  // quem decide se ela é OBRIGATÓRIA é o provision, olhando publicKey/signatureRequired.
  const sigName = fill(install.signature ?? "{asset}.sig", { ...vars, asset });

  const home = found.home, homeDir = expandHome(String(home)); if (!isAbsolute(homeDir) || foraDoHome(homedir(), join(homeDir, ".."))) { return { ok: false, reason: `${name}: home "${home}" não fica dentro de ${homedir()}` }; }

  const engine = {
    ...found, install, version: v, homeDir, assetName: asset, assetUrl: `${base}/${asset}`, checksumUrl: `${base}/${fill(install.checksum, { ...vars, asset })}`, signatureName: sigName, signatureUrl: `${base}/${sigName}`,
    /** true = o descritor veio do registry público (nem manifest entregue, nem `registryUrl` próprio). */
    publicRegistry: !given && registryUrl === DEFAULT_REGISTRY_URL,
    /** true = o descritor veio de um cache VENCIDO porque o registry não respondeu. */
    staleCache: degraded,
    /** true = esta resolução não falou com o registry (cache fresco, sem rede, ou falha). */
    offline,
  }; return descritorRecusado(engine, 0, 1) ?? { ok: true, engine };
}
