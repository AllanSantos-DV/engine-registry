// test-import-de-pasta.mjs — `engine-kit import <documento> --de-pasta <espelho>`: a restauração offline em lote, a partir da pasta do `fetch --de-export <documento> --com-assinaturas --dest <pasta>`.
//
// O que precisa ser verdade:
//   • cada motor do documento é instalado do artefato e dos sidecars da pasta, na versão registrada, com sha256 e Ed25519 como no ensure, sem rede (o descritor é o do manifest embarcado) e com o pin refixado;
//   • o nome do asset sai do template com a versão do documento, não com a do manifest: documento de versão antiga lê o arquivo dessa versão;
//   • a política do import é a de sempre (rebaixar exige --permitir-rebaixar) e um motor recusado não impede os outros;
//   • motor atestado é recusado como no `ensure --de-arquivo`; assinatura de outra chave e chave diferente da gravada no trust.json são recusadas com mensagem clara; arquivo ausente na pasta é ABORT;
//   • pasta inexistente falha alto, mesmo com os motores em dia; o arquivo ausente de um motor em dia não é lido;
//   • --dry-run confere os arquivos da pasta e mostra o plano, sem instalar nem gravar o trust.json;
//   • sem --de-pasta o import segue como era (artefato pela rede); o CLI valida a pasta e o uso e o README documentam a flag.
// Hermético: registry de memória, o .tgz é real e assinado, HOME, ENGINE_KIT_HOME e LOCALAPPDATA isolados, o CLI roda numa cópia do kit sem artefatos na rede, nenhum daemon.
//
//   node tests/test-import-de-pasta.mjs
import "./_tmp.mjs";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "imp-pasta-"));
const KIT_HOME = join(RUN, "kit-home"), LOCAL = join(RUN, "local");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: KIT_HOME, LOCALAPPDATA: LOCAL });
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const { importCommand } = await import("../kit/export-import.mjs");
const { generateKeyPairHex, signBlob } = await import("../kit/index.mjs");
const { pinOf } = await import("../kit/trust.mjs");
const { registry, instalado, preinstalar } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const ler = (f) => { try { return readFileSync(f, "utf8"); } catch { return null; } };
const trust = () => ler(join(KIT_HOME, "trust.json"));
const sobras = () => readdirSync(tmpdir()).filter((n) => n.startsWith("engine-kit-conferir-"));
/** Todos os arquivos (não pastas) sob `d`. */
const arquivos = (d) => existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(join(d, e.name)) : [join(d, e.name)])) : [];
const rede = { chamadas: 0 };
const redeAntes = globalThis.fetch;
globalThis.fetch = async () => { rede.chamadas++; throw new Error("sem rede no teste"); };

let seq = 0;
const nova = () => { const d = join(RUN, `espelho-${++seq}`); mkdirSync(d, { recursive: true }); return d; };
/** O que o `fetch --com-assinaturas` grava: o artefato e os dois sidecars, com o nome do asset. */
const espelhar = (pasta, asset, { tgz, sha256, sig }) => {
  if (tgz) { writeFileSync(join(pasta, asset), tgz); }
  if (sha256) { writeFileSync(join(pasta, `${asset}.sha256`), sha256); }
  if (sig) { writeFileSync(join(pasta, `${asset}.sig`), sig); }
};
const documento = (engines) => { const f = join(RUN, `doc-${++seq}.json`); writeFileSync(f, JSON.stringify({ formato: 1, kit: "0.2.19", engines })); return f; };
const porNome = (r, n) => r.engines?.find(([m]) => m === n)?.[1];
const comVersaoNoAsset = (manifest, nome) => { const e = manifest.engines.find((x) => x.name === nome); e.install.asset = `${nome}-{version}.tgz`; };

