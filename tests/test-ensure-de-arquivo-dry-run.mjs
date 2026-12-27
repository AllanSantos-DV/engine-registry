// test-ensure-de-arquivo-dry-run.mjs — `engine-kit ensure <motor> --de-arquivo <tgz> --dry-run`: o plano do ensure conferindo o artefato local, sem instalar.
//
// O que precisa ser verdade:
//   • o plano é o do `ensure --dry-run` (instalar, atualizar, reusar); instalar e atualizar trazem `conferido`: sha256, assinatura Ed25519 e versão do artefato foram conferidos;
//   • reusar (instalação que já satisfaz o pin): o ensure real nunca lê o arquivo, então o plano traz `conferido:false` e diz que o arquivo não seria lido, sem conferi-lo; o CAMINHO, porém, tem de existir: inexistente falha alto no plano e na execução real;
//   • nada muda: a instalação, o histórico, o trust.json (nem o primeiro contato é gravado) e o cache de conferência;
//   • a conferência usa sempre a mesma pasta por motor, `engine-kit/cache/<versão do kit>/conferir-<motor>`, apagada no fim (sucesso, falha ou fetcher que lança): a segunda rodada não cria arquivo nenhum e o tmpdir fica como estava;
//   • a sobra de um processo morto no meio (pasta e lock) é reclamada sem esperar, as pastas de versões anteriores do kit somem no começo, e uma conferência em curso é esperada, não atropelada;
//   • artefato adulterado, assinatura de outra chave, sidecar ausente, versão diferente e chave diferente da gravada no trust.json são recusados, sem instalar;
//   • motor atestado é recusado como no `ensure --de-arquivo`; o plano não toca a rede;
//   • o CLI mostra o plano (texto e --json), `--falhar-se-desatualizado` vale e o uso e o README documentam a combinação.
// Hermético: registry de memória, o .tgz é real e assinado, HOME, ENGINE_KIT_HOME e LOCALAPPDATA isolados, o CLI roda numa cópia do kit sem rede, nenhum daemon.
//
//   node tests/test-ensure-de-arquivo-dry-run.mjs
import "./_tmp.mjs";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ee-arq-dry-"));
const KIT_HOME = join(RUN, "kit-home"), LOCAL = join(RUN, "local");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: KIT_HOME, LOCALAPPDATA: LOCAL });
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const { planoDeArquivo } = await import("../kit/de-arquivo.mjs");
const { fetcherDeArquivo, ensureDeArquivo, planoEm } = await import("../kit/ensure.mjs");
const { generateKeyPairHex, signBlob } = await import("../kit/index.mjs");
const { registry, instalado, preinstalar } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const ler = (f) => { try { return readFileSync(f, "utf8"); } catch { return null; } };
const trust = () => ler(join(KIT_HOME, "trust.json"));
const historico = () => ler(join(KIT_HOME, "history.jsonl"));
const sobras = () => readdirSync(tmpdir()).filter((n) => n.startsWith("engine-kit-conferir-"));
/** Todos os arquivos (não pastas) sob `d`, em caminhos relativos. */
const arquivos = (d, base = d) => existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(join(d, e.name), base) : [join(d, e.name).slice(base.length + 1)])) : [];
const rede = { chamadas: 0 };
const redeAntes = globalThis.fetch;
globalThis.fetch = async () => { rede.chamadas++; throw new Error("sem rede no teste"); };

let seq = 0;
const gravar = ({ tgz, sha256, sig }) => {
  const dir = join(RUN, `release-${++seq}`);
  mkdirSync(dir, { recursive: true });
  const arq = join(dir, "pacote.tgz");
  writeFileSync(arq, tgz);
  if (sha256) { writeFileSync(`${arq}.sha256`, sha256); }
  if (sig) { writeFileSync(`${arq}.sig`, sig); }
  return arq;
};
const plano = (nome, reg, arq, extra = {}) => planoDeArquivo(nome, fetcherDeArquivo(arq), { ...reg.opts, ...extra });
const antesGeral = () => ({ trust: trust(), historico: historico() });

