// test-carencia-release.mjs — ENGINE_KIT_UPDATE_DELAY_HORAS: a atualização automática espera a release completar N horas antes de trocar a instalada.
//
// O que precisa ser verdade:
//   • sem a variável (ou 0) nada muda e a API do GitHub não é consultada;
//   • release mais nova que N horas: o ensure e o plano dele mantêm a instalada, com `available` e o motivo dizendo até quando; passada a carência, atualiza;
//   • sem a data da release, mantém e diz por quê; sem nada instalado, com --version ou com pin, instala como hoje; valor inválido é erro explícito;
//   • doctor, doctor --fix --dry-run e doctor --fix decidem o mesmo que o ensure; o reparo na carência reinstala a instalada.
// Hermético: casa isolada, registry e downloads de memória, API do GitHub falsa (globalThis.fetch), o CLI roda numa cópia do kit sem rede.
//
//   node tests/test-carencia-release.mjs
import "./_tmp.mjs";
import "./_casa-isolada.mjs";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

Object.assign(process.env, { ENGINE_KIT_NO_NOTIFY: "1" });
delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
delete process.env.ENGINE_KIT_UPDATE_DELAY_HORAS;
const RUN = mkdtempSync(join(tmpdir(), "ee-carencia-"));
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const { ensureCommand, planoEm } = await import("../kit/ensure.mjs");
const { diagnoseEngines, planoDoFix } = await import("../kit/diagnose.mjs");
const { FILES_MANIFEST, hashTree } = await import("../kit/provision.mjs");
const { registry, preinstalar, homeOf, instalado } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };
const horasAtras = (h) => new Date(Date.now() - h * 3_600_000).toISOString();
const api = (n, v = "1.1.0") => `https://api.github.com/repos/x/y/releases/tags/${n}-v${v}`;

const motores = ["novo", "velho", "sem-data", "vazio", "pedido", "fixado", "invalido", "doutor", "reparo", "cli-novo", "local", "mcp", "mcp-de", "mcp-velho", "mcp-recente"];
const reg = registry(Object.fromEntries(motores.map((n) => [n, "1.1.0"]))), antigo = registry(Object.fromEntries(motores.map((n) => [n, "1.0.0"])));
const publicadas = { [api("novo")]: horasAtras(1), [api("velho")]: horasAtras(48), [api("vazio")]: horasAtras(1), [api("doutor")]: horasAtras(1), [api("reparo")]: horasAtras(1), [api("cli-novo")]: horasAtras(1), [api("local")]: horasAtras(48), [api("mcp-velho")]: horasAtras(48), [api("mcp-recente")]: horasAtras(1) };
const consultas = [];
globalThis.fetch = async (url) => {
  consultas.push(String(url));
  return String(url) in publicadas ? new Response(JSON.stringify({ published_at: publicadas[String(url)] })) : new Response("nao encontrado", { status: 404 });
};
for (const n of motores.filter((m) => m !== "vazio")) preinstalar(n, "1.0.0");
const ensure = (n, o = {}) => ensureCommand(n, { ...reg.opts, ...o });

console.log("\n== sem a variável: como hoje ==");
{
  const r = await ensure("novo", { dryRun: true });
  process.env.ENGINE_KIT_UPDATE_DELAY_HORAS = "0";
  const z = await ensure("novo", { dryRun: true });
  check("o plano é atualizar, sem variável e com 0", r.plan === "atualizar" && z.plan === "atualizar", JSON.stringify([r, z]));
  check("a API do GitHub não é consultada", consultas.length === 0, consultas.join());
}

process.env.ENGINE_KIT_UPDATE_DELAY_HORAS = "24";
console.log("\n== release publicada há 1 h, carência de 24 h ==");
{
  const p = await ensure("novo", { dryRun: true });
  const ate = new Date(Date.parse(publicadas[api("novo")]) + 24 * 3_600_000).toISOString();
  check("o plano mantém a v1.0.0 com available e o motivo até quando", p.ok && p.plan === "manter" && p.version === "1.0.0" && p.available === "1.1.0" && String(p.reason).includes(ate), JSON.stringify(p));
  check("o texto do plano traz o motivo", String(planoEm(p)).includes(ate), planoEm(p));
  const r = await ensure("novo");
  check("o ensure mantém a instalada sem baixar", r.ok && r.reused && r.version === "1.0.0" && r.available === "1.1.0" && String(r.reason).includes(ate) && instalado("novo") === "1.0.0" && !reg.baixados.novo, JSON.stringify(r));
  check("a data vem da cópia em disco depois da primeira consulta", consultas.filter((u) => u === api("novo")).length === 1, consultas.join());
}

