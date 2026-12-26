// test-de-arquivo-origem.mjs — a origem local do `ensure --de-arquivo` e do `import --de-pasta` é conferida pelo tipo e nunca é o arquivo que o kit grava e apaga.
//
// O que precisa ser verdade:
//   • `--de-arquivo` aponta para um ARQUIVO: uma pasta é recusada com mensagem clara, também no `--dry-run` e com o motor em dia (reuso); `--de-pasta` aponta para uma PASTA: um arquivo comum é recusado;
//   • `--de-arquivo` com o próprio `<home>/<asset>` do motor (o que o `provision` grava e apaga ao fim, com sucesso ou falha), ou `--de-pasta` com a pasta igual ao home do motor, é recusado com mensagem clara,
//     também no `--dry-run`: o arquivo do usuário (e os sidecars ao lado) continua lá e o motor não é instalado;
//   • a origem em outro lugar segue instalando, e o arquivo de origem não é apagado.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA, ENGINE_KIT_HOME, TEMP e TMP isolados, registry de memória (o .tgz é real e assinado com chave de teste), nenhum daemon, nenhuma rede.
//
//   node tests/test-de-arquivo-origem.mjs
import "./_tmp.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "origem-"));
const ambiente = { HOME: RUN, USERPROFILE: RUN, APPDATA: join(RUN, "appdata"), LOCALAPPDATA: join(RUN, "local"), ENGINE_KIT_HOME: join(RUN, "kit-home"), TEMP: join(RUN, "tmp"), TMP: join(RUN, "tmp") };
for (const d of Object.values(ambiente).slice(2)) mkdirSync(d, { recursive: true });
Object.assign(process.env, ambiente);
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const { ensureDeArquivo, fetcherDeArquivo } = await import("../kit/ensure.mjs");
const { planoDeArquivo } = await import("../kit/de-arquivo.mjs");
const { importCommand } = await import("../kit/export-import.mjs");
const { registry, instalado, preinstalar, homeOf } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${String(detail).slice(0, 400)}` : ""}`); };
const ler = (f) => (existsSync(f) ? readFileSync(f) : null);
const rede = { chamadas: 0 };
globalThis.fetch = async () => { rede.chamadas++; throw new Error("sem rede no teste"); };

let seq = 0;
/** Grava o artefato e os dois sidecars da release em `dir` com o nome do asset. */
const gravar = (dir, asset, { tgz, sha256, sig }) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, asset), tgz); writeFileSync(join(dir, `${asset}.sha256`), sha256); writeFileSync(join(dir, `${asset}.sig`), sig);
  return join(dir, asset);
};
const documento = (engines) => { const f = join(RUN, `doc-${++seq}.json`); writeFileSync(f, JSON.stringify({ formato: 1, kit: "0.2.23", engines })); return f; };

console.log("== --de-arquivo: tem de ser um arquivo ==");
{
  const reg = registry({ "ori-a": "2.0.0", "ori-em-dia": "1.3.0" });
  const pasta = join(RUN, "uma-pasta"); mkdirSync(pasta);
  const real = await ensureDeArquivo("ori-a", pasta, reg.opts);
  check("pasta no lugar do arquivo: recusada com o caminho e `não é um arquivo`", real.ok === false && /^--de-arquivo: .*uma-pasta não é um arquivo/.test(real.reason) && instalado("ori-a") === null, JSON.stringify(real));
  preinstalar("ori-em-dia", "1.3.0");
  const emDia = await ensureDeArquivo("ori-em-dia", pasta, reg.opts);
  check("motor em dia (reuso): a pasta é recusada do mesmo jeito, sem reusar", emDia.ok === false && /não é um arquivo/.test(emDia.reason) && !emDia.reused, JSON.stringify(emDia));
  const plano = await planoDeArquivo("ori-a", fetcherDeArquivo(pasta), reg.opts);
  check("--dry-run: a pasta é recusada, sem plano", plano.ok === false && /não é um arquivo/.test(plano.reason) && !plano.plan, JSON.stringify(plano));
  const arquivo = gravar(join(RUN, "release-ok"), "pacote.tgz", reg.artefatos["ori-a"]);
  const bom = await ensureDeArquivo("ori-a", arquivo, reg.opts);
  check("um arquivo comum segue instalando", bom.ok === true && instalado("ori-a") === "2.0.0", JSON.stringify(bom));
  const { cli } = await criarCliOffline(RUN, { manifest: reg.manifest, artefatos: reg.artefatos, env: ambiente });
  const c1 = cli("ensure", "ori-a", "--de-arquivo", pasta), c2 = cli("ensure", "ori-a", "--de-arquivo", pasta, "--dry-run");
  check("pelo CLI, com e sem --dry-run: exit 1 e `não é um arquivo` em stderr", c1.status === 1 && c2.status === 1 && /não é um arquivo/.test(c1.stderr) && /não é um arquivo/.test(c2.stderr), `${c1.status} ${c1.stderr} | ${c2.status} ${c2.stderr}`);
}

