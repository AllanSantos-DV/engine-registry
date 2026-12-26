// test-fetch-dry-run.mjs — `engine-kit fetch <motor|app> --dry-run` mostra o que o fetch baixaria, sem baixar nem gravar nada.
//
// O que precisa ser verdade:
//   • motor: o plano traz a versão que o registry resolve (ou a de --version, ou a do pin), o nome do artefato, o tamanho (só se o descritor informa `install.size`; senão null) e o destino;
//   • app: o plano traz a versão do manifest e o nome de cada asset;
//   • nada é baixado (o fetcher nunca é chamado) nem gravado: a pasta de destino nem é criada;
//   • as recusas do fetch valem no plano: motor fora do manifest, pending-release, --version contra o pin;
//   • pelo CLI: texto `PLANO <motor>: baixaria ...` com "tamanho não informado" ou o tamanho, --json no formato do plano (state PLANO), --com-assinaturas não combina e o verbo aparece no uso, no README e no completion.
// Hermético: registry de memória (o CLI roda numa cópia do kit sem nenhum artefato na rede falsa: qualquer download seria 404), HOME e ENGINE_KIT_HOME isolados.
//
//   node tests/test-fetch-dry-run.mjs
import "./_tmp.mjs";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ft-dry-"));
const KIT_HOME = join(RUN, "kit-home");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, APPDATA: RUN, LOCALAPPDATA: RUN, ENGINE_KIT_HOME: KIT_HOME });
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const { fetchCommand } = await import("../kit/fetch.mjs");
const { pin } = await import("../kit/index.mjs");
const { registry, homeOf } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
let seq = 0;
const pasta = () => join(RUN, `dest-${++seq}`);

const reg = registry({ "dry-sem-tamanho": "2.0.0", "dry-com-tamanho": "2.0.0", "dry-fixado": "2.0.0", "dry-pendente": "2.0.0", "dry-asset-ruim": "2.0.0", "dry-asset-dispositivo": "2.0.0" });
reg.manifest.engines.find((e) => e.name === "dry-com-tamanho").install.size = 1234567;
reg.manifest.engines.find((e) => e.name === "dry-asset-ruim").install.asset = "../fora.tgz";
reg.manifest.engines.find((e) => e.name === "dry-asset-dispositivo").install.asset = "nul.tgz";
reg.manifest.engines.find((e) => e.name === "dry-pendente").status = "pending-release";
reg.manifest.apps = [{ name: "dry-app", version: "3.1.0", summary: "app", platforms: ["any"], release: { repo: "x/y", tag: "dry-app-v{version}", assets: [{ name: "dry-app-{version}.tgz", platform: "any", checksum: "{asset}.sha256" }] } }];
pin("dry-fixado", "1.5.0");
let baixou = 0;
const fetcher = async () => { baixou++; throw new Error("o dry-run não baixa"); };
const appGet = async () => { baixou++; throw new Error("o dry-run não baixa"); };
const plano = (nome, extra = {}) => { const destDir = pasta(); return fetchCommand(nome, { bundled: reg.manifest, manifest: reg.manifest, fetcher, appGet, dryRun: true, destDir, ...extra }).then((r) => ({ r, destDir })); };

