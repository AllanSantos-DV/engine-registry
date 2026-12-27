// test-ancora-updatepath.mjs — `runtime.shutdownPath` e `runtime.updatePath` de um motor do manifest embarcado não mudam por declaração do registry, quando o embarcado já tem valor.
//
// O que precisa ser verdade:
//   • motor do manifest embarcado cujo embarcado tem o caminho e cujo descritor declara outro (outro endereço do mesmo motor, a mesma rota com outra caixa ou barra final, ou nenhum)
//     é recusado, com o motor, o campo, o valor declarado e o embarcado na razão, pelo `ensure` e pelo `resolve`: nada é baixado;
//   • embarcado sem o caminho: o descritor pode acrescentá-lo (um motor que ganha o endereço depois não é recusado por kit antigo), ainda sob a regra de caminho do servidor local;
//   • o descritor igual ao embarcado resolve e instala; o motor fora do embarcado segue só com a regra de caminho do servidor local;
//   • `healthPath` segue livre: o vox-engine já o perdeu (de `/health` para ausente) e um kit com o embarcado antigo recusaria o motor novo.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA, ENGINE_KIT_HOME, TEMP e TMP isolados, registry e artefatos de memória, sem rede e sem processo filho.
//
//   node tests/test-ancora-updatepath.mjs
import "./_tmp.mjs";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ancora-up-"));
const ambiente = { HOME: RUN, USERPROFILE: RUN, APPDATA: join(RUN, "appdata"), LOCALAPPDATA: join(RUN, "local"), ENGINE_KIT_HOME: join(RUN, "kit-home"), TEMP: join(RUN, "tmp"), TMP: join(RUN, "tmp") };
for (const d of Object.values(ambiente).slice(2)) mkdirSync(d, { recursive: true });
Object.assign(process.env, ambiente);
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { ensureCommand } = await import("../kit/ensure.mjs");
const { resolve } = await import("../kit/resolve.mjs");
const { registry } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${String(detail).slice(0, 400)}` : ""}`); };

const EMBARCADOS = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")).engines;
const GRAFO = EMBARCADOS.find((e) => e.name === "motor-de-grafo");
const VXK = EMBARCADOS.find((e) => e.name === "vxk");
const UPDATE = GRAFO.runtime.updatePath;
const SHUTDOWN = GRAFO.runtime.shutdownPath;
const com = (runtime, nome = "motor-de-grafo", home = GRAFO.home) => registry({ [nome]: "9.0.0" }, { extra: { [nome]: { home, runtime } } });
const recusa = (r, campo, valor, embarcado) => r.ok === false && r.reason.startsWith(`motor-de-grafo: runtime.${campo} `) && r.reason.includes(`"${valor}"`) && r.reason.includes(`difere do embarcado "${embarcado}"`);

console.log("== ensure e resolve: updatePath diferente do embarcado, que tem valor ==");
for (const [rotulo, valor] of [["outro endereço do mesmo motor", SHUTDOWN], ["mesma rota com outra caixa", UPDATE.toUpperCase()], ["mesma rota com barra final", `${UPDATE}/`], ["mesma rota com segmento redundante", UPDATE.replace("/server/", "/server/../server/")]]) {
  const hostil = com({ ...GRAFO.runtime, updatePath: valor });
  const r = await ensureCommand("motor-de-grafo", hostil.opts);
  check(`ensure recusa (${rotulo}), com o campo, o declarado e o embarcado`, recusa(r, "updatePath", valor, UPDATE), JSON.stringify(r));
  check(`  nada foi baixado (${rotulo})`, !hostil.baixados["motor-de-grafo"], String(hostil.baixados["motor-de-grafo"]));
  const res = await resolve("motor-de-grafo", { manifest: hostil.manifest });
  check(`resolve recusa (${rotulo}) com a mesma razão`, recusa(res, "updatePath", valor, UPDATE), JSON.stringify(res));
}

const omitido = com({ ...GRAFO.runtime, updatePath: undefined });
const o = await resolve("motor-de-grafo", { manifest: omitido.manifest });
check("updatePath omitido (o motor deixaria de ter o updater) também é recusado", recusa(o, "updatePath", "", UPDATE), JSON.stringify(o));

console.log("\n== ensure e resolve: shutdownPath diferente do embarcado, que tem valor ==");
for (const [rotulo, valor] of [["outro endereço do mesmo motor", "/admin/shutdown"], ["o endereço do updater", UPDATE], ["mesma rota com outra caixa", SHUTDOWN.toUpperCase()], ["mesma rota com barra final", `${SHUTDOWN}/`]]) {
  const hostil = com({ ...GRAFO.runtime, shutdownPath: valor });
  const r = await ensureCommand("motor-de-grafo", hostil.opts);
  check(`ensure recusa (${rotulo}), com o campo, o declarado e o embarcado`, recusa(r, "shutdownPath", valor, SHUTDOWN), JSON.stringify(r));
  check(`  nada foi baixado (${rotulo})`, !hostil.baixados["motor-de-grafo"], String(hostil.baixados["motor-de-grafo"]));
  const res = await resolve("motor-de-grafo", { manifest: hostil.manifest });
  check(`resolve recusa (${rotulo}) com a mesma razão`, recusa(res, "shutdownPath", valor, SHUTDOWN), JSON.stringify(res));
}
const semShutdown = com({ ...GRAFO.runtime, shutdownPath: undefined });
const s = await resolve("motor-de-grafo", { manifest: semShutdown.manifest });
check("shutdownPath omitido (o kit deixaria de derrubar o daemon antes do swap) também é recusado", recusa(s, "shutdownPath", "", SHUTDOWN), JSON.stringify(s));