console.log("== o plano confere o artefato e não muda nada ==");
{
  const reg = registry({ "dry-novo": "2.0.0", "dry-velho": "2.0.0", "dry-igual": "2.0.0" });
  preinstalar("dry-velho", "1.0.0"); preinstalar("dry-igual", "2.0.0");
  const antes = antesGeral();
  const novo = await plano("dry-novo", reg, gravar(reg.artefatos["dry-novo"]));
  check("motor ausente: plano instalar v2.0.0, com o artefato conferido", novo.ok && novo.dryRun === true && novo.plan === "instalar" && novo.version === "2.0.0" && novo.conferido === true, JSON.stringify(novo));
  const velho = await plano("dry-velho", reg, gravar(reg.artefatos["dry-velho"]));
  check("motor velho: plano atualizar v1.0.0 → v2.0.0", velho.ok && velho.plan === "atualizar" && velho.installed === "1.0.0" && velho.version === "2.0.0" && velho.conferido === true, JSON.stringify(velho));
  const igual = await plano("dry-igual", reg, gravar(reg.artefatos["dry-igual"]));
  check("motor em dia: plano reusar, sem afirmar o artefato conferido", igual.ok && igual.plan === "reusar" && igual.conferido === false, JSON.stringify(igual));
  check("a instalação não mudou", instalado("dry-novo") === null && instalado("dry-velho") === "1.0.0" && instalado("dry-igual") === "2.0.0");
  check("o trust.json (nem o primeiro contato) e o histórico não foram gravados", trust() === antes.trust && trust() === null && historico() === antes.historico, String(trust()));
  check("sem pasta temporária, sem arquivo de conferência e sem a rede", sobras().length === 0 && arquivos(LOCAL).length === 0 && rede.chamadas === 0, `${sobras()} ${arquivos(LOCAL)} ${rede.chamadas}`);
  check("as variáveis de ambiente que o plano troca voltam ao que eram", process.env.ENGINE_KIT_HOME === KIT_HOME && process.env.LOCALAPPDATA === LOCAL);
  const real = await ensureDeArquivo("dry-novo", gravar(reg.artefatos["dry-novo"]), reg.opts);
  check("(controle) o ensure --de-arquivo de verdade grava o trust.json e instala", real.ok && trust() !== null && instalado("dry-novo") === "2.0.0", JSON.stringify(real));
  rmSync(join(KIT_HOME, "trust.json"), { force: true });
}

console.log("\n== reusar: o dry-run não afirma conferência porque a execução real não lê o arquivo ==");
{
  const reg = registry({ "dry-reusa": "1.3.0" });
  preinstalar("dry-reusa", "1.3.0");
  const a = reg.artefatos["dry-reusa"], adulterado = Buffer.from(a.tgz); adulterado[adulterado.length - 1] ^= 0xff;
  const arq = gravar({ ...a, tgz: adulterado });
  const p = await plano("dry-reusa", reg, arq);
  check("v1.3.0 instalada, registry em v1.3.0: plano reusar com conferido:false", p.ok && p.plan === "reusar" && p.version === "1.3.0" && p.conferido === false, JSON.stringify(p));
  check("o texto do plano diz que o arquivo não seria lido e não diz conferido", /o arquivo não seria lido/.test(planoEm(p)) && !/artefato local conferido/.test(planoEm(p)), planoEm(p));
  const real = await ensureDeArquivo("dry-reusa", arq, reg.opts);
  check("a execução real reusa a instalação sem ler o arquivo (adulterado, e ainda assim ok)", real.ok && real.reused === true && real.version === "1.3.0" && instalado("dry-reusa") === "1.3.0", JSON.stringify(real));
  check("sem pasta temporária de conferência e sem a rede", sobras().length === 0 && rede.chamadas === 0, `${sobras()} ${rede.chamadas}`);
  rmSync(join(KIT_HOME, "trust.json"), { force: true });
}