console.log("== restaura do espelho, sem rede ==");
{
  const reg = registry({ "pas-a": "2.0.0", "pas-b": "2.0.0", "pas-velho": "2.0.0" });
  const antigo = registry({ "pas-velho": "1.0.0" });
  comVersaoNoAsset(reg.manifest, "pas-velho");
  const pasta = nova();
  espelhar(pasta, "pas-a.tgz", reg.artefatos["pas-a"]);
  espelhar(pasta, "pas-b.tgz", reg.artefatos["pas-b"]);
  espelhar(pasta, "pas-velho-1.0.0.tgz", antigo.artefatos["pas-velho"]);
  const doc = documento([{ name: "pas-a", version: "2.0.0" }, { name: "pas-b", version: "2.0.0", pin: "2.0.0" }, { name: "pas-velho", version: "1.0.0" }]);
  const r = await importCommand(doc, { dePasta: pasta, bundled: reg.manifest });
  check("instala cada motor do documento da pasta, assinatura conferida", r.ok === true && ["pas-a", "pas-b", "pas-velho"].every((n) => porNome(r, n)?.ok && porNome(r, n).signed === true), JSON.stringify(r));
  check("as versões instaladas são as do documento, inclusive a antiga (asset com a versão pedida no nome)", instalado("pas-a") === "2.0.0" && instalado("pas-b") === "2.0.0" && instalado("pas-velho") === "1.0.0", `${instalado("pas-a")} ${instalado("pas-b")} ${instalado("pas-velho")}`);
  check("o pin do documento foi refixado e o resto não", pinOf("pas-b") === "2.0.0" && porNome(r, "pas-b").pinned === "2.0.0" && pinOf("pas-a") === undefined);
  check("nada saiu da rede (nem o descritor) e nada baixado ficou: o descritor é o do manifest embarcado", rede.chamadas === 0 && reg.baixados["pas-a"] === undefined, String(rede.chamadas));
  check("a primeira instalação gravou a chave no trust.json como qualquer instalação", trust() !== null && /pas-a/.test(trust()));
  rmSync(join(KIT_HOME, "trust.json"), { force: true });

  const velhoPasta = nova();
  espelhar(velhoPasta, "pas-velho-2.0.0.tgz", reg.artefatos["pas-velho"]);
  preinstalar("pas-velho", "0.9.0");
  const errado = await importCommand(documento([{ name: "pas-velho", version: "1.0.0" }]), { dePasta: velhoPasta, bundled: reg.manifest, permitirRebaixar: true });
  check("só há o arquivo da versão atual: o documento pede a 1.0.0, o asset dela falta na pasta e o motor fica como estava", errado.ok === false && porNome(errado, "pas-velho")?.ok === false && instalado("pas-velho") === "0.9.0", JSON.stringify(errado));
}

console.log("\n== a política do import continua a mesma ==");
{
  const reg = registry({ "pol-novo": "2.0.0", "pol-ruim": "2.0.0", "pol-nao": "2.0.0" });
  const pasta = nova();
  espelhar(pasta, "pol-novo.tgz", reg.artefatos["pol-novo"]);
  espelhar(pasta, "pol-nao.tgz", reg.artefatos["pol-nao"]);
  preinstalar("pol-nao", "3.0.0");
  const doc = documento([{ name: "pol-ruim", version: "2.0.0" }, { name: "pol-novo", version: "2.0.0" }, { name: "pol-nao", version: "2.0.0" }]);
  const r = await importCommand(doc, { dePasta: pasta, bundled: reg.manifest });
  check("arquivo ausente na pasta: ABORT desse motor, sem instalar, e o seguinte é instalado", r.ok === false && porNome(r, "pol-ruim")?.ok === false && /inacessível|ENOENT/.test(porNome(r, "pol-ruim").reason) && instalado("pol-ruim") === null && porNome(r, "pol-novo")?.ok === true && instalado("pol-novo") === "2.0.0", JSON.stringify(r));
  check("rebaixar (v2.0.0 sobre a v3.0.0 instalada) segue exigindo --permitir-rebaixar", porNome(r, "pol-nao")?.ok === false && /--permitir-rebaixar/.test(porNome(r, "pol-nao").reason) && instalado("pol-nao") === "3.0.0", JSON.stringify(porNome(r, "pol-nao")));
  const liberado = await importCommand(documento([{ name: "pol-nao", version: "2.0.0" }]), { dePasta: pasta, bundled: reg.manifest, permitirRebaixar: true });
  check("com --permitir-rebaixar o arquivo da pasta rebaixa", liberado.ok === true && instalado("pol-nao") === "2.0.0", JSON.stringify(liberado));
  rmSync(join(KIT_HOME, "trust.json"), { force: true });
}

