// test-ensure-dry-run.mjs — `engine-kit ensure <motor> --dry-run` e `ensure --de <manifesto> --dry-run` dizem o que o ensure faria, sem tocar em nada.
//
// O que precisa ser verdade:
//   • o plano (instalar, atualizar, reusar, manter) sai do mesmo cálculo do ensure: rodar o ensure de verdade depois entrega o que o plano disse;
//   • nenhum artefato é baixado, nada é gravado no motor nem no histórico, e o motor instalado continua na versão em que estava;
//   • motor self-managed e entrada sem release são recusados com o motivo, como no ensure;
//   • motor em pending-release com instalada que serve: plano reusar, como o ensure; sem instalada que sirva, a mesma recusa e a mesma razão;
//   • o plano recusa, com a mesma razão do ensure, a versão do registry abaixo da maior já vista no trust.json (anti-rollback), exceto com `--version`;
//   • com o trust.json ilegível o plano recusa com a razão do arquivo, sem lançar;
//   • `--de` traz uma ação por motor (instalaria, atualizaria, reusado, pulado) e não instala nenhum;
//   • sem a flag o ensure instala de verdade, e a flag não combina com `--register` nem `--unregister` e não vale para os verbos sem plano.
// Hermético: registry e downloads de memória (o .tgz é real), HOME e ENGINE_KIT_HOME isolados, nenhum daemon.
//
//   node tests/test-ensure-dry-run.mjs
import "./_tmp.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ee-dry-"));
const KIT_HOME = join(RUN, "kit-home");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: KIT_HOME });
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { ensureCommand, ensureDeCommand } = await import("../kit/ensure.mjs");
const { homeOf, registry, instalado, preinstalar, plugin, linha } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const historico = join(KIT_HOME, "history.jsonl");

console.log("== o plano de um motor ==");
{
  preinstalar("motor-velho", "1.0.0");
  preinstalar("motor-em-dia", "2.0.0");
  const reg = registry({ "motor-novo": "2.0.0", "motor-velho": "2.0.0", "motor-em-dia": "2.0.0" });
  const dry = (nome, extra = {}) => ensureCommand(nome, { ...reg.opts, dryRun: true, ...extra });

  const novo = await dry("motor-novo");
  check("ausente: plano instalar na versão do registry", novo.ok && novo.dryRun === true && novo.plan === "instalar" && novo.version === "2.0.0" && novo.installed === undefined, JSON.stringify(novo));
  const velho = await dry("motor-velho");
  check("instalado e velho: plano atualizar, com a versão instalada", velho.ok && velho.plan === "atualizar" && velho.installed === "1.0.0" && velho.version === "2.0.0", JSON.stringify(velho));
  const emDia = await dry("motor-em-dia");
  check("instalado e em dia: plano reusar", emDia.ok && emDia.plan === "reusar" && emDia.version === "2.0.0", JSON.stringify(emDia));
  const manter = await dry("motor-velho", { autoUpdate: false });
  check("atualização desligada: plano manter, com a versão nova em available", manter.ok && manter.plan === "manter" && manter.version === "1.0.0" && manter.available === "2.0.0", JSON.stringify(manter));
  const exato = await dry("motor-em-dia", { version: "2.0.0" });
  check("versão exata igual à instalada: plano reusar", exato.ok && exato.plan === "reusar", JSON.stringify(exato));

  check("nada foi baixado, nada foi gravado: o velho segue na 1.0.0, o novo não existe e não há histórico", Object.keys(reg.baixados).length === 0 && instalado("motor-velho") === "1.0.0" && !existsSync(homeOf("motor-novo")) && !existsSync(historico), JSON.stringify(reg.baixados));

  const real = await ensureCommand("motor-velho", reg.opts);
  check("o ensure de verdade entrega o que o plano disse (atualizar de 1.0.0 para 2.0.0)", real.ok && real.previous === velho.installed && real.version === velho.version && instalado("motor-velho") === "2.0.0", JSON.stringify(real));
  const realNovo = await ensureCommand("motor-novo", reg.opts);
  check("e o plano instalar vira instalação na versão prevista", realNovo.ok && realNovo.version === novo.version && !realNovo.reused, JSON.stringify(realNovo));
}