console.log("== o plano do motor ==");
{
  const { r, destDir } = await plano("dry-sem-tamanho");
  const f = r.files?.[0];
  check("versão, nome do artefato e destino; tamanho null sem o campo no descritor", r.ok && r.dryRun === true && r.plan === "baixar" && r.kind === "engine" && r.version === "2.0.0" && f?.name === "dry-sem-tamanho.tgz" && f.path === join(destDir, "dry-sem-tamanho.tgz") && f.size === null, JSON.stringify(r));
  check("nada baixado e a pasta de destino nem foi criada", baixou === 0 && !existsSync(destDir), String(baixou));
  const c = (await plano("dry-com-tamanho")).r;
  check("o tamanho aparece quando o descritor o informa (install.size)", c.ok && c.files[0].size === 1234567, JSON.stringify(c));
  const v = (await plano("dry-sem-tamanho", { version: "1.0.0" })).r;
  check("--version pedida entra no plano, com o nome do artefato dessa versão", v.ok && v.version === "1.0.0", JSON.stringify(v));
  const p = (await plano("dry-fixado")).r;
  check("o pin vale como no fetch: o plano é da versão fixada", p.ok && p.version === "1.5.0", JSON.stringify(p));
  const contra = (await plano("dry-fixado", { version: "9.9.9" })).r;
  check("--version contra o pin é recusada como no fetch", contra.ok === false && /fixado em v1\.5\.0/.test(contra.reason), JSON.stringify(contra));
  const pend = (await plano("dry-pendente")).r;
  check("pending-release é recusado como no fetch", pend.ok === false && /pending-release/.test(pend.reason), JSON.stringify(pend));
  const x = (await plano("motor-que-nao-existe")).r;
  check("motor fora do manifest é recusado com o motivo", x.ok === false && /não é motor nem app/.test(x.reason), JSON.stringify(x));
}

console.log("\n== o plano do app ==");
{
  const { r, destDir } = await plano("dry-app");
  check("versão do manifest e o nome de cada asset no destino, sem tamanho", r.ok && r.dryRun && r.kind === "app" && r.version === "3.1.0" && r.files.length === 1 && r.files[0].name === "dry-app-3.1.0.tgz" && r.files[0].path === join(destDir, "dry-app-3.1.0.tgz") && r.files[0].size === null, JSON.stringify(r));
  check("nada baixado nem gravado", baixou === 0 && !existsSync(destDir));
}

console.log("\n== as recusas do fetch real valem no plano ==");
{
  const ruim = await plano("dry-asset-ruim");
  check("asset que não é nome de arquivo (../fora.tgz) é recusado no plano, sem criar a pasta", ruim.r.ok === false && /não é um nome de arquivo/.test(ruim.r.reason) && !existsSync(ruim.destDir), JSON.stringify(ruim.r));
  const disp = await plano("dry-asset-dispositivo");
  check("asset com nome de dispositivo do Windows (nul.tgz) é recusado no plano", disp.r.ok === false && /não é um nome de arquivo/.test(disp.r.reason), JSON.stringify(disp.r));
  const casa = homeOf("dry-sem-tamanho");
  const dentro = (await plano("dry-sem-tamanho", { destDir: join(casa, "sub") })).r;
  check("destino dentro do home do motor é recusado no plano, sem criar a pasta", dentro.ok === false && /dentro do home de dry-sem-tamanho/.test(dentro.reason) && !existsSync(join(casa, "sub")), JSON.stringify(dentro));
  const igual = (await plano("dry-sem-tamanho", { destDir: casa })).r;
  check("destino igual ao home do motor também", igual.ok === false && /dentro do home de dry-sem-tamanho/.test(igual.reason), JSON.stringify(igual));
  check("nada baixado", baixou === 0, String(baixou));

  const real = (nome, destDir, extra) => fetchCommand(nome, { bundled: reg.manifest, manifest: reg.manifest, fetcher: reg.fetcher, appGet, destDir, ...extra });
  const entradas = [
    ["asset inválido", "dry-asset-ruim", pasta()], ["asset de dispositivo", "dry-asset-dispositivo", pasta()],
    ["destino dentro do home", "dry-sem-tamanho", join(casa, "sub")], ["destino igual ao home", "dry-sem-tamanho", casa],
    ["versão fora de semver", "dry-sem-tamanho", pasta(), { version: "x.y" }], ["entrada válida", "dry-sem-tamanho", pasta()],
  ];
  for (const [rotulo, nome, destDir, extra] of entradas) {
    const p = await real(nome, destDir, { ...extra, dryRun: true });
    const f = await real(nome, destDir, extra);
    check(`paridade (${rotulo}): o plano e o fetch real concordam no ok e na mensagem`, p.ok === f.ok && p.reason === f.reason && (rotulo !== "entrada válida" || f.ok === true), `plano ${JSON.stringify(p)} / real ${JSON.stringify(f)}`);
  }
}