console.log("\n== carência vencida, sem data, sem instalado ==");
{
  const v = await ensure("velho");
  check("publicada há 48 h: atualiza para v1.1.0", v.ok && v.version === "1.1.0" && instalado("velho") === "1.1.0", JSON.stringify(v));
  const s = await ensure("sem-data");
  check("sem a data da release mantém e diz por quê", s.ok && s.version === "1.0.0" && s.available === "1.1.0" && /HTTP 404/.test(s.reason) && instalado("sem-data") === "1.0.0", JSON.stringify(s));
  const antes = consultas.length, n = await ensure("vazio");
  check("sem nada instalado instala a v1.1.0 sem consultar", n.ok && n.version === "1.1.0" && instalado("vazio") === "1.1.0" && consultas.length === antes, JSON.stringify(n));
}

console.log("\n== versão pedida, pin, valor inválido ==");
{
  const antes = consultas.length;
  const p = await ensure("pedido", { version: "1.1.0" });
  check("--version instala sem carência", p.ok && p.version === "1.1.0" && consultas.length === antes, JSON.stringify(p));
  const { setPin } = await import("../kit/trust.mjs");
  setPin("fixado", "1.0.0");
  const f = await ensure("fixado", { dryRun: true });
  check("motor fixado não consulta a data", f.ok && f.pinned === "1.0.0" && !f.reason && consultas.length === antes, JSON.stringify(f));
  for (const ruim of ["abc", "-1", "1h"]) {
    process.env.ENGINE_KIT_UPDATE_DELAY_HORAS = ruim;
    const r = await ensure("invalido"), d = await diagnoseEngines({ local: true, manifest: reg.manifest });
    check(`"${ruim}" é erro explícito no ensure e no doctor, sem instalar`, r.ok === false && /ENGINE_KIT_UPDATE_DELAY_HORAS/.test(r.reason) && d.ok === false && /ENGINE_KIT_UPDATE_DELAY_HORAS/.test(d.reason) && instalado("invalido") === "1.0.0", JSON.stringify([r, d.reason]));
  }
  process.env.ENGINE_KIT_UPDATE_DELAY_HORAS = "24";
}

console.log("\n== o doctor decide o mesmo que o ensure ==");
{
  const bin = join(homeOf("reparo"), "bin");
  writeFileSync(join(bin, FILES_MANIFEST), JSON.stringify(hashTree(bin)));
  writeFileSync(join(bin, "reparo.mjs"), "alterado");
  const antes = consultas.length, l = await diagnoseEngines({ only: "local", local: true, manifest: reg.manifest });
  const s = planoDoFix(l.rows).motores[0];
  check("o doctor local não vai à rede: sem a data em disco, mantém e diz que não consultou", consultas.length === antes && s?.acao === "pular" && /não consultado/.test(s.motivo), JSON.stringify([s, consultas.slice(antes)]));
  await ensure("doutor", { dryRun: true });
  const d = await diagnoseEngines({ only: "doutor", local: true, manifest: reg.manifest });
  const m = planoDoFix(d.rows).motores[0];
  check("o plano do --fix pula o motor em carência, sem falha", m?.acao === "pular" && !m.falha && /até \d{4}-/.test(m.motivo), JSON.stringify(m));
  const a = await diagnoseEngines({ only: "reparo", local: true, verify: true, manifest: reg.manifest });
  const r = planoDoFix(a.rows).motores[0];
  check("o reparo na carência reinstala a instalada", r?.acao === "reparar" && r.versao === "1.0.0", JSON.stringify(r));
}