console.log("\n== recusas iguais às do ensure ==");
{
  const manifest = { engines: [
    { name: "motor-proprio", version: "1.0.0", kind: "cli", summary: "x", status: "self-managed", home: homeOf("motor-proprio"), install: { repo: "x/y", tag: "v{version}", asset: "a.exe", checksum: "{asset}.sha256", extractTo: "bin", entry: "bin/a.exe", publicKey: "aa".repeat(32) } },
    { name: "motor-sem-release", version: "1.0.0", kind: "cli", summary: "x", status: "pending-release", home: homeOf("motor-sem-release"), install: { repo: "x/y", tag: "v{version}", asset: "a.tgz", checksum: "{asset}.sha256", extractTo: "bin", entry: "bin/a.mjs", publicKey: "aa".repeat(32) } },
  ] };
  const baixou = [];
  const opts = { bundled: manifest, manifest, dryRun: true, fetcher: async (u) => { baixou.push(u); throw new Error("não devia baixar"); } };
  const sp = await ensureCommand("motor-proprio", opts);
  check("self-managed ainda não instalado: recusado com o caminho do fetch", sp.ok === false && /self-managed/.test(sp.reason) && /engine-kit fetch motor-proprio/.test(sp.reason), JSON.stringify(sp));
  const sr = await ensureCommand("motor-sem-release", opts);
  check("entrada sem release: recusada com o motivo", sr.ok === false && /pending-release/.test(sr.reason), JSON.stringify(sr));
  check("as recusas não baixaram nada", baixou.length === 0, baixou.join());
}

console.log("\n== motor em pending-release: o plano reusa a instalada que serve, como o ensure ==");
{
  preinstalar("pr-igual", "1.0.0");
  preinstalar("pr-mais-nova", "1.2.0");
  preinstalar("pr-velha", "1.0.0");
  const reg = registry({ "pr-igual": "1.0.0", "pr-mais-nova": "1.1.0", "pr-velha": "1.1.0", "pr-ausente": "1.0.0" });
  for (const e of reg.manifest.engines) { e.status = "pending-release"; }
  const dry = (nome) => ensureCommand(nome, { ...reg.opts, dryRun: true });

  const planoIgual = await dry("pr-igual");
  const realIgual = await ensureCommand("pr-igual", reg.opts);
  check("instalada na versão do registry: plano reusar e o ensure real reusa a mesma versão", planoIgual.ok && planoIgual.plan === "reusar" && realIgual.ok && realIgual.reused === true && realIgual.version === planoIgual.version, JSON.stringify({ planoIgual, realIgual }));

  const planoNova = await dry("pr-mais-nova");
  const realNova = await ensureCommand("pr-mais-nova", reg.opts);
  check("instalada mais nova do mesmo major: plano reusar e o ensure real reusa a instalada", planoNova.ok && planoNova.plan === "reusar" && planoNova.version === "1.2.0" && realNova.ok && realNova.reused === true && realNova.version === planoNova.version, JSON.stringify({ planoNova, realNova }));

  const planoVelha = await dry("pr-velha");
  const realVelha = await ensureCommand("pr-velha", reg.opts);
  check("instalada que não serve: plano e ensure real recusam com a mesma razão", planoVelha.ok === false && /pending-release/.test(planoVelha.reason) && realVelha.ok === false && planoVelha.reason === realVelha.reason, JSON.stringify({ planoVelha, realVelha }));

  const planoAusente = await dry("pr-ausente");
  const realAusente = await ensureCommand("pr-ausente", reg.opts);
  check("sem instalada: plano e ensure real recusam com a mesma razão", planoAusente.ok === false && /pending-release/.test(planoAusente.reason) && realAusente.ok === false && planoAusente.reason === realAusente.reason, JSON.stringify({ planoAusente, realAusente }));

  check("nada foi baixado e a instalada velha segue na 1.0.0", Object.keys(reg.baixados).length === 0 && instalado("pr-velha") === "1.0.0" && !existsSync(homeOf("pr-ausente")), JSON.stringify(reg.baixados));
}