console.log("\n== as recusas de autenticidade do fetch real valem no plano ==");
{
  const variante = (mexe) => { const m = structuredClone(reg.manifest); mexe(m.engines.find((e) => e.name === "dry-sem-tamanho").install); return m; };
  const casos = [
    ["chave do registry diferente da embarcada, sem rotação", variante((i) => { i.publicKey = "ab".repeat(32); }), /chave do registry ≠ chave FIXADA/],
    ["registry sem publicKey com a chave embarcada fixada", variante((i) => { delete i.publicKey; }), /o registry não declara publicKey/],
  ];
  for (const [rotulo, manifest, esperado] of casos) {
    const p = await fetchCommand("dry-sem-tamanho", { bundled: reg.manifest, manifest, fetcher, appGet, dryRun: true, destDir: pasta() });
    const f = await fetchCommand("dry-sem-tamanho", { bundled: reg.manifest, manifest, fetcher: reg.fetcher, appGet, destDir: pasta() });
    check(`${rotulo}: o plano recusa como o fetch real`, p.ok === false && esperado.test(p.reason) && p.ok === f.ok && p.reason === f.reason, `plano ${JSON.stringify(p)} / real ${JSON.stringify(f)}`);
  }
  const casa = homeOf("dry-sem-tamanho");
  const irmao = (await plano("dry-sem-tamanho", { destDir: join(casa, "..x") })).r;
  check("pasta '..x' dentro do home não escapa da recusa de destino", irmao.ok === false && /dentro do home de dry-sem-tamanho/.test(irmao.reason), JSON.stringify(irmao));
  const fora = (await plano("dry-sem-tamanho", { destDir: join(casa, "..", "outra") })).r;
  check("pasta irmã do home (fora dele) segue permitida", fora.ok === true, JSON.stringify(fora));
}

console.log("\n== a recusa de criar o destino vale no plano ==");
{
  const arquivo = join(RUN, "arquivo-no-caminho");
  writeFileSync(arquivo, "x");
  for (const [rotulo, destDir] of [["destino que é um arquivo", arquivo], ["destino sob um arquivo", join(arquivo, "sub", "mais")]]) {
    const p = (await plano("dry-sem-tamanho", { destDir })).r;
    const f = await fetchCommand("dry-sem-tamanho", { bundled: reg.manifest, manifest: reg.manifest, fetcher: reg.fetcher, appGet, destDir });
    const recusa = `dry-sem-tamanho: não consegui criar ${destDir}`;
    check(`${rotulo}: o plano recusa como o fetch real, com a mesma causa (não consegui criar)`, p.ok === false && f.ok === false && p.reason.startsWith(recusa) && f.reason.startsWith(recusa), `plano ${JSON.stringify(p)} / real ${JSON.stringify(f)}`);
  }
  check("o plano não criou nada sob o arquivo", !existsSync(join(arquivo, "sub")));
}

console.log("\n== o app: versão e política como no fetch real ==");
{
  const ruim = await plano("dry-app", { version: "../x" });
  const real = await fetchCommand("dry-app", { bundled: reg.manifest, manifest: reg.manifest, appGet, destDir: pasta(), version: "../x" });
  check("--version que não é semver é recusada no plano e no real, com a mesma mensagem", ruim.r.ok === false && /não é semver/.test(ruim.r.reason) && ruim.r.reason === real.reason, `${JSON.stringify(ruim.r)} / ${JSON.stringify(real)}`);
  const sem = structuredClone(reg.manifest);
  sem.apps[0].release.signatureRequired = true;
  const p = await fetchCommand("dry-app", { bundled: sem, manifest: sem, appGet, dryRun: true, destDir: pasta() });
  check("app com signatureRequired e sem publicKey é recusado no plano", p.ok === false && /signatureRequired sem publicKey/.test(p.reason), JSON.stringify(p));
}

