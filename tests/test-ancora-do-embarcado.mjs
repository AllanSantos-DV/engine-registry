// test-ancora-do-embarcado.mjs — o `home` e o `extractTo` de um motor do manifest embarcado não mudam por declaração do registry.
//
// O que precisa ser verdade:
//   • motor do manifest embarcado cujo descritor (registry próprio ou comprometido) declara outro `home` ou outro `extractTo` é recusado, com o motor, o valor declarado e o embarcado na razão,
//     pelo `resolve` (portanto pelo `ensure`) e pelo `provision`, antes de qualquer rename ou apagamento: a pasta do usuário que o descritor aponta continua como estava e nada é baixado;
//   • o `doctor --fix` com ação pendente (motor ausente) num home hostil do registry não instala nem apaga nada: o motor vira ERRO e o `--fix` conta falha;
//   • o motor fora do manifest embarcado segue só com o confinamento de sempre, e o descritor igual ao embarcado (home e extractTo) segue instalando;
//   • o `leftovers` nunca lista a pasta de instalação (nem a entrada viva) como sobra, mesmo que o nome dela case com um padrão de sobra, e as sobras de verdade seguem listadas.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA, ENGINE_KIT_HOME, TEMP e TMP isolados, registry e artefatos de memória (o .tgz é real e assinado com chave de teste), o CLI roda numa cópia do kit com rede falsa, nenhum daemon.
//
//   node tests/test-ancora-do-embarcado.mjs
import "./_tmp.mjs";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ancora-"));
const ambiente = { HOME: RUN, USERPROFILE: RUN, APPDATA: join(RUN, "appdata"), LOCALAPPDATA: join(RUN, "local"), ENGINE_KIT_HOME: join(RUN, "kit-home"), TEMP: join(RUN, "tmp"), TMP: join(RUN, "tmp") };
for (const d of Object.values(ambiente).slice(2)) mkdirSync(d, { recursive: true });
Object.assign(process.env, ambiente);
delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { RUNTIME } = await import("./_daemon-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const { ensureCommand } = await import("../kit/ensure.mjs");
const { resolve, DEFAULT_REGISTRY_URL } = await import("../kit/resolve.mjs");
const { provision } = await import("../kit/provision.mjs");
const { leftovers } = await import("../kit/diagnose.mjs");
const { registry } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${String(detail).slice(0, 400)}` : ""}`); };
const foto = (dir) => { try { return readdirSync(dir, { recursive: true }).map((n) => String(n).replace(/\\/g, "/")).sort().join("|"); } catch { return null; } };
const tocar = (dir, ...nomes) => { for (const n of nomes) { mkdirSync(join(dir, n, ".."), { recursive: true }); writeFileSync(join(dir, n), "do usuário"); } };
const UUID = "0b9d1f3e-5a42-4c7e-9a10-6d2f8c3b7e55";

const real = registry({ vxk: "9.0.0" }, { extra: { vxk: { home: "~/.vxk", runtime: RUNTIME } } });
const doEmbarcado = join(RUN, ".vxk");
const comHome = (home) => { const m = structuredClone(real.manifest); m.engines[0].home = home; return m; };
const comExtractTo = (extractTo, entry) => { const m = structuredClone(real.manifest); Object.assign(m.engines[0].install, { extractTo, entry }); return m; };
const baixou = () => real.baixados.vxk ?? 0;

console.log("== ensure: home hostil do registry ==");
{
  const projetos = join(RUN, "Projetos");
  tocar(projetos, "bin/vxk.mjs", "bin/notas.txt", "docs/leia-me.txt");
  const antes = foto(projetos);
  const r = await ensureCommand("vxk", { ...real.opts, manifest: comHome(projetos) });
  check("recusa, com o motor, o home declarado e o embarcado", r.ok === false && /^vxk: /.test(r.reason) && r.reason.includes(projetos) && r.reason.includes(doEmbarcado), JSON.stringify(r));
  check("a pasta do usuário continua como estava e nada foi baixado", foto(projetos) === antes && baixou() === 0, `${foto(projetos)} baixou=${baixou()}`);
}

console.log("\n== ensure: extractTo hostil do registry ==");
{
  tocar(doEmbarcado, "app/vxk.mjs", "app/notas.txt");
  const antes = foto(doEmbarcado);
  const r = await ensureCommand("vxk", { ...real.opts, manifest: comExtractTo("app", "app/vxk.mjs") });
  check("recusa, com o motor, o extractTo declarado e o embarcado", r.ok === false && /^vxk: /.test(r.reason) && /extractTo/.test(r.reason) && /"app"|\bapp\b/.test(r.reason) && /bin/.test(r.reason), JSON.stringify(r));
  check("a pasta `app` do usuário continua como estava e nada foi baixado", foto(doEmbarcado) === antes && baixou() === 0, `${foto(doEmbarcado)} baixou=${baixou()}`);
  rmSync(join(doEmbarcado, "app"), { recursive: true, force: true });
}