console.log("\n== recusas: motor atestado e chaves ==");
{
  const reg = registry({ "rec-atestado": "2.0.0", "rec-outra": "2.0.0", "rec-gravada": "2.0.0" });
  const pasta = nova();
  for (const n of ["rec-atestado", "rec-gravada"]) { espelhar(pasta, `${n}.tgz`, reg.artefatos[n]); }
  const outra = reg.artefatos["rec-outra"];
  espelhar(pasta, "rec-outra.tgz", { ...outra, sig: signBlob(outra.tgz, generateKeyPairHex().privateKeyHex) });
  const comPolitica = structuredClone(reg.manifest);
  comPolitica.engines.find((e) => e.name === "rec-atestado").install.attestation = { repositorio: "dono/repo", workflow: "atestar.yml", refs: ["refs/heads/main"] };
  writeFileSync(join(KIT_HOME, "trust.json"), JSON.stringify({ "rec-gravada": { publicKey: generateKeyPairHex().publicKeyHex } }));
  const gravada = JSON.stringify(JSON.parse(trust())["rec-gravada"]);
  const doc = documento([{ name: "rec-atestado", version: "2.0.0" }, { name: "rec-outra", version: "2.0.0" }, { name: "rec-gravada", version: "2.0.0" }]);
  const r = await importCommand(doc, { dePasta: pasta, bundled: comPolitica });
  check("motor atestado: a mesma recusa do ensure --de-arquivo, sem instalar", porNome(r, "rec-atestado")?.ok === false && /motor atestado não instala de arquivo/.test(porNome(r, "rec-atestado").reason) && /API do GitHub/.test(porNome(r, "rec-atestado").reason) && instalado("rec-atestado") === null, JSON.stringify(porNome(r, "rec-atestado")));
  check("assinatura de outra chave que a embarcada: recusada, com o motor e a causa na mensagem", porNome(r, "rec-outra")?.ok === false && /^rec-outra: .*(assinatura|signature|Ed25519)/i.test(porNome(r, "rec-outra").reason) && instalado("rec-outra") === null, JSON.stringify(porNome(r, "rec-outra")));
  check("chave diferente da gravada no trust.json: ABORT claro e a chave gravada fica como estava", porNome(r, "rec-gravada")?.ok === false && /^rec-gravada: a chave pública MUDOU/.test(porNome(r, "rec-gravada").reason) && instalado("rec-gravada") === null && JSON.stringify(JSON.parse(trust())["rec-gravada"]) === gravada, JSON.stringify(porNome(r, "rec-gravada")));
  check("o exit do lote é de falha e a rede ficou fora", r.ok === false && rede.chamadas === 0);
  rmSync(join(KIT_HOME, "trust.json"), { force: true });
}

