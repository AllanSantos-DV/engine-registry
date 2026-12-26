// test-doctor-janela-sobras.mjs — entre listar as sobras e apagá-las, o que voltou a estar em uso não é apagado.
//
// O diagnóstico lista as sobras e o `--fix` as apaga depois (`limparSobras`). Nesse intervalo um `provision` pode tomar o `provision.lock` e recriar o mesmo `stage-<semver>`, um `fetch` pode
// reescrever o cache de conferência, e o pid de um `.old-<pid>` pode voltar a viver. As duas fases rodam em sequência, com a mudança feita entre elas: sem concorrência real.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA, ENGINE_KIT_HOME, TEMP e TMP numa pasta dentro do repo (TEMP dentro do HOME); nada é baixado.
//
//   node tests/test-doctor-janela-sobras.mjs
import "./_tmp.mjs";
import { existsSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HOME = fileURLToPath(new URL("../.probe.tmp/janela-sobras", import.meta.url));
rmSync(HOME, { recursive: true, force: true });
const ambiente = { HOME, USERPROFILE: HOME, APPDATA: join(HOME, "appdata"), LOCALAPPDATA: join(HOME, "local"), ENGINE_KIT_HOME: join(HOME, "kit-home"), TEMP: join(HOME, "tmp"), TMP: join(HOME, "tmp") };
for (const d of Object.values(ambiente).slice(2)) mkdirSync(d, { recursive: true });
Object.assign(process.env, ambiente);

const { diagnoseEngines, planoDoFix, limparSobras, verifyRoot } = await import("../kit/diagnose.mjs");
const { LOCK_STALE_MS } = await import("../kit/provision.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const silencio = () => {};

const home = join(HOME, ".vxk"), lock = join(home, "provision.lock");
mkdirSync(join(home, "bin"), { recursive: true });
writeFileSync(join(home, "bin", "vxk-mcp.mjs"), "");

const diagnostico = async () => {
  const r = await diagnoseEngines({ only: "vxk", local: true });
  if (!r.ok) throw new Error(r.reason);
  return r.rows;
};
const plantar = (p) => { mkdirSync(p, { recursive: true }); writeFileSync(join(p, "x"), "emuso"); };
const velho = (p) => { const t = new Date(Date.now() - 2 * LOCK_STALE_MS); utimesSync(p, t, t); };

const stage = join(home, "stage-1.2.3");

plantar(stage);
let rows = await diagnostico();
check("o diagnóstico lista o stage sem lock", planoDoFix(rows).sobras.includes(stage));
check("sem mudança no intervalo, a sobra é apagada", limparSobras(rows, planoDoFix(rows).sobras, silencio) === 0 && !existsSync(stage));

plantar(stage);
rows = await diagnostico();
const plano = planoDoFix(rows);
writeFileSync(lock, String(process.pid));
plantar(stage);
check("um provision toma o lock e recria o mesmo stage-<semver> depois da listagem: o stage em uso fica", limparSobras(rows, plano.sobras, silencio) === 0 && existsSync(join(stage, "x")));
check("o lock fica", existsSync(lock));

writeFileSync(lock, "{}");
velho(lock);
check("lock vencido (dono sumiu): a mesma sobra é apagada", limparSobras(rows, plano.sobras, silencio) === 0 && !existsSync(stage));
rmSync(lock, { force: true });

const oldVivo = join(home, `bin.old-${process.pid}`);
plantar(oldVivo);
const [antigo] = rows;
check("pid do .old- que voltou a viver depois da listagem: a pasta fica", limparSobras([{ ...antigo, left: [oldVivo] }], [oldVivo], silencio) === 0 && existsSync(join(oldVivo, "x")));
rmSync(oldVivo, { recursive: true, force: true });

const verify = join(verifyRoot(), "asset.tgz");
mkdirSync(verifyRoot(), { recursive: true });
writeFileSync(verify, "x");
velho(verify);
rows = await diagnostico();
const planoVerify = planoDoFix(rows);
check("o cache de conferência velho entra no plano", planoVerify.sobras.includes(verify));
const agora = new Date();
utimesSync(verify, agora, agora);
check("um fetch reescreve o cache depois da listagem: ele fica", limparSobras(rows, planoVerify.sobras, silencio) === 0 && existsSync(verify));
velho(verify);
check("cache velho de novo: é apagado", limparSobras(rows, planoVerify.sobras, silencio) === 0 && !existsSync(verify));

const mensagens = [];
plantar(stage);
rows = await diagnostico();
writeFileSync(lock, String(process.pid));
limparSobras(rows, [stage], (m) => mensagens.push(m));
check("o que foi mantido aparece no relato", mensagens.some((m) => m.includes(stage) && /mantido/.test(m)), mensagens.join(" | "));

rmSync(HOME, { recursive: true, force: true });
console.log(failures ? `\n== ${failures} FALHA(S) ==` : "\n== TUDO VERDE ==");
process.exitCode = failures ? 1 : 0;
