#!/usr/bin/env node
// engine-kit/doctor.mjs — concilia os MOTORES INSTALADOS nesta máquina com o registry.
//
//   node kit/doctor.mjs                 # só diagnostica (não toca em nada)
//   node kit/doctor.mjs --fix           # instala o que falta, atualiza o que está velho
//   node kit/doctor.mjs --fix --dry-run # mostra o que o --fix faria (instalar, atualizar, reparar, pular e as sobras que apagaria) sem tocar em nada; com --json, imprime { sobras, motores }
//   node kit/doctor.mjs --local         # usa o manifest.json LOCAL em vez do publicado
//   node kit/doctor.mjs --engine <nome> # um motor só
//   node kit/doctor.mjs --verify        # confere os hashes dos arquivos instalados (ADULTERADO se algum mudou)
//
// A regra é a mesma do kit e não muda aqui: **desatualizado → atualiza; ausente → baixa;
// atualizado → REUSA**; motor fixado (`engine-kit pin`) fica na versão fixada. Reusar é o caminho comum e precisa ser barato — por isso o diagnóstico
// não baixa nada, e o `--fix` delega ao `provision` (SHA256 + assinatura fail-closed, lock e swap
// atômicos); o daemon vivo que o --fix derruba para trocar a instalação é religado (`religar.mjs`), como no `ensure`. O doctor não reimplementa instalação: ele só decide QUEM precisa.
//
// Exit code: 0 = tudo conciliado. 1 = há divergência (e `--fix` não foi passado) ou algo falhou. No `--fix --dry-run`: 0 = o --fix não faria nada, 1 = faria (ou há motor em ERRO).
// `--dry-run` sem `--fix` é recusado; `--json --fix` só vale com `--dry-run`.
// `--exit-por-erro`: o exit 1 do diagnóstico e do `--fix --dry-run` só vale para ERRO, ILEGÍVEL e ADULTERADO; motor AUSENTE, desatualizado e sobras saem com 0. No `--fix` de verdade a falha de uma ação segue com 1.
import { rmSync } from "node:fs"; import { provision, autoUpdateEnabled } from "./provision.mjs";
import { religador, aposReligar } from "./religar.mjs";
import { diagnoseEngines, engineView, detailLines, decisaoDoFix, planoDoFix, DRY_RUN_SEM_FIX, JSON_FIX_SEM_DRY_RUN, SEM_ACAO } from "./diagnose.mjs";
import { firstContactKeys } from "./trust.mjs"; import { keysWithoutBackup, backupReminder } from "./key-backup.mjs";

const args = process.argv.slice(2);
if (args.includes("--report")) { console.error("--report só pelo bin: engine-kit doctor --report"); process.exit(1); }
const useLocal = args.includes("--local"); const doFix = args.includes("--fix");
const dryRun = args.includes("--dry-run");
if (dryRun && !doFix) { console.error(DRY_RUN_SEM_FIX); process.exit(1); }
const soPorErro = args.includes("--exit-por-erro"); const asJson = args.includes("--json");
if (asJson && doFix && !dryRun) { console.error(JSON_FIX_SEM_DRY_RUN); process.exit(1); }
const say = (m) => { if (!asJson) console.log(m); }; const onlyIdx = args.indexOf("--engine"); const only = onlyIdx === -1 ? null : args[onlyIdx + 1];
const regIdx = args.indexOf("--registry-url"); const registryUrl = regIdx === -1 ? undefined : args[regIdx + 1];

say(`== engine-kit doctor ==  (registry: ${useLocal ? "manifest LOCAL" : "publicado"}${doFix ? (dryRun ? ", modo --fix --dry-run: só o plano" : ", modo --fix") : ", só diagnóstico"})\n`);

// Sem process.exit() depois de rede: o fetch (undici) ainda tem sockets fechando e o Node do
// Windows aborta com "Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)" (exit 127).
// Deixar o event loop esvaziar e só marcar process.exitCode.
const diag = await diagnoseEngines({ only, local: useLocal, verify: args.includes("--verify"), registryUrl });
if (!diag.ok) { console.error(`FALHOU: ${diag.reason}`); process.exit(1); }
const { rows } = diag; const quebrado = rows.some((r) => ["ERRO", "ILEGÍVEL", "ADULTERADO"].includes(r.state));

if (asJson && !dryRun) console.log(JSON.stringify(await Promise.all(rows.map(engineView)), null, 2)); const pad = (s, n) => String(s).padEnd(n);

/**
 * Imprime o plano do `--fix --dry-run` (texto, ou o JSON do plano no stdout) sem alterar nada. Motor em ERRO vai ao stderr no `--json`: o stdout fica só com o plano.
 * @param {{sobras:string[], motores:object[], recusas?:string[]}} plano o de `planoDoFix`.
 * @param {object[]} erros linhas em ERRO do diagnóstico.
 * @returns {number} exit code: 1 se o `--fix` agiria (ou falharia) em algum ponto ou há motor em ERRO; 0 caso contrário. Com `--exit-por-erro`, 1 só se há motor em ERRO, ILEGÍVEL ou ADULTERADO.
 */