console.log("\n== caminho inexistente falha alto, mesmo com o motor em dia ==");
{
  const reg = registry({ "dry-sumido": "1.3.0" });
  preinstalar("dry-sumido", "1.3.0");
  const sumido = join(RUN, "nao-existe.tgz"), msg = /^--de-arquivo: .*nao-existe\.tgz não existe$/;
  const dry = await plano("dry-sumido", reg, sumido);
  check("dry-run, v1.3.0 instalada e no registry, caminho inexistente: recusa com o caminho", dry.ok === false && msg.test(dry.reason), JSON.stringify(dry));
  const real = await ensureDeArquivo("dry-sumido", sumido, reg.opts);
  check("execução real: a mesma recusa, e a instalação fica como estava", real.ok === false && msg.test(real.reason) && instalado("dry-sumido") === "1.3.0", JSON.stringify(real));
  const existente = gravar(reg.artefatos["dry-sumido"]);
  const ok = await plano("dry-sumido", reg, existente), okReal = await ensureDeArquivo("dry-sumido", existente, reg.opts);
  check("caminho existente segue como era: reusar, sem conferir e sem ler o conteúdo", ok.ok && ok.plan === "reusar" && ok.conferido === false && okReal.ok && okReal.reused === true, JSON.stringify([ok, okReal]));
  rmSync(join(KIT_HOME, "trust.json"), { force: true });
}

console.log("\n== a pasta temporária nunca sobrevive à rodada ==");
{
  const reg = registry({ "dry-sobra": "2.0.0" });
  const a = reg.artefatos["dry-sobra"], adulterado = Buffer.from(a.tgz); adulterado[adulterado.length - 1] ^= 0xff;
  const bom = gravar(a), ruim = gravar({ ...a, tgz: adulterado });
  const quebra = () => { throw new Error("leitura quebrou no meio"); };
  const rodadas = [["sucesso", bom], ["sucesso", bom], ["falha de conferência", ruim], ["falha de conferência", ruim]];
  const lista = () => readdirSync(tmpdir()).sort();
  const antes = lista();
  for (const [rotulo, arq] of rodadas) {
    const r = await plano("dry-sobra", reg, arq);
    check(`${rotulo}: ${r.ok ? "plano conferido" : "recusa"} e o tmpdir segue com as mesmas ${antes.length} entradas`, r.ok === (rotulo === "sucesso") && lista().join() === antes.join() && arquivos(LOCAL).length === 0, `${lista().length} entradas; ${r.reason ?? ""}`);
  }
  const lancou = await planoDeArquivo("dry-sobra", quebra, reg.opts);
  check("fetcher que lança no meio: recusa sem lançar, e sem sobra", lancou.ok === false && lista().join() === antes.join() && arquivos(LOCAL).length === 0, JSON.stringify(lancou));
  console.log(`  tmpdir: ${antes.length} entradas antes, ${lista().length} depois das 5 rodadas (${lista().length - antes.length} novas)`);
}