console.log("\n== pelo CLI ==");
{
  const { cli } = await criarCliOffline(RUN, { manifest: reg.manifest, artefatos: {} });
  const d = pasta();
  const t = cli("fetch", "dry-sem-tamanho", "--dry-run", "--dest", d);
  check("texto: PLANO com versão, artefato, tamanho não informado e destino; exit 0", t.status === 0 && /^PLANO dry-sem-tamanho: baixaria v2\.0\.0/.test(t.stdout) && /dry-sem-tamanho\.tgz/.test(t.stdout) && /tamanho não informado/.test(t.stdout) && t.stdout.includes(d), t.stdout + t.stderr);
  check("o CLI não criou a pasta de destino", !existsSync(d));
  const j = cli("fetch", "dry-com-tamanho", "--dry-run", "--json", "--dest", d);
  const o = (() => { try { return JSON.parse(j.stdout); } catch { return null; } })();
  check("--json: ok, state PLANO, plan baixar, versão e arquivos com o tamanho", j.status === 0 && o?.ok === true && o.state === "PLANO" && o.plan === "baixar" && o.version === "2.0.0" && o.files?.[0]?.size === 1234567 && /1234567 bytes/.test(o.detail), j.stdout + j.stderr);
  const tam = cli("fetch", "dry-com-tamanho", "--dry-run", "--dest", d);
  check("texto com tamanho informado mostra os bytes", /1234567 bytes/.test(tam.stdout), tam.stdout);
  const app = cli("fetch", "dry-app", "--dry-run", "--dest", d);
  check("app pelo CLI: PLANO com o asset", app.status === 0 && /PLANO dry-app: baixaria v3\.1\.0/.test(app.stdout) && /dry-app-3\.1\.0\.tgz/.test(app.stdout), app.stdout + app.stderr);
  const arq = join(RUN, "destino-arquivo.txt"); writeFileSync(arq, "x");
  const appRec = cli("fetch", "dry-app", "--dry-run", "--dest", arq);
  check("app: o plano recusa o destino que o fetch real não poderia criar", appRec.status === 1 && /não consegui criar/.test(appRec.stderr), appRec.stdout + appRec.stderr);
  const rec = cli("fetch", "motor-que-nao-existe", "--dry-run");
  check("recusa pelo CLI: exit 1 com o motivo", rec.status === 1 && /FALHOU motor-que-nao-existe/.test(rec.stderr), rec.stderr);
  const sig = cli("fetch", "dry-sem-tamanho", "--dry-run", "--com-assinaturas", "--dest", d);
  check("--com-assinaturas não combina com --dry-run", sig.status === 1 && /--dry-run não combina com --com-assinaturas/.test(sig.stderr) && !existsSync(d), sig.stderr);
  const lote = cli("fetch", "--instalados", "--dry-run", "--dest", d);
  check("em lote (--instalados) o plano também vale e não grava", lote.status === 0 && !existsSync(d), lote.stdout + lote.stderr);
}

console.log("\n== documentado ==");
{
  const { readFileSync } = await import("node:fs");
  const raiz = new URL("..", import.meta.url);
  const cli = readFileSync(new URL("kit/cli.mjs", raiz), "utf8"), readme = readFileSync(new URL("README.md", raiz), "utf8");
  const flags = cli.match(/^\s+fetch: \[(.*)\],?$/m)?.[1] ?? "";
  check("--dry-run está em FLAGS.fetch (o completion sai dele)", /"--dry-run"/.test(flags), flags);
  check("o USAGE descreve o fetch --dry-run", /engine-kit fetch <motor\|app> --dry-run/.test(cli));
  check("o README descreve o fetch --dry-run", /engine-kit fetch <motor\|app> --dry-run/.test(readme));
  check("o uso e o README dizem o que o plano não vê (sidecars, versão divergente e atestado Sigstore)", /não vê o que só existe depois do download/.test(cli) && /não vê o que só existe depois do download/.test(readme));
}

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