console.log("\n== anti-rollback: o plano recusa o que o ensure recusaria ==");
{
  const alto = registry({ "ar-ausente": "2.0.0", "ar-velho": "3.0.0" });
  await ensureCommand("ar-ausente", alto.opts);
  await ensureCommand("ar-velho", alto.opts);
  rmSync(homeOf("ar-ausente"), { recursive: true, force: true });
  preinstalar("ar-velho", "1.0.0");
  const baixo = registry({ "ar-ausente": "1.0.0", "ar-velho": "2.0.0" });
  const dry = (nome, extra = {}) => ensureCommand(nome, { ...baixo.opts, dryRun: true, ...extra });

  const planoAusente = await dry("ar-ausente");
  const realAusente = await ensureCommand("ar-ausente", baixo.opts);
  check("ausente e o registry abaixo da maior versão vista: plano e ensure real recusam com a mesma razão", planoAusente.ok === false && /ABORT \(rollback/.test(planoAusente.reason) && realAusente.ok === false && planoAusente.reason === realAusente.reason, JSON.stringify({ planoAusente, realAusente }));
  const planoVelho = await dry("ar-velho");
  const realVelho = await ensureCommand("ar-velho", baixo.opts);
  check("instalada que não serve e o registry abaixo da maior versão vista: plano e ensure real recusam com a mesma razão", planoVelho.ok === false && /ABORT \(rollback/.test(planoVelho.reason) && realVelho.ok === false && planoVelho.reason === realVelho.reason, JSON.stringify({ planoVelho, realVelho }));
  check("o ensure real não trocou nada: nada baixado, ausente segue ausente e a velha segue na 1.0.0", Object.keys(baixo.baixados).length === 0 && !existsSync(homeOf("ar-ausente")) && instalado("ar-velho") === "1.0.0", JSON.stringify(baixo.baixados));
  const exato = await dry("ar-ausente", { version: "1.0.0" });
  check("com --version o downgrade é pedido: o plano segue instalar", exato.ok && exato.plan === "instalar" && exato.version === "1.0.0", JSON.stringify(exato));
}

console.log("\n== trust.json ilegível: o plano recusa com a razão, não lança ==");
{
  preinstalar("ti-velho", "1.0.0");
  const reg = registry({ "ti-velho": "2.0.0" });
  const trust = join(KIT_HOME, "trust.json"), antes = existsSync(trust) ? readFileSync(trust, "utf8") : null;
  writeFileSync(trust, "{ ilegivel");
  const plano = await ensureCommand("ti-velho", { ...reg.opts, dryRun: true }).catch((e) => ({ ok: "lançou", reason: e.message }));
  antes === null ? rmSync(trust) : writeFileSync(trust, antes);
  check("plano com trust.json ilegível: recusa citando o arquivo, sem lançar", plano.ok === false && /ilegível/.test(plano.reason), JSON.stringify(plano));
}

console.log("\n== ensure --de --dry-run ==");
{
  preinstalar("de-velho", "1.0.0");
  preinstalar("de-ok", "1.5.0");
  const reg = registry({ "de-novo": "1.2.3", "de-velho": "2.0.0", "de-ok": "1.6.0" });
  const r = await ensureDeCommand(plugin({ "de-novo": ">=1.0.0", "de-velho": ">=2.0.0", "de-ok": "^1.0.0" }), { ...reg.opts, dryRun: true });
  check("ação por motor: instalaria, atualizaria e reusado", r.dryRun === true && linha(r, "de-novo")?.acao === "instalaria" && linha(r, "de-velho")?.acao === "atualizaria" && linha(r, "de-ok")?.acao === "reusado", JSON.stringify(r.engines));
  check("ok:true: o que falta o ensure resolve", r.ok === true, JSON.stringify(r));
  check("nada instalado nem baixado", instalado("de-velho") === "1.0.0" && !existsSync(homeOf("de-novo")) && Object.keys(reg.baixados).length === 0, JSON.stringify(reg.baixados));
  const abort = await ensureDeCommand(plugin({ "de-novo": "~1.0.0" }), { ...reg.opts, dryRun: true });
  check("faixa inválida continua abortando, no plano também", abort.ok === false && /faixa inválida/.test(abort.reason), JSON.stringify(abort));
}

console.log("\n== pelo CLI ==");
{
  const env = { ...process.env, ENGINE_KIT_NO_AUTO_UPDATE: "1" };
  const cli = (...a) => spawnSync(process.execPath, ["kit/cli.mjs", ...a], { cwd: new URL("..", import.meta.url), env, encoding: "utf8", windowsHide: true });
  const reg = cli("ensure", "neural-link", "--dry-run", "--register");
  check("--dry-run com --register é recusado (exit 1)", reg.status === 1 && /--dry-run/.test(reg.stderr) && /--register/.test(reg.stderr), reg.stderr);
  const semPlano = cli("list", "--dry-run");
  check("--dry-run não vale para os verbos que não têm plano (list)", semPlano.status === 1 && /--dry-run não vale/.test(semPlano.stderr), semPlano.stderr);
  check("o uso documenta a flag", /--dry-run/.test(cli("--help").stdout));
}

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