console.log("\n== a mesma pasta em toda rodada ==");
{
  const versao = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  const cache = join(LOCAL, "engine-kit", "cache"), pasta = join(cache, versao, "conferir-dry-fixa"), lock = `${pasta}.lock`;
  const reg = registry({ "dry-fixa": "2.0.0" });
  const arq = gravar(reg.artefatos["dry-fixa"]);
  /** Fetcher que anota, a cada leitura, as entradas de `cache/<versão>` e o dono do lock. */
  const vistas = new Set();
  const espiao = () => { const base = fetcherDeArquivo(arq); return Object.assign(async (...a) => { if (existsSync(join(cache, versao))) { vistas.add(readdirSync(join(cache, versao)).sort().join("|")); } return base(...a); }, base); };
  const conferir = () => planoDeArquivo("dry-fixa", espiao(), reg.opts);
  const r1 = await conferir();
  const depois1 = arquivos(LOCAL);
  const r2 = await conferir();
  check("duas rodadas conferem, e a pasta usada é a mesma nas duas", r1.conferido === true && r2.conferido === true && [...vistas].join() === "conferir-dry-fixa|conferir-dry-fixa.lock", JSON.stringify([r1, r2, [...vistas]]));
  console.log(`  arquivos no cache: ${depois1.length} depois da 1ª rodada, ${arquivos(LOCAL).length} depois da 2ª`);
  check("a 2ª rodada não cria arquivo nenhum, e a pasta não sobrevive", depois1.length === 0 && arquivos(LOCAL).length === 0 && !existsSync(pasta) && !existsSync(lock), String(arquivos(LOCAL)));

  const morto = spawnSync(process.execPath, ["-e", ""], { windowsHide: true }).pid;
  mkdirSync(join(pasta, "artefato"), { recursive: true });
  writeFileSync(join(pasta, "artefato", "resto"), "x");
  writeFileSync(lock, String(morto));
  for (const v of ["0.0.1", "99.0.0"]) { mkdirSync(join(cache, v, "conferir-dry-fixa"), { recursive: true }); }
  const inicio = Date.now(), r3 = await conferir();
  check("sobra de um processo morto (pasta e lock) é reclamada sem esperar o lock vencer", r3.conferido === true && !existsSync(pasta) && !existsSync(lock) && Date.now() - inicio < 30000, `${JSON.stringify(r3)} ${Date.now() - inicio} ms`);
  check("a pasta de versão anterior do kit some e a de versão mais nova fica", !existsSync(join(cache, "0.0.1")) && existsSync(join(cache, "99.0.0")), String(readdirSync(cache)));

  writeFileSync(lock, String(process.pid));
  let acabou = false;
  const emCurso = conferir().then((r) => { acabou = true; return r; });
  await new Promise((r) => setTimeout(r, 1500));
  check("com outra conferência do mesmo motor em curso, espera e não toca no lock", acabou === false && ler(lock) === String(process.pid), `${acabou} ${ler(lock)}`);
  rmSync(lock);
  const r4 = await emCurso;
  check("liberado o lock, a conferência segue e confere", r4.conferido === true && !existsSync(lock), JSON.stringify(r4));
  rmSync(join(cache, "99.0.0"), { recursive: true, force: true });

  const emUsoVelha = join(cache, "0.0.2");
  mkdirSync(join(emUsoVelha, "conferir-outro"), { recursive: true });
  writeFileSync(join(emUsoVelha, "conferir-outro.lock"), String(process.pid));
  const r5 = await conferir();
  check("pasta de versão anterior com conferência em curso fica", r5.conferido === true && existsSync(join(emUsoVelha, "conferir-outro")), JSON.stringify(r5));
  rmSync(emUsoVelha, { recursive: true, force: true });

  if (process.platform === "win32") {
    // o cwd de outro processo dentro da pasta é o que o Windows recusa apagar
    let preso;
    const base = fetcherDeArquivo(arq);
    const prende = Object.assign(async (...a) => {
      if (!preso) {
        mkdirSync(join(pasta, "preso"), { recursive: true });
        preso = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { cwd: join(pasta, "preso"), windowsHide: true, stdio: "ignore" });
        await new Promise((ok) => preso.once("spawn", ok));
      }
      return base(...a);
    }, base);
    const r6 = await planoDeArquivo("dry-fixa", prende, reg.opts).catch((e) => ({ lancou: e.message }));
    check("pasta que não dá para apagar: recusa com o caminho, sem lançar, e sem lock preso", r6.ok === false && r6.reason.includes(pasta) && !existsSync(lock), JSON.stringify(r6));
    const saiu = new Promise((ok) => preso.once("exit", ok));
    preso.kill();
    await saiu;
    const r7 = await conferir();
    check("liberada a pasta, a rodada seguinte apaga a sobra e confere", r7.conferido === true && !existsSync(pasta), JSON.stringify(r7));
  }
}

