// test-ancora-updatepath.mjs — o `runtime.updatePath` de um motor do manifest embarcado não muda por declaração do registry.
//
// O que precisa ser verdade:
//   • motor do manifest embarcado cujo descritor declara outro `updatePath` (outro endereço do mesmo motor, a mesma rota com outra caixa ou barra final, ou um que o embarcado não tem)
//     é recusado, com o motor, o campo, o valor declarado e o embarcado na razão, pelo `ensure` e pelo `resolve`: nada é baixado;
//   • o descritor igual ao embarcado resolve e instala; o motor fora do embarcado segue só com a regra de caminho do servidor local;
//   • `shutdownPath` e `healthPath` seguem livres: já mudaram em motor publicado (vxk, mcp-gateway, vox-engine), e um kit com o embarcado antigo recusaria o motor novo.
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

const GRAFO = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")).engines.find((e) => e.name === "motor-de-grafo");
const EMBARCADO = GRAFO.runtime.updatePath;
const SHUTDOWN = GRAFO.runtime.shutdownPath;
const com = (runtime, nome = "motor-de-grafo", home = GRAFO.home) => registry({ [nome]: "9.0.0" }, { extra: { [nome]: { home, runtime } } });
const recusa = (r, valor) => r.ok === false && /^motor-de-grafo: runtime\.updatePath /.test(r.reason) && r.reason.includes(`"${valor}"`) && r.reason.includes(`"${EMBARCADO}"`);

console.log("== ensure e resolve: updatePath diferente do embarcado ==");
for (const [rotulo, valor] of [["outro endereço do mesmo motor", SHUTDOWN], ["mesma rota com outra caixa", EMBARCADO.toUpperCase()], ["mesma rota com barra final", `${EMBARCADO}/`], ["mesma rota com segmento redundante", EMBARCADO.replace("/server/", "/server/../server/")]]) {
  const hostil = com({ ...GRAFO.runtime, updatePath: valor });
  const r = await ensureCommand("motor-de-grafo", hostil.opts);
  check(`ensure recusa (${rotulo}), com o campo, o declarado e o embarcado`, recusa(r, valor), JSON.stringify(r));
  check(`  nada foi baixado (${rotulo})`, !hostil.baixados["motor-de-grafo"], String(hostil.baixados["motor-de-grafo"]));
  const res = await resolve("motor-de-grafo", { manifest: hostil.manifest });
  check(`resolve recusa (${rotulo}) com a mesma razão`, recusa(res, valor), JSON.stringify(res));
}

const omitido = com({ ...GRAFO.runtime, updatePath: undefined });
const o = await resolve("motor-de-grafo", { manifest: omitido.manifest });
check("updatePath omitido (o motor deixaria de ter o updater) também é recusado", o.ok === false && /runtime\.updatePath ""/.test(o.reason) && o.reason.includes(`"${EMBARCADO}"`), JSON.stringify(o));

const acrescentado = com({ ...GRAFO.runtime, updatePath: SHUTDOWN }, "vxk", "~/.vxk");
const a = await resolve("vxk", { manifest: acrescentado.manifest });
check("motor embarcado sem updatePath não ganha um por declaração do registry", a.ok === false && /runtime\.updatePath "/.test(a.reason) && /difere do embarcado ""/.test(a.reason), JSON.stringify(a));

console.log("\n== descritor igual ao embarcado e motor fora do embarcado seguem instalando ==");
{
  const igual = com(GRAFO.runtime);
  const b = await ensureCommand("motor-de-grafo", igual.opts);
  check("nome embarcado com o updatePath do embarcado: instala", b.ok === true && b.version === "9.0.0", JSON.stringify(b));
  const fora = registry({ "fora-do-embarcado": "2.0.0" }, { extra: { "fora-do-embarcado": { runtime: { ...GRAFO.runtime, updatePath: SHUTDOWN } } } });
  const c = await ensureCommand("fora-do-embarcado", fora.opts);
  check("fora do embarcado, updatePath de servidor local: instala", c.ok === true && c.version === "2.0.0", JSON.stringify(c));
  const ruim = registry({ "fora-do-embarcado": "2.0.0" }, { extra: { "fora-do-embarcado": { runtime: { ...GRAFO.runtime, updatePath: "//outro-host/update" } } } });
  const d = await resolve("fora-do-embarcado", { manifest: ruim.manifest });
  check("fora do embarcado, updatePath que muda de host segue recusado pela regra de caminho do servidor", d.ok === false && /runtime\.updatePath "\/\/outro-host\/update" não é caminho do servidor local/.test(d.reason), JSON.stringify(d));
}

console.log("\n== shutdownPath e healthPath não são ancorados ==");
{
  const livre = com({ ...GRAFO.runtime, shutdownPath: "/admin/shutdown", healthPath: "/saude" });
  const r = await resolve("motor-de-grafo", { manifest: livre.manifest });
  check("shutdownPath e healthPath diferentes do embarcado resolvem", r.ok === true && r.engine.runtime.shutdownPath === "/admin/shutdown" && r.engine.runtime.healthPath === "/saude", JSON.stringify(r));
}

rmSync(RUN, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exitCode = failures ? 1 : 0;