function mostrarPlano(plano, erros) {
  const age = plano.sobras.length > 0 || plano.recusas || plano.motores.some((m) => m.acao !== "pular" || m.falha);
  if (asJson) {
    console.log(JSON.stringify(plano, null, 2));
    for (const r of erros) { console.error(`ERRO ${r.name}: ${r.detail}`); }
  } else {
    const verbo = { instalar: "instalaria", atualizar: "atualizaria", reparar: "repararia", pular: "pularia" };
    console.log("\n-- plano do --fix (--dry-run: nada é instalado, baixado, apagado, derrubado nem religado) --");
    for (const m of plano.motores) { console.log(`PLANO ${m.name}: ${verbo[m.acao]} (${m.motivo})`); }
    for (const p of plano.sobras) { console.log(`PLANO sobras: apagaria ${p}`); }
    for (const m of plano.recusas ?? []) { console.log(`PLANO sobras: RECUSADA — ${m}`); }
    console.log(age ? "\n== plano: o --fix agiria nos pontos acima; nada foi alterado ==" : "\n== plano: nada a fazer, o --fix não alteraria nada ==");
  }
  return (soPorErro ? quebrado : age || erros.length) ? 1 : 0;
}
const w0 = Math.max(12, ...rows.map((r) => r.name.length));
for (const r of rows) {
  const mark = SEM_ACAO.includes(r.state) ? "  OK  " : r.state === "ERRO" ? " ERRO " : "  !!  ";
  say(`${mark} ${pad(r.name, w0)}  ${pad(r.state, 14)} ${r.detail}`); for (const l of await detailLines(r)) say(`       ${pad("", w0)}  ${l}`);
}

// Só quem publica tem pasta de chaves; no --json o stdout segue sendo o JSON das linhas.
const lembrete = backupReminder(keysWithoutBackup());
if (lembrete) { if (asJson) console.error(lembrete); else console.log(`\n${lembrete}`); }

let sweepFail = 0; const plano = doFix ? planoDoFix(rows) : null; const sobras = doFix && !dryRun ? plano.sobras : [];
if (sobras.length) {
  console.log("\n-- limpando sobras de instalação interrompida e cache de conferência (--fix) --");
  for (const p of sobras) {
    try { rmSync(p, { recursive: true, force: true }); console.log(`  removido ${p}`); }
    catch (e) { sweepFail++; console.log(` FALHA ${p} — ${e.message}`); }
  }
}
if (doFix && !dryRun) for (const m of plano.recusas ?? []) { sweepFail++; console.log(` FALHA sobras — ${m}`); }

const pending = rows.filter((r) => r.needsWork);
if (dryRun) {
  process.exitCode = mostrarPlano(plano, rows.filter((r) => r.state === "ERRO"));
} else if (pending.length === 0) {
  const erros = rows.filter((r) => r.state === "ERRO").length;
  say(erros ? `\n== ${erros} motor(es) em ERRO ==` : `\n== todos os motores conciliados (${rows.length}) ==`);
  process.exitCode = erros || sweepFail ? 1 : 0;
} else if (!doFix) {
  say(`\n${pending.length} motor(es) precisam de ação. Rode com --fix para instalar/atualizar.`); process.exitCode = soPorErro && !quebrado ? 0 : 1;
} else {
console.log("\n-- aplicando (--fix) --"); let failures = rows.filter((r) => r.state === "ERRO").length;
const log = (m) => console.log(`    ${m}`);
for (const r of pending) {
  console.log(`\n${r.name}: ${r.detail}`); const d = decisaoDoFix(r, autoUpdateEnabled());
  if (d.acao === "pular") {
    if (d.falha) failures++;
    console.log(d.falha ? ` FALHA ${r.name} — ${d.motivo}` : `  PULADO ${r.name}${d.por === "quarentena" ? ":" : " —"} ${d.motivo}`);
    continue;
  }
  const alvo = d.versao ? await r.engineEm(d.versao) : { ok: true, engine: r.engine };
  if (!alvo.ok) { failures++; console.log(` FALHA ${r.name} — ${alvo.reason}`); continue; }
  const rel = religador(alvo.engine, { log });
  const p = await provision(alvo.engine, {
    exact: Boolean(r.pin || d.versao),
    repair: d.acao === "reparar",
    trustedKeys: firstContactKeys(r.name),
    log,
    onBeforeReplace: rel.antes,
  });
  const restarted = await rel.religar(p.ok ? p.version : r.installed);
  if (p.ok && restarted?.ok !== false) {
    console.log(`  OK   ${r.name} v${p.version}${p.signed === false ? " (SEM assinatura — motor ainda não migrado)" : ""}`);
  } else {
    failures++; console.log(` FALHA ${r.name} — ${p.ok ? `v${p.version} instalada` : p.reason}${aposReligar(restarted, p.ok)}`);
  }
}

console.log(`\n== ${failures === 0 ? "conciliado" : `${failures} falha(s)`} ==`); process.exitCode = failures === 0 && !sweepFail ? 0 : 1;
}
