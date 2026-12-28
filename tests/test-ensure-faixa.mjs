// test-ensure-faixa.mjs — `engine-kit ensure <motor> --faixa <faixa>` aceita a versão do registry só dentro da faixa; o kit não escolhe versão.
//
// O que precisa ser verdade:
//   • registry na faixa instala; fora dela, a instalada que satisfaz fica e isso é dito; sem nenhuma das duas, recusa com a versão, a faixa e --version;
//   • faixa inválida é erro antes de qualquer acesso ao registry; não combina com --version, --de, --instalados nem vários motores;
//   • a instalada fora da faixa é trocada pela do registry, sem furar o anti-rollback, o pin nem a atualização desligada.
// Hermético: registry de memória, casa isolada, nenhuma rede.
//
//   node tests/test-ensure-faixa.mjs
import "./_casa-isolada.mjs";

process.env.ENGINE_KIT_NO_NOTIFY = "1";
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const { ensureCommand, planoEm } = await import("../kit/ensure.mjs");
const { setPin } = await import("../kit/trust.mjs");
const fab = await criarRegistroFalso(process.env.HOME);
const { registry, instalado, preinstalar } = fab;

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
let rede = 0;
globalThis.fetch = async () => { rede++; throw new Error("sem rede no teste"); };
const ensure = (nome, reg, extra) => ensureCommand(nome, { ...reg.opts, ...extra });

console.log("== registry na faixa ==");
{
  const reg = registry({ "fx-novo": "1.4.0" });
  const p = await ensure("fx-novo", reg, { faixa: "^1.2.0", dryRun: true });
  check("--dry-run planeja instalar", p.ok && p.plan === "instalar" && p.version === "1.4.0", JSON.stringify(p));
  const r = await ensure("fx-novo", reg, { faixa: "^1.2.0" });
  check("instala a do registry", r.ok && r.version === "1.4.0" && instalado("fx-novo") === "1.4.0", JSON.stringify(r));
}

console.log("\n== registry fora, instalada na faixa ==");
{
  const reg = registry({ "fx-fica": "2.0.0" });
  preinstalar("fx-fica", "1.3.0");
  const logs = [];
  const p = await ensure("fx-fica", reg, { faixa: "^1.0.0", dryRun: true });
  check("--dry-run planeja manter e diz que a do registry está fora da faixa", p.ok && p.plan === "manter" && p.version === "1.3.0" && /manteria v1\.3\.0.*v2\.0\.0.*\^1\.0\.0/.test(planoEm(p)), `${JSON.stringify(p)} ${p.ok && planoEm(p)}`);
  const r = await ensure("fx-fica", reg, { faixa: "^1.0.0", log: (m) => logs.push(m) });
  check("mantém a instalada, sem baixar", r.ok && r.version === "1.3.0" && r.reused === true && !reg.baixados["fx-fica"] && instalado("fx-fica") === "1.3.0", JSON.stringify(r));
  check("e diz por quê", r.warns?.some((w) => /v2\.0\.0.*\^1\.0\.0.*v1\.3\.0/.test(w)) && logs.some((l) => /v2\.0\.0.*\^1\.0\.0/.test(l)), JSON.stringify([r.warns, logs]));
}

console.log("\n== nenhuma satisfaz ==");
{
  const reg = registry({ "fx-nada": "2.0.0" });
  for (const dryRun of [true, false]) {
    const r = await ensure("fx-nada", reg, { faixa: "^1.0.0", dryRun });
    check(`sem instalação${dryRun ? " (--dry-run)" : ""}: recusa com versão, faixa e --version`, r.ok === false && /v2\.0\.0/.test(r.reason) && /\^1\.0\.0/.test(r.reason) && /ensure fx-nada --version x\.y\.z/.test(r.reason) && !reg.baixados["fx-nada"] && instalado("fx-nada") === null, JSON.stringify(r));
  }
  preinstalar("fx-nada", "0.9.0");
  const r = await ensure("fx-nada", reg, { faixa: "^1.0.0" });
  check("instalada também fora: recusa dizendo as duas, e ela não muda", r.ok === false && /v2\.0\.0/.test(r.reason) && /v0\.9\.0/.test(r.reason) && instalado("fx-nada") === "0.9.0", JSON.stringify(r));
}

console.log("\n== erros antes de qualquer acesso ==");
{
  const reg = registry({ "fx-ruim": "1.0.0" });
  const semManifest = { bundled: reg.manifest, fetcher: reg.fetcher };
  for (const faixa of ["~1.0.0", "", ">=1.0.0 <2.0.0"]) {
    const r = await ensureCommand("fx-ruim", { ...semManifest, faixa });
    check(`faixa ${JSON.stringify(faixa)}: erro explícito`, r.ok === false && /faixa não reconhecida/.test(r.reason), JSON.stringify(r));
  }
  const v = await ensureCommand("fx-ruim", { ...semManifest, faixa: "^1.0.0", version: "1.0.0" });
  check("faixa com version: recusado", v.ok === false && /--faixa não combina com --version/.test(v.reason), JSON.stringify(v));
  check("nem o registry nem o artefato foram pedidos", rede === 0 && !reg.baixados["fx-ruim"], `${rede} ${JSON.stringify(reg.baixados)}`);
}