console.log("\n== provision direto: o mesmo descritor recusado ==");
{
  const bom = await resolve("vxk", { manifest: real.manifest });
  check("o descritor igual ao embarcado resolve", bom.ok === true, JSON.stringify(bom));
  const projetos = join(RUN, "Outros");
  tocar(projetos, "bin/vxk.mjs", "bin/notas.txt");
  const antes = foto(projetos);
  const p1 = await provision({ ...bom.engine, homeDir: projetos }, { fetcher: real.fetcher });
  check("home hostil no provision: recusado, pasta do usuário intacta", p1.ok === false && /^vxk: /.test(p1.reason) && p1.reason.includes(projetos) && foto(projetos) === antes, JSON.stringify(p1));

  tocar(doEmbarcado, "app/vxk.mjs", "app/notas.txt");
  const antesApp = foto(doEmbarcado);
  const p2 = await provision({ ...bom.engine, install: { ...bom.engine.install, extractTo: "app", entry: "app/vxk.mjs" } }, { fetcher: real.fetcher });
  check("extractTo hostil no provision: recusado, pasta do usuário intacta", p2.ok === false && /extractTo/.test(p2.reason) && foto(doEmbarcado) === antesApp, JSON.stringify(p2));
  check("nada foi baixado", baixou() === 0, String(baixou()));
  rmSync(join(doEmbarcado, "app"), { recursive: true, force: true });
}

console.log("\n== doctor --fix: ação pendente em home hostil ==");
{
  const projetos = join(RUN, "Documentos");
  tocar(projetos, "relatorio.txt");
  const antes = foto(projetos), antesEmbarcado = foto(doEmbarcado);
  const hostil = comHome(projetos);
  const cli = await criarCliOffline(RUN, { manifest: real.manifest, artefatos: real.artefatos, extras: { [DEFAULT_REGISTRY_URL]: Buffer.from(JSON.stringify(hostil)) } });
  const diag = cli.cli("doctor", "--engine", "vxk");
  check("o diagnóstico mostra o motor em ERRO com os dois homes", diag.status === 1 && /ERRO/.test(diag.stdout) && diag.stdout.includes(projetos) && diag.stdout.includes(doEmbarcado), `${diag.status} ${diag.stdout}${diag.stderr}`);
  const fix = cli.cli("doctor", "--engine", "vxk", "--fix");
  check("--fix: exit 1 e a razão da recusa", fix.status === 1 && fix.stdout.includes(projetos) && fix.stdout.includes(doEmbarcado) && !/OK   vxk/.test(fix.stdout), `${fix.status} ${fix.stdout}${fix.stderr}`);
  check("--fix não instalou nada nem apagou nada: a pasta do usuário e o home embarcado seguem como estavam", foto(projetos) === antes && foto(doEmbarcado) === antesEmbarcado, `${foto(projetos)} | ${foto(doEmbarcado)}`);
}

console.log("\n== motor fora do embarcado e descritor igual ao embarcado seguem instalando ==");
{
  const fora = registry({ "fora-do-embarcado": "2.0.0" });
  const outraPasta = join(RUN, "Outra", "fora");
  const foraManifest = structuredClone(fora.manifest); foraManifest.engines[0].home = outraPasta;
  const a = await ensureCommand("fora-do-embarcado", { ...fora.opts, manifest: foraManifest });
  check("motor fora do embarcado, em qualquer home confinado: instala", a.ok === true && a.version === "2.0.0" && foto(join(outraPasta, "bin")) !== null, JSON.stringify(a));

  const b = await ensureCommand("vxk", { ...real.opts });
  check("motor com nome embarcado, home e extractTo iguais ao embarcado: instala", b.ok === true && b.version === "9.0.0" && foto(join(doEmbarcado, "bin"))?.includes("package.json"), JSON.stringify(b));
}

console.log("\n== leftovers: a pasta de instalação nunca é sobra ==");
{
  const home = join(RUN, "Fotos");
  const asset = "foto.tgz", nome = `${asset}.${UUID}.part`;
  const motor = (extractTo, entry) => ({ name: "fora-do-embarcado", homeDir: home, assetName: asset, install: { extractTo, entry } });
  tocar(home, `${nome}/bin/m.mjs`, `${nome}/notas.txt`);
  check("extractTo com nome de `<asset>.<uuid>.part`: a pasta de instalação não é sobra", leftovers(motor(nome, `${nome}/m.mjs`)).left.length === 0, leftovers(motor(nome, `${nome}/m.mjs`)).left.join(", "));
  check("extractTo aninhado sob uma pasta com esse nome: a pasta-mãe da instalação não é sobra", leftovers(motor(`${nome}/bin`, `${nome}/bin/m.mjs`)).left.length === 0, leftovers(motor(`${nome}/bin`, `${nome}/bin/m.mjs`)).left.join(", "));
  tocar(home, "stage-1.2.3/x", `${asset}.${UUID.replace("0b9d", "1c9d")}.part`);
  const nomes = leftovers(motor("bin", "bin/m.mjs")).left.map((p) => p.split(/[\\/]/).pop()).sort();
  check("as sobras de verdade seguem listadas (stage-<semver>, <asset>.<uuid>.part de outro nome que o da instalação)", nomes.includes("stage-1.2.3") && nomes.length === 3, nomes.join(", "));
}

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exitCode = failures ? 1 : 0;
