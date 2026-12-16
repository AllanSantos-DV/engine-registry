// test-list-quarentena.mjs — `engine-kit list` mostra a quarentena que o `info`, o `doctor` e o `ensure --dry-run` já mostram.
//
// O que precisa ser verdade:
//   • no --json o motor cuja versão oferecida o histórico marca como volta traz `quarantined: [versão]`; os outros motores não ganham a chave;
//   • no texto só a linha do motor em quarentena ganha a marca curta, no fim; as outras linhas ficam como eram;
//   • sem histórico de volta, o texto e o --json saem exatamente como antes (mesmas linhas, mesmas chaves);
//   • volta de OUTRA versão que a oferecida não conta, e motor fixado não é quarentena (o pin manda, como no doctor e no ensure);
//   • o `listCommand` em processo (MCP, export, `ensure --instalados`) não ganha o campo.
// Hermético: HOME e ENGINE_KIT_HOME isolados, registry e downloads de memória, o CLI roda numa cópia do kit, sem rede.
//
//   node tests/test-list-quarentena.mjs
import "./_tmp.mjs";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ee-lquar-"));
const KIT_HOME = join(RUN, "kit-home-cli");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: KIT_HOME, ENGINE_KIT_NO_AUTO_UPDATE: "1" });
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const { listCommand } = await import("../kit/ensure.mjs");
const { recordSwap } = await import("../kit/trust.mjs");
const { pin } = await import("../kit/index.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const json = (r) => { try { return JSON.parse(r.stdout); } catch { return null; } };

const { preinstalar, registry } = await criarRegistroFalso(RUN);
const NOMES = ["lq-ruim", "lq-limpo", "lq-outra", "lq-fixado", "lq-ausente"];
const r = registry(Object.fromEntries(NOMES.map((n) => [n, "2.0.0"])));
const { cli } = await criarCliOffline(RUN, { manifest: r.manifest, artefatos: r.artefatos });
for (const n of NOMES.slice(0, 4)) { preinstalar(n, "1.0.0"); }

const linhaDe = (n, estado) => `  ok   ${n.padEnd(10)}  v${"2.0.0".padEnd(8)}   ${estado}`;
const esperadoSemQuarentena = NOMES.map((n) => linhaDe(n, n === "lq-ausente" ? "não instalado" : "instalado v1.0.0"));
const linhasDe = (t) => t.stdout.replace(/\r?\n$/, "").split(/\r?\n/);
const CHAVES = "installed,kind,name,pin,platforms,selfManaged,supported,version";
const chaves = (e) => Object.keys(e).sort().join();

console.log("== sem histórico de volta: a saída é a de antes ==");
{
  const t = cli("list"), j = json(cli("list", "--json"));
  check("o texto lista os mesmos motores nas mesmas colunas, sem marca", t.status === 0 && JSON.stringify(linhasDe(t)) === JSON.stringify(esperadoSemQuarentena), JSON.stringify(linhasDe(t)));
  check("o --json traz as chaves de antes em todos os motores, sem `quarantined`", (j?.engines ?? []).length === 5 && j.engines.every((e) => chaves(e) === CHAVES), JSON.stringify(j?.engines?.[0]));
}

console.log("\n== com a volta gravada ==");
recordSwap("lq-ruim", "2.0.0", "1.0.0", "rollback");
recordSwap("lq-outra", "1.9.0", "1.0.0", "rollback");
recordSwap("lq-fixado", "2.0.0", "1.0.0", "rollback");
pin("lq-fixado", "1.0.0");
{
  const j = json(cli("list", "--json")), por = Object.fromEntries((j?.engines ?? []).map((e) => [e.name, e]));
  check("o --json traz `quarantined` com a versão oferecida no motor que não subiu", JSON.stringify(por["lq-ruim"]?.quarantined) === JSON.stringify(["2.0.0"]), JSON.stringify(por["lq-ruim"]));
  check("o resto do motor em quarentena é o de sempre", chaves(por["lq-ruim"] ?? {}) === `${CHAVES},quarantined`.split(",").sort().join() && por["lq-ruim"].installed === "1.0.0" && por["lq-ruim"].pin === null, JSON.stringify(por["lq-ruim"]));
  check("os outros motores não ganham a chave", ["lq-limpo", "lq-ausente"].every((n) => chaves(por[n] ?? {}) === CHAVES), JSON.stringify(j?.engines));
  check("volta de OUTRA versão que a oferecida não conta", chaves(por["lq-outra"] ?? {}) === CHAVES, JSON.stringify(por["lq-outra"]));
  check("motor fixado não é quarentena: o pin manda, como no doctor", chaves(por["lq-fixado"] ?? {}) === CHAVES && por["lq-fixado"].pin === "1.0.0", JSON.stringify(por["lq-fixado"]));
}
{
  const t = cli("list"), linhas = linhasDe(t);
  const esperado = esperadoSemQuarentena.map((l, i) => (NOMES[i] === "lq-ruim" ? `${l}  (v2.0.0 em quarentena)` : l));
  check("no texto só a linha do motor em quarentena ganha a marca, no fim", t.status === 0 && JSON.stringify(linhas) === JSON.stringify(esperado), JSON.stringify(linhas));
}

console.log("\n== o resto não muda ==");
{
  const l = listCommand({ bundled: r.manifest });
  check("o listCommand em processo não ganha o campo (o MCP e o export seguem iguais)", l.ok && l.engines.every((e) => chaves(e) === CHAVES.replace(",pin", "")), JSON.stringify(l.engines[0]));
}

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