console.log("\n== MCP: engine_plan não consulta o GitHub ==");
{
  const { handleMessage } = await import("../kit/mcp.mjs");
  const plano = async (args) => {
    const r = await handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "engine_plan", arguments: args } }, reg.opts);
    return json(r.result?.content?.[0]?.text);
  };
  const plugin = join(RUN, "plugin.json");
  writeFileSync(plugin, JSON.stringify({ engines: { "mcp-de": ">=1.1.0" } }));
  for (const [rotulo, args] of [["de um motor", { engine: "mcp" }], ["de um manifesto", { de: plugin }]]) {
    const antes = consultas.length, p = await plano(args);
    check(`o plano ${rotulo} usa só a data em disco: sem ela, não vai à rede`, consultas.length === antes, consultas.slice(antes).join());
    check(`o plano ${rotulo} mantém a instalada`, (p?.plan ?? p?.engines?.[0]?.acao) === (args.de ? "mantido" : "manter"), JSON.stringify(p));
  }
  const github = () => consultas.filter((u) => u.startsWith("https://api.github.com/")).length, semData = github();
  const semRegistry = globalThis.fetch;
  const conferir = async (manifest) => {
    globalThis.fetch = async (url, o) => (String(url).endsWith("/main/manifest.json") ? new Response(JSON.stringify(reg.manifest)) : semRegistry(url, o));
    const r = await handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "engine_check", arguments: { manifest, rede: true } } }, reg.opts);
    globalThis.fetch = semRegistry;
    return json(r.result?.content?.[0]?.text);
  };
  const c = await conferir(plugin);
  check("engine_check com rede compara com o registry sem consultar a data da release", github() === semData && c?.engines?.[0]?.registry === "1.1.0", JSON.stringify([c, consultas.slice(-3)]));
  const ressalva = /ensure --de instala, se nada segurar a instalada/;
  check("sem a data da release em disco, o engine_check ressalva o ensure --de", ressalva.test(c?.engines?.[0]?.detail), c?.engines?.[0]?.detail);
  for (const n of ["mcp-velho", "mcp-recente"]) await ensure(n, { dryRun: true });
  const antes = consultas.length, v = await plano({ engine: "mcp-velho" }), r = await plano({ engine: "mcp-recente" });
  check("com a data em disco vencida o plano é atualizar, sem ir à rede", v?.plan === "atualizar" && consultas.length === antes, JSON.stringify([v, consultas.slice(antes)]));
  check("com a data em disco recente o plano mantém, com o motivo até quando", r?.plan === "manter" && r.available === "1.1.0" && /até \d{4}-/.test(r.reason) && consultas.length === antes, JSON.stringify([r, consultas.slice(antes)]));
  const detalhe = async (n) => {
    const arquivo = join(RUN, `plugin-${n}.json`);
    writeFileSync(arquivo, JSON.stringify({ engines: { [n]: ">=1.1.0" } }));
    return (await conferir(arquivo))?.engines?.[0]?.detail;
  };
  const [recente, vencida] = [await detalhe("mcp-recente"), await detalhe("mcp-velho")];
  check("release datada dentro da carência: o engine_check ressalva o ensure --de", ressalva.test(recente), recente);
  check("carência vencida: o engine_check promete o ensure --de sem ressalva", /ensure --de instala$/.test(vencida), vencida);
  process.env.ENGINE_KIT_NO_AUTO_UPDATE = "1";
  const desligado = await detalhe("mcp-velho");
  delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
  check("com o auto-update desligado, o engine_check ressalva o ensure --de", ressalva.test(desligado), desligado);
  preinstalar("mcp-velho", "1.2.0");
  const nova = join(RUN, "plugin-nova.json");
  writeFileSync(nova, JSON.stringify({ engines: { "mcp-velho": "=1.1.0" } }));
  const acima = (await conferir(nova))?.engines?.[0]?.detail;
  check("com a instalada mais nova que a do registry, o engine_check ressalva o ensure --de e diz por quê", ressalva.test(acima) && /versão instalada mais nova/.test(acima), acima);
}

console.log("\n== CLI: doctor --fix ==");
{
  const pasta = join(RUN, "cli");
  mkdirSync(pasta);
  const base = `https://github.com/x/y/releases/download/cli-novo-v1.0.0/cli-novo.tgz`, a = antigo.artefatos["cli-novo"];
  const extras = { [base]: a.tgz, [`${base}.sha256`]: a.sha256, [`${base}.sig`]: a.sig, [api("cli-novo")]: Buffer.from(JSON.stringify({ published_at: horasAtras(1) })) };
  const { cli } = await criarCliOffline(pasta, { manifest: reg.manifest, artefatos: reg.artefatos, extras, env: { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_NO_AUTO_UPDATE: "0", ENGINE_KIT_NO_NOTIFY: "1", LOCALAPPDATA: pasta, ENGINE_KIT_UPDATE_DELAY_HORAS: "24" } });
  const plano = json(cli("doctor", "--fix", "--dry-run", "--json", "--engine", "cli-novo").stdout);
  check("doctor --fix --dry-run diz pular até quando", plano?.motores?.[0]?.acao === "pular" && /até \d{4}-/.test(plano.motores[0].motivo), JSON.stringify(plano));
  const f = cli("doctor", "--fix", "--engine", "cli-novo");
  check("doctor --fix pula, sai 0 e mantém a v1.0.0", f.status === 0 && /PULADO cli-novo/.test(f.stdout) && instalado("cli-novo") === "1.0.0", f.stdout + f.stderr);
  const e = cli("ensure", "cli-novo");
  check("ensure avisa a versão nova com o motivo da carência, sem sugerir a outra variável", e.status === 0 && /v1\.1\.0 disponível; .*até \d{4}-/.test(e.stdout) && !/NO_AUTO_UPDATE|rode sem ele/.test(e.stdout), e.stdout + e.stderr);
}

process.exitCode = failures ? 1 : 0;
console.log(failures ? `\n${failures} FALHA(s)` : "\nTudo OK");
