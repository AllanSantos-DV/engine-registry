// test-versions.mjs — `engine-kit versions <motor|app>` e a tool MCP `engine_versions` listam as versões que o kit conhece de um motor.
//
// O que precisa ser verdade:
//   • o registry só expõe a versão atual de cada motor: ela vem marcada `registry`, com a release; o texto e o `nota` dizem isso, nada é inventado;
//   • a versão instalada e a do pin entram na lista com a marca delas (`installed`, `pinned`), mesmo quando diferem da atual; a mesma versão junta as marcas numa linha só;
//   • do mais novo para o mais velho; só lê: sem rede, sem gravar histórico nem trocar versão; motor fora do manifest é recusado com o motivo;
//   • pelo CLI: o nome é obrigatório, `--json` vale, flag alheia é recusada e o verbo aparece no uso; a tool MCP aceita só `engine`.
// Hermético: registry de memória, HOME e ENGINE_KIT_HOME isolados, nenhum daemon.
//
//   node tests/test-versions.mjs
import "./_tmp.mjs";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ee-versions-"));
const KIT_HOME = join(RUN, "kit-home");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: KIT_HOME, ENGINE_KIT_NO_AUTO_UPDATE: "1" });
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { versionsCommand } = await import("../kit/inspect.mjs");
const { handleMessage } = await import("../kit/mcp.mjs");
const { pin } = await import("../kit/index.mjs");
const { preinstalar, registry } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };

const reg = registry({ "ver-ausente": "2.0.0", "ver-velho": "2.0.0", "ver-fixado": "2.0.0", "ver-em-dia": "2.0.0" });
reg.manifest.apps = [{ name: "ver-app", version: "3.1.0", summary: "app", platforms: ["any"], release: { repo: "x/y", tag: "ver-app-v{version}", assets: [] } }];
preinstalar("ver-velho", "1.0.0");
preinstalar("ver-fixado", "1.5.0");
pin("ver-fixado", "1.5.0");
preinstalar("ver-em-dia", "2.0.0");
const opts = { bundled: reg.manifest };

const redeAntes = globalThis.fetch;
let usouRede = 0;
globalThis.fetch = async () => { usouRede++; throw new Error("sem rede no teste"); };

console.log("== o que o versions lista ==");
{
  const a = await versionsCommand("ver-ausente", opts);
  check("não instalado: só a versão do registry, com a release da tag", a.ok && a.versions.length === 1 && a.versions[0].version === "2.0.0" && a.versions[0].registry === true && a.versions[0].installed === false && a.versions[0].pinned === false && a.versions[0].release === "https://github.com/x/y/releases/tag/ver-ausente-v2.0.0", JSON.stringify(a));
  check("a nota diz que o registry expõe só a versão atual", /só a versão atual/.test(a.nota), a.nota);
  const v = await versionsCommand("ver-velho", opts);
  check("instalado e velho: a instalada entra à parte, a mais nova primeiro", v.ok && v.versions.map((x) => x.version).join() === "2.0.0,1.0.0" && v.versions[0].registry && !v.versions[0].installed && v.versions[1].installed && !v.versions[1].registry && v.versions[1].release.endsWith("ver-velho-v1.0.0"), JSON.stringify(v));
  const f = await versionsCommand("ver-fixado", opts);
  check("fixado e instalado na mesma versão: uma linha com as duas marcas", f.ok && f.versions.length === 2 && f.versions[1].version === "1.5.0" && f.versions[1].installed && f.versions[1].pinned, JSON.stringify(f));
  const d = await versionsCommand("ver-em-dia", opts);
  check("em dia: uma linha com registry e instalada", d.ok && d.versions.length === 1 && d.versions[0].registry && d.versions[0].installed, JSON.stringify(d));
  const p = await versionsCommand("ver-app", opts);
  check("app: a versão do manifest e o pin, sem versão instalada", p.ok && p.kind === "app" && p.versions.length === 1 && p.versions[0].version === "3.1.0" && p.versions[0].installed === false && p.versions[0].release === "https://github.com/x/y/releases/tag/ver-app-v3.1.0", JSON.stringify(p));
  const x = await versionsCommand("motor-que-nao-existe", opts);
  check("motor fora do manifest: ok:false com o motivo", x.ok === false && /não está no manifest/.test(x.reason), JSON.stringify(x));
}

console.log("\n== só lê ==");
{
  check("nenhuma chamada de rede", usouRede === 0, String(usouRede));
  check("nenhum histórico gravado", !existsSync(join(KIT_HOME, "history.jsonl")));
}
globalThis.fetch = redeAntes;

console.log("\n== pelo CLI ==");
{
  const cli = (...a) => spawnSync(process.execPath, ["kit/cli.mjs", ...a], { cwd: new URL("..", import.meta.url), env: process.env, encoding: "utf8", windowsHide: true });
  const j = cli("versions", "vxk", "--json");
  const o = (() => { try { return JSON.parse(j.stdout); } catch { return null; } })();
  check("versions vxk --json: ok e a versão do manifest embarcado marcada como registry", j.status === 0 && o?.ok === true && o.name === "vxk" && o.versions.some((x) => x.registry && /^\d+\.\d+\.\d+$/.test(x.version)), j.stdout + j.stderr);
  const t = cli("versions", "vxk");
  check("em texto: a versão, a marca registry e a nota", t.status === 0 && /vxk/.test(t.stdout) && /\bregistry\b/.test(t.stdout) && /só a versão atual/.test(t.stdout), t.stdout + t.stderr);
  const sem = cli("versions");
  check("sem o nome do motor: uso e exit 1", sem.status === 1 && /engine-kit versions <motor\|app>/.test(sem.stderr), sem.stderr.slice(0, 120));
  const ruim = cli("versions", "vxk", "--registry-url", "http://x");
  check("flag que o verbo não tem é recusada", ruim.status === 1 && /--registry-url não vale/.test(ruim.stderr), ruim.stderr);
  const desc = cli("versions", "motor-que-nao-existe");
  check("motor desconhecido: exit 1 com o motivo", desc.status === 1 && /não está no manifest/.test(desc.stderr), desc.stderr);
}

console.log("\n== pela tool MCP ==");
{
  const chama = (args) => handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "engine_versions", arguments: args } }, opts);
  const tools = (await handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" })).result.tools;
  const t = tools.find((x) => x.name === "engine_versions");
  check("engine_versions está no tools/list e pede só o motor", t?.inputSchema.required.join() === "engine" && Object.keys(t.inputSchema.properties).join() === "engine");
  const r = await chama({ engine: "ver-velho" });
  const j = JSON.parse(r.result.content[0].text);
  check("devolve o mesmo resultado do verbo", r.result.isError === false && j.ok && j.versions.map((x) => x.version).join() === "2.0.0,1.0.0", r.result.content[0].text);
  const e = await chama({ engine: "motor-que-nao-existe" });
  check("motor desconhecido volta com isError:true", e.result.isError === true && /não está no manifest/.test(e.result.content[0].text));
  const s = await chama({});
  check("sem engine: argumento obrigatório ausente", s.result.isError === true && /engine/.test(s.result.content[0].text));
}

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