console.log("\n== --de-pasta: tem de ser uma pasta ==");
{
  const reg = registry({ "ori-pas": "2.0.0" });
  const arquivo = join(RUN, "nao-sou-pasta.txt"); writeFileSync(arquivo, "x");
  const doc = documento([{ name: "ori-pas", version: "2.0.0" }]);
  const r = await importCommand(doc, { dePasta: arquivo, bundled: reg.manifest });
  check("arquivo comum no lugar da pasta: recusado com `não é uma pasta`", r.ok === false && /^--de-pasta: .*nao-sou-pasta\.txt não é uma pasta/.test(r.reason) && instalado("ori-pas") === null, JSON.stringify(r));
  const d = await importCommand(doc, { dePasta: arquivo, bundled: reg.manifest, dryRun: true });
  check("--dry-run: o arquivo é recusado do mesmo jeito", d.ok === false && /não é uma pasta/.test(d.reason), JSON.stringify(d));
}

console.log("\n== --de-arquivo: nunca o próprio <home>/<asset> ==");
{
  const reg = registry({ "ori-home": "2.0.0", "ori-fim": "2.0.0", "ori-pasta": "2.0.0" });
  const tgzDoUsuario = (nome, artefato) => gravar(homeOf(nome), `${nome}.tgz`, artefato);
  const mantido = (arq, bytes) => Buffer.compare(ler(arq) ?? Buffer.alloc(0), bytes) === 0 && existsSync(`${arq}.sha256`) && existsSync(`${arq}.sig`);

  const arq = tgzDoUsuario("ori-home", reg.artefatos["ori-home"]);
  const plano = await planoDeArquivo("ori-home", fetcherDeArquivo(arq), reg.opts);
  check("--dry-run: recusado com a razão, sem plano", plano.ok === false && /ori-home/.test(plano.reason) && /próprio|grava|apaga/.test(plano.reason) && !plano.plan, JSON.stringify(plano));
  const r = await ensureDeArquivo("ori-home", arq, reg.opts);
  check("o artefato do usuário no home do motor: recusado com a razão, motor não instalado", r.ok === false && /ori-home/.test(r.reason) && /próprio|grava|apaga/.test(r.reason) && instalado("ori-home") === null, JSON.stringify(r));
  check("o arquivo do usuário e os sidecars continuam lá, com os mesmos bytes", mantido(arq, reg.artefatos["ori-home"].tgz));

  const velho = registry({ "ori-fim": "1.0.0" }).artefatos["ori-fim"];
  const arqFalha = tgzDoUsuario("ori-fim", velho);
  const f = await ensureDeArquivo("ori-fim", arqFalha, reg.opts);
  check("artefato de outra versão no home do motor: recusado antes de qualquer troca, e o arquivo continua lá", f.ok === false && instalado("ori-fim") === null && mantido(arqFalha, velho.tgz), JSON.stringify(f));

  const doutro = tgzDoUsuario("ori-pasta", reg.artefatos["ori-pasta"]);
  const i = await importCommand(documento([{ name: "ori-pasta", version: "2.0.0" }]), { dePasta: homeOf("ori-pasta"), bundled: reg.manifest });
  const porNome = i.engines?.find(([m]) => m === "ori-pasta")?.[1];
  check("--de-pasta com a pasta igual ao home do motor: recusado, e o arquivo continua lá", i.ok === false && porNome?.ok === false && /ori-pasta/.test(porNome.reason ?? "") && /próprio|grava|apaga/.test(porNome.reason ?? "") && instalado("ori-pasta") === null && mantido(doutro, reg.artefatos["ori-pasta"].tgz), JSON.stringify(i));
}