console.log("\n== instalada fora da faixa, registry dentro ==");
{
  const reg = registry({ "fx-troca": "1.5.0", "fx-auto": "1.5.0", "fx-volta": "1.5.0" });
  preinstalar("fx-troca", "1.6.0");
  const p = await ensure("fx-troca", reg, { faixa: "<1.6.0", dryRun: true });
  check("--dry-run planeja atualizar para a do registry", p.ok && p.plan === "atualizar" && p.version === "1.5.0", JSON.stringify(p));
  const r = await ensure("fx-troca", reg, { faixa: "<1.6.0" });
  check("instala a do registry", r.ok && r.version === "1.5.0" && r.previous === "1.6.0" && instalado("fx-troca") === "1.5.0", JSON.stringify(r));

  preinstalar("fx-auto", "1.0.0");
  const a = await ensure("fx-auto", reg, { faixa: ">=1.2.0", autoUpdate: false });
  check("atualização desligada: recusa dizendo o motivo e --version, sem trocar", a.ok === false && /v1\.0\.0/.test(a.reason) && /ENGINE_KIT_NO_AUTO_UPDATE/.test(a.reason) && /--version 1\.5\.0/.test(a.reason) && instalado("fx-auto") === "1.0.0", JSON.stringify(a));

  const maior = registry({ "fx-volta": "1.6.0" });
  await ensure("fx-volta", maior, {});
  const v = await ensure("fx-volta", reg, { faixa: "<1.6.0" });
  check("o anti-rollback continua valendo: registry abaixo da maior já vista é recusado", v.ok === false && instalado("fx-volta") === "1.6.0", JSON.stringify(v));
}

console.log("\n== pin ==");
{
  const reg = registry({ "fx-pin": "1.0.0" });
  setPin("fx-pin", "1.0.0");
  const r = await ensure("fx-pin", reg, { faixa: "^2.0.0" });
  check("versão fixada fora da faixa: a saída apontada é trocar o pin", r.ok === false && /fixada/.test(r.reason) && /pin fx-pin --version x\.y\.z/.test(r.reason), JSON.stringify(r));
}

console.log("\n== CLI ==");
{
  const reg = registry({ "cli-a": "1.4.0", "cli-b": "1.4.0" });
  const { cli } = await criarCliOffline(process.env.HOME, { manifest: reg.manifest, artefatos: reg.artefatos });
  const combina = [["--version", "1.4.0"], ["cli-b"]];
  for (const extra of combina) {
    const r = cli("ensure", "cli-a", ...extra, "--faixa", "^1.0.0");
    check(`--faixa com ${extra[0]}: recusado, exit 1`, r.status === 1 && /--faixa vale para um motor só/.test(r.stderr), r.stderr);
  }
  for (const args of [["ensure", "--instalados", "--faixa", "^1.0.0"], ["ensure", "--de", "p.json", "--faixa", "^1.0.0"]]) {
    const r = cli(...args);
    check(`--faixa com ${args[1]}: recusado, exit 1`, r.status === 1 && /--faixa vale para um motor só/.test(r.stderr), r.stderr);
  }
  const sem = cli("ensure", "cli-a", "--faixa");
  check("--faixa sem valor: recusado", sem.status === 1 && /--faixa precisa de um valor/.test(sem.stderr), sem.stderr);
  const ruim = cli("ensure", "cli-a", "--faixa", "latest");
  check("faixa inválida: exit 1", ruim.status === 1 && /faixa não reconhecida/.test(ruim.stderr) && instalado("cli-a") === null, ruim.stderr);
  const plano = cli("ensure", "cli-a", "--faixa", ">=1.0.0", "--dry-run");
  check("--dry-run mostra o plano", plano.status === 0 && /PLANO cli-a: instalaria v1\.4\.0/.test(plano.stdout), plano.stdout + plano.stderr);
  const fora = cli("ensure", "cli-a", "--faixa", "^2.0.0", "--json");
  check("--json da recusa: ERRO com a faixa", fora.status === 1 && JSON.parse(fora.stdout).state === "ERRO" && /\^2\.0\.0/.test(fora.stdout), fora.stdout);
  check("o uso documenta a flag", /--faixa/.test(cli("--help").stdout));
  check("o completion oferece a flag", /--faixa/.test(cli("completion", "bash").stdout));
}

console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