console.log("\n== --dry-run confere a pasta e não instala ==");
{
  const reg = registry({ "dry-a": "2.0.0", "dry-b": "2.0.0", "dry-ruim": "2.0.0" });
  const pasta = nova();
  espelhar(pasta, "dry-a.tgz", reg.artefatos["dry-a"]);
  espelhar(pasta, "dry-b.tgz", reg.artefatos["dry-b"]);
  const ruim = reg.artefatos["dry-ruim"], adulterado = Buffer.from(ruim.tgz); adulterado[adulterado.length - 1] ^= 0xff;
  espelhar(pasta, "dry-ruim.tgz", { ...ruim, tgz: adulterado });
  preinstalar("dry-b", "1.0.0");
  const doc = documento([{ name: "dry-a", version: "2.0.0", pin: "2.0.0" }, { name: "dry-b", version: "2.0.0" }, { name: "dry-ruim", version: "2.0.0" }]);
  const r = await importCommand(doc, { dePasta: pasta, bundled: reg.manifest, dryRun: true });
  check("plano de cada motor, com o artefato conferido (e o pin do documento no plano)", r.dryRun === true && porNome(r, "dry-a")?.plan === "instalar-e-fixar" && porNome(r, "dry-a").conferido === true && porNome(r, "dry-b")?.plan === "atualizar" && porNome(r, "dry-b").conferido === true, JSON.stringify(r));
  check("o artefato adulterado da pasta é recusado no plano", porNome(r, "dry-ruim")?.ok === false && /SHA256 mismatch/.test(porNome(r, "dry-ruim").reason) && r.ok === false, JSON.stringify(porNome(r, "dry-ruim")));
  check("nada instalado, nenhum pin, trust.json intocado e sem sobras", instalado("dry-a") === null && instalado("dry-b") === "1.0.0" && pinOf("dry-a") === undefined && trust() === null && sobras().length === 0 && arquivos(LOCAL).length === 0 && rede.chamadas === 0, `${trust()} ${sobras()} ${arquivos(LOCAL)}`);
}

console.log("\n== a pasta pedida tem de existir; arquivo ausente num motor em dia não é lido ==");
{
  const reg = registry({ "exi-em-dia": "1.3.0" });
  preinstalar("exi-em-dia", "1.3.0");
  const doc = documento([{ name: "exi-em-dia", version: "1.3.0" }]);
  const sumida = join(RUN, "nao-existe");
  for (const dryRun of [true, false]) {
    const r = await importCommand(doc, { dePasta: sumida, bundled: reg.manifest, dryRun });
    check(`${dryRun ? "dry-run" : "real"}: pasta inexistente falha com o caminho, mesmo com o motor em dia`, r.ok === false && !r.engines && /^--de-pasta: .*nao-existe não existe$/.test(r.reason), JSON.stringify(r));
  }
  const vazia = nova();
  const real = await importCommand(doc, { dePasta: vazia, bundled: reg.manifest }), dry = await importCommand(doc, { dePasta: vazia, bundled: reg.manifest, dryRun: true });
  check("pasta existente sem o arquivo do motor em dia: reusa sem lê-lo, no plano e na execução", real.ok === true && porNome(real, "exi-em-dia")?.reused === true && dry.ok === true && porNome(dry, "exi-em-dia")?.plan === "reusar" && porNome(dry, "exi-em-dia")?.conferido === false, JSON.stringify([real, dry]));
}

console.log("\n== sem --de-pasta o import é o de antes ==");
{
  const reg = registry({ "ant-a": "2.0.0" });
  const r = await importCommand(documento([{ name: "ant-a", version: "2.0.0" }]), reg.opts);
  check("instala pelo fetcher da rede, como sempre", r.ok === true && porNome(r, "ant-a")?.ok && reg.baixados["ant-a"] > 0 && instalado("ant-a") === "2.0.0", JSON.stringify(r));
  const sem = await importCommand(documento([{ name: "ant-a", version: "2.0.0" }]), { ...reg.opts, dryRun: true });
  check("o dry-run sem a flag não traz `conferido`", sem.ok && !("conferido" in porNome(sem, "ant-a")), JSON.stringify(sem));
  rmSync(join(KIT_HOME, "trust.json"), { force: true });
}
globalThis.fetch = redeAntes;