console.log("\n== --de-arquivo: nunca dentro da instalação nem do staging do motor ==");
{
  const reg = registry({ "ori-bin": "2.0.0", "ori-stage": "2.0.0", "ori-pasta-bin": "2.0.0" });
  const mantido = (arq, bytes) => Buffer.compare(ler(arq) ?? Buffer.alloc(0), bytes) === 0;
  for (const [nome, sub] of [["ori-bin", "bin"], ["ori-stage", "stage-2.0.0"]]) {
    preinstalar(nome, "1.0.0");
    const arq = gravar(join(homeOf(nome), sub), `${nome}.tgz`, reg.artefatos[nome]);
    const plano = await planoDeArquivo(nome, fetcherDeArquivo(arq), reg.opts);
    check(`--dry-run com a origem em <home>/${sub}: recusado, sem plano`, plano.ok === false && /apaga/.test(plano.reason ?? "") && !plano.plan, JSON.stringify(plano));
    const r = await ensureDeArquivo(nome, arq, reg.opts);
    check(`origem em <home>/${sub}: recusada antes da troca, instalação e arquivo intactos`, r.ok === false && /apaga/.test(r.reason ?? "") && instalado(nome) === "1.0.0" && mantido(arq, reg.artefatos[nome].tgz), JSON.stringify(r));
  }
  preinstalar("ori-pasta-bin", "1.0.0");
  const dentro = join(homeOf("ori-pasta-bin"), "bin");
  gravar(dentro, "ori-pasta-bin.tgz", reg.artefatos["ori-pasta-bin"]);
  const i = await importCommand(documento([{ name: "ori-pasta-bin", version: "2.0.0" }]), { dePasta: dentro, bundled: reg.manifest });
  const porNome = i.engines?.find(([m]) => m === "ori-pasta-bin")?.[1];
  check("--de-pasta dentro de <home>/bin: recusado, instalação intacta", i.ok === false && porNome?.ok === false && /apaga/.test(porNome.reason ?? "") && instalado("ori-pasta-bin") === "1.0.0", JSON.stringify(i));
}

