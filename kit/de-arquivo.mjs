// engine-kit/de-arquivo.mjs — o plano do `ensure --de-arquivo --dry-run` e do `import --de-pasta --dry-run`: o artefato local é conferido quando o ensure o leria, a instalação e o trust.json ficam como estavam.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"; import { tmpdir } from "node:os";
import { join } from "node:path"; import { ensureCommand, recusaAtestado, recusaOrigem } from "./ensure.mjs";
import { fetchCommand } from "./fetch.mjs"; import { trustPath } from "./trust.mjs";

/**
 * Plano do `ensure` de um motor cujo artefato sai do disco. Depois do plano do `ensureCommand({dryRun})` (mesmas recusas), o `fetchCommand` confere sha256, assinatura Ed25519 e
 * versão do artefato numa pasta temporária, com uma cópia do `trust.json` e um cache de conferência próprios; tudo é apagado no fim, e a instalação, o histórico e o `trust.json` reais não mudam.
 * Caminho inexistente é recusado antes de qualquer plano, inclusive em `reusar`. Plano que não lê o arquivo (`reusar`, `manter`: a execução real também não o lê) volta com `conferido:false`, sem conferir nada.
 * Motor atestado é recusado como no `ensure --de-arquivo`. Nunca lança.
 * A pasta temporária não vira cache estável por versão: nasce e é apagada dentro da chamada (o `finally` cobre sucesso, recusa e erro), então nada sobrevive à rodada e não há o que reusar nem limpar.
 * @param {string} name motor.
 * @param {Function} fetcher `fetcherDeArquivo` ou `fetcherDePasta`.
 * @param {object=} opts as do `ensureCommand`, menos `fetcher`.
 * @returns {Promise<{ok:true, dryRun:true, plan:string, conferido:boolean} | {ok:false, reason:string}>}
 */
export async function planoDeArquivo(name, fetcher, opts = {}) {
  const recusa = recusaOrigem(fetcher) ?? recusaAtestado(name, opts); if (recusa) return recusa;
  const plano = await ensureCommand(name, { ...opts, fetcher, dryRun: true, autoUpdate: true, quarentena: false }); if (!plano.ok) return plano;
  if (!/^(instalar|atualizar)$/.test(plano.plan)) return { ...plano, conferido: false };
  const antes = { ENGINE_KIT_HOME: process.env.ENGINE_KIT_HOME, LOCALAPPDATA: process.env.LOCALAPPDATA };
  let tmp;
  try {
    const trust = trustPath(); tmp = mkdtempSync(join(tmpdir(), "engine-kit-conferir-")); mkdirSync(join(tmp, "kit"));
    if (existsSync(trust)) copyFileSync(trust, join(tmp, "kit", "trust.json"));
    Object.assign(process.env, { ENGINE_KIT_HOME: join(tmp, "kit"), LOCALAPPDATA: join(tmp, "local") });
    const f = await fetchCommand(name, { version: opts.version, registryUrl: opts.registryUrl, bundled: opts.bundled, manifest: opts.manifest, fetcher, destDir: join(tmp, "artefato") });
    return f.ok ? { ...plano, conferido: true } : f;
  } catch (e) { return { ok: false, reason: `${name}: não consegui conferir o artefato local: ${e.message}` }; }
  finally {
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) { delete process.env[k]; } else { process.env[k] = v; } }
    if (tmp) { rmSync(tmp, { recursive: true, force: true }); }
  }
}