console.log("\n== pelo CLI ==");
{
  const reg = registry({ "cli-a": "2.0.0", "cli-b": "2.0.0" });
  const pasta = nova();
  espelhar(pasta, "cli-a.tgz", reg.artefatos["cli-a"]);
  espelhar(pasta, "cli-b.tgz", reg.artefatos["cli-b"]);
  const doc = documento([{ name: "cli-a", version: "2.0.0" }, { name: "cli-b", version: "2.0.0", pin: "2.0.0" }]);
  const { cli } = await criarCliOffline(RUN, { manifest: reg.manifest, artefatos: {}, kitHome: KIT_HOME });
  const json = (r) => { try { return JSON.parse(r.stdout); } catch { return null; } };
  const plano = cli("import", doc, "--de-pasta", pasta, "--dry-run");
  check("--dry-run: PLANO de cada motor com o artefato conferido, exit 0", plano.status === 0 && /^PLANO cli-a: instalaria v2\.0\.0; artefato local conferido/m.test(plano.stdout) && /^PLANO cli-b: instalaria v2\.0\.0 e fixaria; artefato local conferido/m.test(plano.stdout), plano.stdout + plano.stderr);
  check("o dry-run não instalou", instalado("cli-a") === null && trust() === null);
  const sem = cli("import", doc);
  check("(controle) sem --de-pasta o artefato é buscado na rede, que o teste não tem: falha", sem.status === 1 && instalado("cli-a") === null, sem.stdout + sem.stderr);
  const t = cli("import", doc, "--de-pasta", pasta);
  check("restaura da pasta sem a rede: OK de cada motor, pin refixado, exit 0", t.status === 0 && /^OK cli-a v2\.0\.0 \(instalado\)/m.test(t.stdout) && /^OK cli-b v2\.0\.0 \(instalado\); fixado em v2\.0\.0/m.test(t.stdout) && instalado("cli-a") === "2.0.0" && instalado("cli-b") === "2.0.0", t.stdout + t.stderr);
  check("o log não diz que baixa", !/baixando/.test(t.stdout + t.stderr));
  const j = json(cli("import", doc, "--de-pasta", pasta, "--json"));
  check("--json: { ok, engines } com os motores reusados", j?.ok === true && j.engines?.map((e) => `${e.name}:${e.state}`).join() === "cli-a:OK,cli-b:OK", JSON.stringify(j));
  const faltando = documento([{ name: "cli-a", version: "2.0.0" }, { name: "cli-ausente", version: "2.0.0" }]);
  const f = cli("import", faltando, "--de-pasta", pasta);
  check("motor recusado: FALHOU com o motivo e exit 1", f.status === 1 && /FALHOU cli-ausente/.test(f.stderr), f.stdout + f.stderr);
  const sumiu = cli("import", doc, "--de-pasta", join(RUN, "nao-existe"));
  check("pasta inexistente: exit 1 com o caminho", sumiu.status === 1 && /--de-pasta: .*nao-existe não existe/.test(sumiu.stderr), sumiu.stderr);
  const semValor = cli("import", doc, "--de-pasta");
  check("--de-pasta sem valor: recusado", semValor.status === 1 && /--de-pasta precisa de um valor/.test(semValor.stderr), semValor.stderr);
  const emEnsure = cli("ensure", "cli-a", "--de-pasta", pasta);
  check("--de-pasta só vale para o import", emEnsure.status === 1 && /--de-pasta não vale para `ensure`/.test(emEnsure.stderr), emEnsure.stderr);
  const uso = cli("--help").stdout;
  check("o uso documenta a flag", /import <arquivo\|-> \[--de-pasta <espelho>\]/.test(uso) && /--de-pasta restaura sem rede/.test(uso));
  check("o completion oferece a flag no import", /--de-pasta/.test(cli("completion", "bash").stdout));
}

console.log("\n== README ==");
{
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  check("README documenta import --de-pasta: pasta do fetch --de-export --com-assinaturas, sem rede, motor atestado recusado", /import <arquivo\|-> \[--de-pasta <espelho>\]/.test(readme) && /engine-kit import ambiente\.json --de-pasta espelho/.test(readme) && /--de-pasta <espelho>`[^\n]*Motor atestado é recusado/.test(readme));
}

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