console.log("\n== recusas: o artefato que o ensure recusaria ==");
{
  const reg = registry({ "dry-ruim": "2.0.0" });
  const a = reg.artefatos["dry-ruim"];
  const antes = antesGeral();
  const adulterado = Buffer.from(a.tgz); adulterado[adulterado.length - 1] ^= 0xff;
  const r1 = await plano("dry-ruim", reg, gravar({ ...a, tgz: adulterado }));
  check("artefato adulterado: recusado pelo sha256", r1.ok === false && /SHA256 mismatch/.test(r1.reason), JSON.stringify(r1));
  const outro = generateKeyPairHex();
  const r2 = await plano("dry-ruim", reg, gravar({ ...a, sig: signBlob(a.tgz, outro.privateKeyHex) }));
  check("assinatura de outra chave: recusada pela assinatura", r2.ok === false && /assinatura|signature|Ed25519/i.test(r2.reason), JSON.stringify(r2));
  const r3 = await plano("dry-ruim", reg, gravar({ tgz: a.tgz, sha256: a.sha256 }));
  check("sem o .sig ao lado: ABORT fail-closed", r3.ok === false && /\.sig inacessível/.test(r3.reason), JSON.stringify(r3));
  const r4 = await plano("dry-ruim", reg, gravar({ tgz: a.tgz, sig: a.sig }));
  check("sem o .sha256 ao lado: ABORT fail-closed", r4.ok === false && /sha256 sidecar inacessível/.test(r4.reason), JSON.stringify(r4));
  const antigo = registry({ "dry-ruim": "1.0.0" }).artefatos["dry-ruim"];
  const r5 = await plano("dry-ruim", reg, gravar(antigo));
  check("artefato de outra versão que a do registry: recusado", r5.ok === false && /1\.0\.0/.test(r5.reason) && /2\.0\.0/.test(r5.reason), JSON.stringify(r5));
  writeFileSync(join(KIT_HOME, "trust.json"), JSON.stringify({ "dry-ruim": { publicKey: generateKeyPairHex().publicKeyHex } }));
  const gravada = trust();
  const r6 = await plano("dry-ruim", reg, gravar(a));
  check("chave do motor diferente da gravada no trust.json: ABORT, e o trust.json fica como estava", r6.ok === false && /chave pública MUDOU/.test(r6.reason) && trust() === gravada, JSON.stringify(r6));
  rmSync(join(KIT_HOME, "trust.json"), { force: true });
  const r7 = await plano("nao-existe", reg, gravar(a));
  check("motor fora do manifest: a recusa do ensure, sem conferir arquivo", r7.ok === false && /não está no manifest/.test(r7.reason), JSON.stringify(r7));
  check("nada instalado, nada gravado e nenhuma sobra", instalado("dry-ruim") === null && trust() === antes.trust && historico() === antes.historico && sobras().length === 0 && arquivos(LOCAL).length === 0, String(arquivos(LOCAL)));

  const att = registry({ "dry-atestado": "2.0.0" });
  const comPolitica = structuredClone(att.manifest);
  comPolitica.engines[0].install.attestation = { repositorio: "dono/repo", workflow: "atestar.yml", refs: ["refs/heads/main"] };
  const r8 = await plano("dry-atestado", att, gravar(att.artefatos["dry-atestado"]), { bundled: comPolitica });
  check("motor atestado: a mesma recusa do --de-arquivo, sem instalar", r8.ok === false && /motor atestado não instala de arquivo/.test(r8.reason) && /API do GitHub/.test(r8.reason) && instalado("dry-atestado") === null, JSON.stringify(r8));
  check("nenhuma recusa tocou a rede", rede.chamadas === 0, String(rede.chamadas));
}
globalThis.fetch = redeAntes;