console.log("\n== --de-arquivo: link para dentro da instalação e caixa do stage ==");
{
  const reg = registry({ "ori-junc": "2.0.0", "ori-caixa": "2.0.0", "ori-ponto": "2.0.0" });
  const mantido = (arq, bytes) => Buffer.compare(ler(arq) ?? Buffer.alloc(0), bytes) === 0;
  preinstalar("ori-junc", "1.0.0");
  gravar(join(homeOf("ori-junc"), "bin"), "ori-junc.tgz", reg.artefatos["ori-junc"]);
  const junc = join(RUN, "atalho-bin"); symlinkSync(join(homeOf("ori-junc"), "bin"), junc, "junction");
  const j = await ensureDeArquivo("ori-junc", join(junc, "ori-junc.tgz"), reg.opts);
  check("origem por junção para <home>/bin: recusada, instalação e arquivo intactos", j.ok === false && /apaga/.test(j.reason ?? "") && instalado("ori-junc") === "1.0.0" && mantido(join(homeOf("ori-junc"), "bin", "ori-junc.tgz"), reg.artefatos["ori-junc"].tgz), JSON.stringify(j));
  preinstalar("ori-caixa", "1.0.0");
  const arqCaixa = gravar(join(homeOf("ori-caixa"), "STAGE-2.0.0"), "ori-caixa.tgz", reg.artefatos["ori-caixa"]);
  const c = await ensureDeArquivo("ori-caixa", arqCaixa, reg.opts);
  check("origem em <home>/STAGE-<versão> (caixa diferente): recusada, arquivo intacto", c.ok === false && /apaga/.test(c.reason ?? "") && mantido(arqCaixa, reg.artefatos["ori-caixa"].tgz), JSON.stringify(c));
  preinstalar("ori-ponto", "1.0.0");
  const arqPonto = gravar(join(homeOf("ori-ponto"), "bin"), "..ori-ponto.tgz", reg.artefatos["ori-ponto"]);
  const p = await ensureDeArquivo("ori-ponto", arqPonto, reg.opts);
  check("arquivo de nome iniciado por `..` dentro de <home>/bin: recusado, arquivo intacto", p.ok === false && /apaga/.test(p.reason ?? "") && mantido(arqPonto, reg.artefatos["ori-ponto"].tgz), JSON.stringify(p));
}

console.log("\n== --de-pasta: junção para dentro da instalação ==");
{
  const reg = registry({ "ori-pj": "2.0.0" });
  preinstalar("ori-pj", "1.0.0");
  gravar(join(homeOf("ori-pj"), "bin"), "ori-pj.tgz", reg.artefatos["ori-pj"]);
  const espelho = join(RUN, "espelho-junc"); symlinkSync(join(homeOf("ori-pj"), "bin"), espelho, "junction");
  const i = await importCommand(documento([{ name: "ori-pj", version: "2.0.0" }]), { dePasta: espelho, bundled: reg.manifest });
  const porNome = i.engines?.find(([m]) => m === "ori-pj")?.[1];
  check("--de-pasta por junção para <home>/bin: recusado, instalação e arquivo intactos", i.ok === false && porNome?.ok === false && /apaga/.test(porNome.reason ?? "") && instalado("ori-pj") === "1.0.0" && existsSync(join(homeOf("ori-pj"), "bin", "ori-pj.tgz")), JSON.stringify(i));
}

console.log("\n== --de-arquivo: pastas vizinhas de bin e stage no home não são a instalação ==");
{
  const reg = registry({ "ori-viz": "2.0.0" });
  for (const sub of ["bin-antigo", "binario", "stagex", "stage"]) {
    const arq = gravar(join(homeOf("ori-viz"), sub), "ori-viz.tgz", reg.artefatos["ori-viz"]);
    const plano = await planoDeArquivo("ori-viz", fetcherDeArquivo(arq), reg.opts);
    check(`origem em <home>/${sub}: não é recusada no --dry-run, e o arquivo segue lá`, plano.ok === true && existsSync(arq), JSON.stringify(plano));
  }
}

console.log("\n== origem em outro lugar: instala e não apaga a origem ==");
{
  const reg = registry({ "ori-fora": "2.0.0" });
  const arq = gravar(join(RUN, "release-fora"), "ori-fora.tgz", reg.artefatos["ori-fora"]);
  const r = await ensureDeArquivo("ori-fora", arq, reg.opts);
  check("instala", r.ok === true && instalado("ori-fora") === "2.0.0", JSON.stringify(r));
  check("o arquivo de origem e os sidecars seguem onde estavam, e o kit não deixou cópia no home", existsSync(arq) && existsSync(`${arq}.sha256`) && !existsSync(join(homeOf("ori-fora"), "ori-fora.tgz")));
  check("nada tocou a rede", rede.chamadas === 0, String(rede.chamadas));
}

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exitCode = failures ? 1 : 0;