console.log("\n== embarcado sem o caminho: o registry pode acrescentá-lo, sob a regra de caminho do servidor local ==");
{
  check("premissa: o vxk embarcado tem shutdownPath e não tem updatePath; o vox-engine não tem shutdownPath", VXK.runtime.shutdownPath && VXK.runtime.updatePath === undefined && EMBARCADOS.find((e) => e.name === "vox-engine").runtime.shutdownPath === undefined);
  const com_ = (runtime) => com({ ...VXK.runtime, ...runtime }, "vxk", VXK.home);
  const a = com_({ updatePath: "/api/update" });
  const ra = await resolve("vxk", { manifest: a.manifest });
  check("updatePath acrescentado a motor embarcado sem updater resolve", ra.ok === true && ra.engine.runtime.updatePath === "/api/update", JSON.stringify(ra));
  const rb = await ensureCommand("vxk", a.opts);
  check("  e o ensure instala", rb.ok === true && rb.version === "9.0.0", JSON.stringify(rb));
  const ruim = com_({ updatePath: "//outro-host/update" });
  const rc = await resolve("vxk", { manifest: ruim.manifest });
  check("  mas o que muda de host segue recusado pela regra de caminho do servidor", rc.ok === false && /runtime\.updatePath "\/\/outro-host\/update" não é caminho do servidor local/.test(rc.reason), JSON.stringify(rc));

  const semCaminho = EMBARCADOS.find((e) => e.name === "vox-engine");
  const d = com({ ...semCaminho.runtime, shutdownPath: "/shutdown" }, semCaminho.name, semCaminho.home);
  const rd = await resolve(semCaminho.name, { manifest: d.manifest });
  check(`shutdownPath acrescentado a ${semCaminho.name}, embarcado sem o caminho, resolve`, rd.ok === true && rd.engine.runtime.shutdownPath === "/shutdown", JSON.stringify(rd));
  const re = await ensureCommand(semCaminho.name, d.opts);
  check("  e o ensure instala", re.ok === true && re.version === "9.0.0", JSON.stringify(re));
  const f = com({ ...semCaminho.runtime, shutdownPath: "//outro-host/shutdown" }, semCaminho.name, semCaminho.home);
  const rf = await resolve(semCaminho.name, { manifest: f.manifest });
  check("  mas o que muda de host segue recusado pela regra de caminho do servidor", rf.ok === false && /runtime\.shutdownPath "\/\/outro-host\/shutdown" não é caminho do servidor local/.test(rf.reason), JSON.stringify(rf));
}

console.log("\n== descritor igual ao embarcado e motor fora do embarcado seguem instalando ==");
{
  const igual = com(GRAFO.runtime);
  const b = await ensureCommand("motor-de-grafo", igual.opts);
  check("nome embarcado com o shutdownPath e o updatePath do embarcado: instala", b.ok === true && b.version === "9.0.0", JSON.stringify(b));
  const fora = registry({ "fora-do-embarcado": "2.0.0" }, { extra: { "fora-do-embarcado": { runtime: { ...GRAFO.runtime, updatePath: SHUTDOWN, shutdownPath: UPDATE } } } });
  const c = await ensureCommand("fora-do-embarcado", fora.opts);
  check("fora do embarcado, caminhos de servidor local: instala", c.ok === true && c.version === "2.0.0", JSON.stringify(c));
  const ruim = registry({ "fora-do-embarcado": "2.0.0" }, { extra: { "fora-do-embarcado": { runtime: { ...GRAFO.runtime, updatePath: "//outro-host/update" } } } });
  const d = await resolve("fora-do-embarcado", { manifest: ruim.manifest });
  check("fora do embarcado, updatePath que muda de host segue recusado pela regra de caminho do servidor", d.ok === false && /runtime\.updatePath "\/\/outro-host\/update" não é caminho do servidor local/.test(d.reason), JSON.stringify(d));
}

console.log("\n== healthPath não é ancorado ==");
{
  const livre = com({ ...GRAFO.runtime, healthPath: "/saude" });
  const r = await resolve("motor-de-grafo", { manifest: livre.manifest });
  check("healthPath diferente do embarcado resolve", r.ok === true && r.engine.runtime.healthPath === "/saude", JSON.stringify(r));
  const sem = com({ ...GRAFO.runtime, healthPath: undefined });
  const q = await resolve("motor-de-grafo", { manifest: sem.manifest });
  check("healthPath ausente (como o vox-engine, que o perdeu) também resolve", q.ok === true && q.engine.runtime.healthPath === undefined, JSON.stringify(q));
}

rmSync(RUN, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exitCode = failures ? 1 : 0;