console.log("\n== pelo CLI ==");
{
  const reg = registry({ "cli-novo": "2.0.0", "cli-igual": "2.0.0", "cli-ruim": "2.0.0" });
  preinstalar("cli-igual", "2.0.0");
  const { cli } = await criarCliOffline(RUN, { manifest: reg.manifest, artefatos: reg.artefatos, kitHome: KIT_HOME });
  const json = (r) => { try { return JSON.parse(r.stdout); } catch { return null; } };
  const arq = gravar(reg.artefatos["cli-novo"]);
  const t = cli("ensure", "cli-novo", "--de-arquivo", arq, "--dry-run");
  check("texto: PLANO instalaria, artefato conferido, exit 0", t.status === 0 && /^PLANO cli-novo: instalaria v2\.0\.0; artefato local conferido/m.test(t.stdout), t.stdout + t.stderr);
  const j = json(cli("ensure", "cli-novo", "--de-arquivo", arq, "--dry-run", "--json"));
  check("--json: state PLANO, plan instalar e conferido", j?.ok === true && j.state === "PLANO" && j.plan === "instalar" && j.conferido === true && j.version === "2.0.0", JSON.stringify(j));
  check("nada instalado nem gravado", instalado("cli-novo") === null && trust() === null && sobras().length === 0);
  const f = cli("ensure", "cli-novo", "--de-arquivo", arq, "--dry-run", "--falhar-se-desatualizado");
  check("--falhar-se-desatualizado: plano diferente de reusar sai com 1", f.status === 1, f.stdout + f.stderr);
  const ok = cli("ensure", "cli-igual", "--de-arquivo", gravar(reg.artefatos["cli-igual"]), "--dry-run", "--falhar-se-desatualizado");
  check("--falhar-se-desatualizado: reusar sai com 0", ok.status === 0 && /reusaria v2\.0\.0/.test(ok.stdout), ok.stdout + ok.stderr);
  check("reusar em texto: diz que o arquivo não seria lido, sem afirmar conferência", /^PLANO cli-igual: reusaria v2\.0\.0, já em dia; o arquivo não seria lido/m.test(ok.stdout) && !/artefato local conferido/.test(ok.stdout), ok.stdout);
  const jr0 = json(cli("ensure", "cli-igual", "--de-arquivo", gravar(reg.artefatos["cli-igual"]), "--dry-run", "--json"));
  check("reusar em --json: plan reusar, sem conferido, detail diz que o arquivo não seria lido", jr0?.ok === true && jr0.plan === "reusar" && !("conferido" in jr0) && /o arquivo não seria lido/.test(jr0.detail), JSON.stringify(jr0));
  const a = reg.artefatos["cli-ruim"], adulterado = Buffer.from(a.tgz); adulterado[adulterado.length - 1] ^= 0xff;
  const ruim = cli("ensure", "cli-ruim", "--de-arquivo", gravar({ ...a, tgz: adulterado }), "--dry-run");
  check("artefato adulterado: FALHOU, exit 1", ruim.status === 1 && /FALHOU cli-ruim: .*SHA256 mismatch/.test(ruim.stderr), ruim.stdout + ruim.stderr);
  const jr = json(cli("ensure", "cli-ruim", "--de-arquivo", gravar({ ...a, tgz: adulterado }), "--dry-run", "--json"));
  check("--json na recusa: ok false e ERRO", jr?.ok === false && jr.state === "ERRO", JSON.stringify(jr));
  const sumiu = cli("ensure", "cli-novo", "--de-arquivo", join(RUN, "nao-existe.tgz"), "--dry-run");
  check("arquivo inexistente: exit 1 com o caminho", sumiu.status === 1 && /nao-existe\.tgz/.test(sumiu.stderr), sumiu.stderr);
  for (const extra of [["--dry-run"], []]) {
    const r = cli("ensure", "cli-igual", "--de-arquivo", join(RUN, "nao-existe.tgz"), ...extra);
    check(`motor em dia${extra.length ? " com --dry-run" : ""}: caminho inexistente falha com exit 1 e o caminho`, r.status === 1 && /FALHOU cli-igual: --de-arquivo: .*nao-existe\.tgz não existe/.test(r.stderr), r.stdout + r.stderr);
  }
  const jsonSumiu = json(cli("ensure", "cli-igual", "--de-arquivo", join(RUN, "nao-existe.tgz"), "--dry-run", "--json"));
  check("--json: ok false e ERRO", jsonSumiu?.ok === false && jsonSumiu.state === "ERRO" && /nao-existe\.tgz/.test(jsonSumiu.detail ?? ""), JSON.stringify(jsonSumiu));
  const comDe = cli("ensure", "--de", "x.json", "--de-arquivo", arq, "--dry-run");
  const inst = cli("ensure", "--instalados", "--de-arquivo", arq, "--dry-run");
  check("segue recusado com --de e com --instalados", comDe.status === 1 && inst.status === 1 && /--de-arquivo/.test(inst.stderr), comDe.stderr + inst.stderr);
  const uso = cli("--help").stdout;
  check("o uso documenta a combinação", /--de-arquivo <artefato\.tgz> --dry-run/.test(uso) && !/--de-arquivo vale para um motor só e não combina com --dry-run/.test(uso));
  check("a recusa das combinações não cita mais o --dry-run", !/não combina com --dry-run, --instalados/.test(cli("ensure", "--instalados", "--de-arquivo", arq).stderr));
}

console.log("\n== README ==");
{
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  check("README documenta ensure --de-arquivo --dry-run: confere o artefato e não troca a instalação nem grava o trust.json", /ensure <motor> --de-arquivo <artefato\.tgz> --dry-run/.test(readme) && /cache do kit/.test(readme) && /trust\.json/.test(readme));
}

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
