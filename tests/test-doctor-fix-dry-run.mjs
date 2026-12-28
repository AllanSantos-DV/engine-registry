// test-doctor-fix-dry-run.mjs — `engine-kit doctor --fix --dry-run` diz o que o --fix faria, sem tocar em nada; a tool MCP engine_doctor ganha `plano`.
//
// O que precisa ser verdade:
//   • o plano de cada motor é a decisão do --fix: ausente = instalar, velho = atualizar, ADULTERADO = reparar, versão em quarentena = pular,
//     DESATUALIZADO com ENGINE_KIT_NO_AUTO_UPDATE = pular; OK, self-managed e os demais sem ação ficam de fora;
//   • as sobras de instalação interrompida e o cache de conferência vencido são LISTADOS e continuam no disco;
//   • nada é instalado, baixado, apagado, derrubado nem religado: o disco não muda, só o manifest do registry é pedido e o daemon vivo segue o mesmo processo;
//   • o --fix de verdade, depois, faz o que o plano disse (mesmas sobras, mesmos motores);
//   • exit 0 sem ação, 1 com ação ou erro; `--json` devolve { sobras, motores }; --dry-run sem --fix é recusado em voz alta; `--json --fix` sem --dry-run segue recusado;
//   • no MCP, engine_doctor com `plano:true` devolve { ok, engines, plano } sem rede e sem gravar; sem `plano` a saída não muda.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA e ENGINE_KIT_HOME isolados, registry e downloads de memória (o .tgz é real), daemon falso em 127.0.0.1.
//
//   node tests/test-doctor-fix-dry-run.mjs
import "./_tmp.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const RUN = mkdtempSync(join(tmpdir(), "ee-dfdr-"));
const KIT_HOME = join(RUN, "kit-home");
const LOCAL = join(RUN, "local");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, APPDATA: join(RUN, "appdata"), ENGINE_KIT_HOME: KIT_HOME, LOCALAPPDATA: LOCAL });
delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const { RUNTIME, SOBE } = await import("./_daemon-falso.mjs");
const { hashTree, FILES_MANIFEST } = await import("../kit/provision.mjs");
const { recordSwap } = await import("../kit/trust.mjs");
const { DEFAULT_REGISTRY_URL } = await import("../kit/resolve.mjs");
const diagnose = await import("../kit/diagnose.mjs");
const { handleMessage } = await import("../kit/mcp.mjs");
const { homeOf, registry, preinstalar } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };

const reg = registry(
  { "f-novo": "1.1.0", "f-velho": "1.1.0", "f-adulterado": "1.0.0", "f-quar": "1.1.0", "f-ok": "1.0.0", "f-proprio": "1.1.0" },
  { extra: { "f-velho": { kind: "daemon", runtime: RUNTIME } } },
);
reg.manifest.engines.find((e) => e.name === "f-proprio").status = "self-managed";

preinstalar("f-velho", "1.0.0");
const entradaVelho = join(homeOf("f-velho"), "bin", "f-velho.mjs");
writeFileSync(entradaVelho, SOBE);
preinstalar("f-adulterado", "1.0.0");
{
  const bin = join(homeOf("f-adulterado"), "bin");
  writeFileSync(join(bin, FILES_MANIFEST), JSON.stringify(hashTree(bin)));
  writeFileSync(join(bin, "f-adulterado.mjs"), "adulterado");
}
preinstalar("f-quar", "1.0.0");
recordSwap("f-quar", "1.1.0", "1.0.0", "rollback");
preinstalar("f-ok", "1.0.0");

// Pid que nenhum sistema atribui: o Windows ignora os 2 bits baixos, e um pid baixo fixo pode cair num processo vivo.
const sobras = [join(homeOf("f-velho"), "stage-1.1.0"), join(homeOf("f-velho"), "bin.old-999999999"), join(homeOf("f-velho"), "f-velho.tgz.0b9d1f3e-5a42-4c7e-9a10-6d2f8c3b7e55.part")];
mkdirSync(sobras[0], { recursive: true }); writeFileSync(join(sobras[0], "x"), "");
mkdirSync(sobras[1], { recursive: true }); writeFileSync(join(sobras[1], "x"), "");
writeFileSync(sobras[2], "x");
const verifyRoot = join(LOCAL, "engine-kit", "verify");
const cacheVelho = join(verifyRoot, "f-velho-0.0.1"), cacheFresco = join(verifyRoot, "f-velho-9.9.9");
mkdirSync(cacheVelho, { recursive: true }); writeFileSync(join(cacheVelho, ".sha256"), "x");
mkdirSync(cacheFresco, { recursive: true }); writeFileSync(join(cacheFresco, ".sha256"), "x");
const passado = new Date(Date.now() - 10 * 60 * 1000);
utimesSync(join(cacheVelho, ".sha256"), passado, passado);
utimesSync(cacheVelho, passado, passado);
const apagaveis = [...sobras, cacheVelho];

const anuncio = join(homeOf("f-velho"), "run", "daemon.json");
const daemon = spawn(process.execPath, [entradaVelho], { stdio: "ignore", windowsHide: true });
process.on("exit", () => { try { process.kill(daemon.pid); } catch { /* já saiu */ } });
for (let i = 0; i < 100 && !existsSync(anuncio); i++) { await new Promise((r) => setTimeout(r, 50)); }
const pidVelho = JSON.parse(readFileSync(anuncio, "utf8")).pid;
const vivo = async () => { try { return (await fetch(`http://127.0.0.1:${JSON.parse(readFileSync(anuncio, "utf8")).port}/health`)).status === 200; } catch { return false; } };
const textoDoAnuncio = readFileSync(anuncio, "utf8");

const arvore = (dir) => {
  const o = [];
  const anda = (d) => { for (const n of readdirSync(d).sort()) { const p = join(d, n), s = statSync(p); if (s.isDirectory()) { o.push(`${p}/`); anda(p); } else { o.push(`${p}:${s.size}:${s.mtimeMs}`); } } };
  if (existsSync(dir)) { anda(dir); }
  return o;
};
const lido = (f) => (existsSync(f) ? readFileSync(f, "utf8") : null);
const foto = () => JSON.stringify([arvore(join(RUN, "homes")), arvore(LOCAL), readdirSync(KIT_HOME).filter((n) => !/^manifest/.test(n)).sort(), lido(join(KIT_HOME, "trust.json")), lido(join(KIT_HOME, "history.jsonl"))]);

const LOG_FETCH = join(RUN, "fetch.log");
const REGISTRA = join(RUN, "registra-fetch.mjs");
writeFileSync(REGISTRA, [
  'import { appendFileSync } from "node:fs";',
  "let atual = globalThis.fetch;",
  `Object.defineProperty(globalThis, "fetch", { configurable: true, get: () => async (u, i) => { appendFileSync(${JSON.stringify(LOG_FETCH)}, String(u) + "\\n"); return atual(u, i); }, set: (v) => { atual = v; } });`,
].join("\n"));
const urlsPedidas = () => (existsSync(LOG_FETCH) ? readFileSync(LOG_FETCH, "utf8").split("\n").filter(Boolean) : []);
const envBase = { ENGINE_KIT_NO_AUTO_UPDATE: "0", LOOPBACK_REAL: "1", LOCALAPPDATA: LOCAL, NODE_OPTIONS: `--import ${pathToFileURL(REGISTRA).href}` };
const { cli } = await criarCliOffline(RUN, { manifest: reg.manifest, artefatos: reg.artefatos, kitHome: KIT_HOME, env: envBase });
const antes = foto();

console.log("== o plano em texto ==");
{
  const r = cli("doctor", "--fix", "--dry-run", "--verify");
  const t = r.stdout;
  check("exit 1: há ação no plano", r.status === 1, `exit=${r.status} ${r.stderr}`);
  check("ausente: PLANO instalaria", /^PLANO f-novo: instalaria/m.test(t), t);
  check("velho: PLANO atualizaria, com de → para", /^PLANO f-velho: atualizaria .*v1\.0\.0 → v1\.1\.0/m.test(t), t);
  check("ADULTERADO (--verify): PLANO repararia", /^PLANO f-adulterado: repararia/m.test(t), t);
  check("versão em quarentena: PLANO pularia, dizendo a quarentena", /^PLANO f-quar: pularia.*em quarentena/m.test(t), t);
  check("motor OK e self-managed ficam fora do plano", !/^PLANO f-ok/m.test(t) && !/^PLANO f-proprio/m.test(t), t);
  check("cada sobra e o cache vencido são listados", apagaveis.every((p) => t.includes(p)), t);
  check("o cache fresco não é listado", !t.includes(cacheFresco), t);
  check("diz que nada foi alterado", /nada foi alterado|nada é (instalado|alterado)/.test(t), t);
  check("o disco não mudou: sobras, cache, homes, trust e histórico iguais", foto() === antes);
  check("as sobras e o cache vencido continuam lá", apagaveis.every((p) => existsSync(p)));
  const urls = urlsPedidas();
  check("só o manifest do registry foi pedido: nenhum artefato baixado", urls.length > 0 && urls.filter((u) => !u.startsWith("http://127.0.0.1:")).every((u) => u === DEFAULT_REGISTRY_URL) && !urls.some((u) => /releases\/download/.test(u)), urls.join(" | "));
  check("o daemon vivo é o mesmo processo e o anúncio não mudou (nada derrubado nem religado)", await vivo() && process.kill(pidVelho, 0) && readFileSync(anuncio, "utf8") === textoDoAnuncio && !existsSync(join(homeOf("f-velho"), "run", "boot.log")));
}

console.log("\n== --json ==");
{
  const r = cli("doctor", "--fix", "--dry-run", "--verify", "--json");
  const p = json(r.stdout);
  check("stdout é só o JSON do plano, exit 1", r.status === 1 && p !== null && Array.isArray(p.sobras) && Array.isArray(p.motores), r.stdout + r.stderr);
  const por = Object.fromEntries((p?.motores ?? []).map((m) => [m.name, m]));
  check("motores: instalar, atualizar, reparar e pular, cada um com o motivo", por["f-novo"]?.acao === "instalar" && por["f-velho"]?.acao === "atualizar" && por["f-adulterado"]?.acao === "reparar" && por["f-quar"]?.acao === "pular" && (p?.motores ?? []).every((m) => typeof m.motivo === "string" && m.motivo), JSON.stringify(p?.motores));
  check("só quem pede ação entra (4 motores)", p?.motores.length === 4, JSON.stringify(p?.motores.map((m) => m.name)));
  check("sobras: as três do provision e o cache vencido, e só elas", JSON.stringify([...(p?.sobras ?? [])].sort()) === JSON.stringify([...apagaveis].sort()), JSON.stringify(p?.sobras));
  check("o --json também não tocou em nada", foto() === antes && apagaveis.every((p2) => existsSync(p2)));
}

console.log("\n== sem ação e só-pular saem com exit 0 ==");
{
  const { cli: cliLimpo } = await criarCliOffline(RUN, { manifest: reg.manifest, artefatos: reg.artefatos, kitHome: KIT_HOME, env: { ...envBase, LOCALAPPDATA: join(RUN, "local-vazio") } });
  const ok = cliLimpo("doctor", "--fix", "--dry-run", "--engine", "f-ok");
  check("motor conciliado: exit 0 e a frase de que não há nada a fazer", ok.status === 0 && /nada a fazer/.test(ok.stdout) && !/^PLANO/m.test(ok.stdout), `exit=${ok.status} ${ok.stdout}${ok.stderr}`);
  const okJson = cliLimpo("doctor", "--fix", "--dry-run", "--engine", "f-ok", "--json");
  check("--json sem ação: { sobras: [], motores: [] }, exit 0", okJson.status === 0 && JSON.stringify(json(okJson.stdout)) === JSON.stringify({ sobras: [], motores: [] }), okJson.stdout + okJson.stderr);
  const quar = cliLimpo("doctor", "--fix", "--dry-run", "--engine", "f-quar");
  check("só pular (quarentena): o --fix não faria nada e o exit é 0, como o --fix de verdade", quar.status === 0 && /^PLANO f-quar: pularia/m.test(quar.stdout), `exit=${quar.status} ${quar.stdout}${quar.stderr}`);
  const erro = cliLimpo("doctor", "--fix", "--dry-run", "--engine", "motor-que-nao-existe");
  check("motor fora do manifest: FALHOU em voz alta e exit 1", erro.status === 1 && /FALHOU: .*não existe no manifest/.test(erro.stderr), erro.stdout + erro.stderr);
}

console.log("\n== ENGINE_KIT_NO_AUTO_UPDATE: o desatualizado é pulado, o resto segue ==");
{
  const { cli: cliSem } = await criarCliOffline(RUN, { manifest: reg.manifest, artefatos: reg.artefatos, kitHome: KIT_HOME, env: { ...envBase, ENGINE_KIT_NO_AUTO_UPDATE: "1" } });
  const p = json(cliSem("doctor", "--fix", "--dry-run", "--verify", "--json").stdout);
  const por = Object.fromEntries((p?.motores ?? []).map((m) => [m.name, m]));
  check("DESATUALIZADO vira pular, com o motivo e o comando que atualiza de propósito", por["f-velho"]?.acao === "pular" && /ENGINE_KIT_NO_AUTO_UPDATE/.test(por["f-velho"].motivo) && /ensure f-velho --version 1\.1\.0/.test(por["f-velho"].motivo), JSON.stringify(por["f-velho"]));
  check("ausente e ADULTERADO seguem instalar e reparar", por["f-novo"]?.acao === "instalar" && por["f-adulterado"]?.acao === "reparar", JSON.stringify(p?.motores));
  const soPular = cliSem("doctor", "--fix", "--dry-run", "--engine", "f-velho");
  check("pular por auto-update desligado: o motor só é pulado, mas a sobra ainda é listada (há ação: exit 1)", soPular.status === 1 && /^PLANO f-velho: pularia/m.test(soPular.stdout) && sobras.every((s) => soPular.stdout.includes(s)), `exit=${soPular.status} ${soPular.stdout}`);
  check("nada mudou", foto() === antes);
}

console.log("\n== recusas ==");
{
  const semFix = cli("doctor", "--dry-run");
  check("--dry-run sem --fix: recusado, exit 1, nada no stdout", semFix.status === 1 && /--dry-run só vale com --fix/.test(semFix.stderr) && semFix.stdout === "", semFix.stdout + semFix.stderr);
  const relatorio = cli("doctor", "--report", "--dry-run");
  check("--report --dry-run: recusado", relatorio.status === 1 && /--dry-run/.test(relatorio.stderr), relatorio.stdout + relatorio.stderr);
  const jsonFix = cli("doctor", "--fix", "--json");
  check("--fix --json sem --dry-run segue recusado como antes", jsonFix.status === 1 && /--json e --fix não combinam/.test(jsonFix.stderr), jsonFix.stdout + jsonFix.stderr);
  const direto = spawnSync(process.execPath, ["kit/doctor.mjs", "--dry-run", "--registry-url", "http://127.0.0.1:9/manifest.json"], { cwd: new URL("..", import.meta.url), env: { ...process.env, ...envBase, NODE_OPTIONS: "" }, encoding: "utf8", windowsHide: true });
  check("pelo script do doctor também: recusado em voz alta, sem rede", direto.status === 1 && /--dry-run só vale com --fix/.test(direto.stderr) && direto.stdout === "", direto.stdout + direto.stderr);
  const diretoJsonFix = spawnSync(process.execPath, ["kit/doctor.mjs", "--fix", "--json", "--registry-url", "http://127.0.0.1:9/manifest.json"], { cwd: new URL("..", import.meta.url), env: { ...process.env, ...envBase, NODE_OPTIONS: "" }, encoding: "utf8", windowsHide: true });
  check("pelo script do doctor, --fix --json sem --dry-run também é recusado em voz alta, sem rede", diretoJsonFix.status === 1 && /--json e --fix não combinam/.test(diretoJsonFix.stderr) && diretoJsonFix.stdout === "", diretoJsonFix.stdout + diretoJsonFix.stderr);
  const uso = cli("--help").stdout;
  check("o uso documenta doctor --fix --dry-run", /doctor --fix --dry-run/.test(uso), uso.slice(0, 120));
  check("e a recusa não tocou em nada", foto() === antes);
}

console.log("\n== a decisão pura: planoDoFix ==");
{
  const linha = (state, extra = {}) => ({ name: "m", state, detail: `d-${state}`, installed: "1.0.0", engine: { version: "2.0.0" }, left: [], needsWork: !diagnose.SEM_ACAO.includes(state), ...extra });
  const acao = (r, autoUpdate = true) => diagnose.planoDoFix([r], { autoUpdate }).motores[0];
  check("AUSENTE sem versão instalada: instalar", acao(linha("AUSENTE", { installed: null }))?.acao === "instalar");
  check("DESATUALIZADO: atualizar; sem auto-update: pular", acao(linha("DESATUALIZADO"))?.acao === "atualizar" && acao(linha("DESATUALIZADO"), false)?.acao === "pular");
  check("FORA DO PIN: atualizar (troca para a fixada)", acao(linha("FORA DO PIN"))?.acao === "atualizar");
  check("ILEGÍVEL: reparar (reprovisiona)", acao(linha("ILEGÍVEL", { installed: null }))?.acao === "reparar");
  check("ADULTERADO: reparar, mesmo com auto-update desligado", acao(linha("ADULTERADO"))?.acao === "reparar" && acao(linha("ADULTERADO"), false)?.acao === "reparar");
  const q = acao(linha("DESATUALIZADO", { quarantined: { version: "2.0.0" } }));
  check("em quarentena: pular, sem contar como falha", q?.acao === "pular" && /v2\.0\.0 em quarentena/.test(q.motivo) && !q.falha, JSON.stringify(q));
  const qa = acao(linha("ADULTERADO", { quarantined: { version: "2.0.0" } }));
  check("ADULTERADO em quarentena: pular e marcar falha, como o --fix de verdade", qa?.acao === "pular" && qa.falha === true && /nada foi reparado/.test(qa.motivo), JSON.stringify(qa));
  const fora = ["OK", "SELF-MANAGED", "FIXADO", "SEM-BUILD", "SEM-RELEASE"].map((s) => diagnose.planoDoFix([linha(s)]).motores.length);
  check("os estados sem ação e o ERRO ficam fora do plano", fora.every((n) => n === 0) && diagnose.planoDoFix([{ name: "m", state: "ERRO", detail: "x" }]).motores.length === 0, fora.join());
  const rows = [linha("OK", { left: ["/a", "/b"] }), linha("OK", { left: ["/c"] })];
  const copia = JSON.stringify(rows);
  const plano = diagnose.planoDoFix(rows);
  check("as sobras são as `left` de cada linha mais o cache vencido, e a função não muda as linhas", plano.sobras.slice(0, 3).join() === "/a,/b,/c" && plano.sobras.includes(cacheVelho) && !plano.sobras.includes(cacheFresco) && JSON.stringify(rows) === copia, JSON.stringify(plano.sobras));
  check("o motivo de instalar/atualizar/reparar é o detalhe do diagnóstico", acao(linha("AUSENTE", { installed: null }))?.motivo === "d-AUSENTE" && acao(linha("ADULTERADO"))?.motivo === "d-ADULTERADO");
}

console.log("\n== MCP: engine_doctor com `plano` ==");
{
  const chamadas = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, i) => { chamadas.push(String(u)); if (String(u).startsWith("http://127.0.0.1:")) { return realFetch(u, i); } throw new Error(`sem rede no teste: ${u}`); };
  const chama = (args) => handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "engine_doctor", arguments: args } }, { manifest: reg.manifest, bundled: reg.manifest });
  const corpo = (r) => r.result?.content?.[0]?.text ?? "";
  const tools = (await handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" })).result.tools;
  const t = tools.find((x) => x.name === "engine_doctor");
  check("o esquema aceita `plano` (booleano), opcional, e a descrição o explica", t?.inputSchema.properties.plano?.type === "boolean" && t.inputSchema.required.length === 0 && /plano/.test(t.description) && /sobras/.test(t.description), JSON.stringify(t));

  const sem = await chama({});
  const semPlano = json(corpo(sem));
  check("sem `plano`: { ok, engines } e nenhuma chave `plano`", sem.result?.isError === false && Object.keys(semPlano ?? {}).join() === "ok,engines" && semPlano.engines.length === 6, corpo(sem).slice(0, 200));
  // A vida do daemon traz "runtime atualizado há Ns" (segundos desde o heartbeat, contados na hora de cada chamada): duas leituras que cruzam a virada do segundo diferem só aí.
  const estavel = (v) => JSON.stringify(v).replace(/atualizado há \d+s/g, "atualizado há Ns");
  const falso = json(corpo(await chama({ plano: false })));
  check("`plano:false` é o mesmo que omitir", estavel(falso) === estavel(semPlano));

  const com = await chama({ plano: true });
  const p = json(corpo(com));
  check("com `plano:true`: { ok, engines, plano } e `engines` é o de sempre", com.result?.isError === false && Object.keys(p ?? {}).join() === "ok,engines,plano" && estavel(p.engines) === estavel(semPlano.engines), (p?.engines ?? []).map((e, i) => estavel(e) === estavel(semPlano.engines[i]) ? null : `${e.name}: ${estavel(e)} ≠ ${estavel(semPlano.engines[i])}`).filter(Boolean).join(" | ") || corpo(com).slice(0, 200));
  const por = Object.fromEntries((p?.plano.motores ?? []).map((m) => [m.name, m.acao]));
  check("o plano do MCP: instalar, atualizar e pular (sem --verify o ADULTERADO não aparece)", JSON.stringify(por) === JSON.stringify({ "f-novo": "instalar", "f-velho": "atualizar", "f-quar": "pular" }), JSON.stringify(por));
  check("as sobras do MCP são as mesmas do CLI", JSON.stringify([...(p?.plano.sobras ?? [])].sort()) === JSON.stringify([...apagaveis].sort()), JSON.stringify(p?.plano.sobras));
  const verificado = json(corpo(await chama({ plano: true, verify: true })));
  check("com `verify:true` o ADULTERADO entra como reparar", verificado?.plano.motores.find((m) => m.name === "f-adulterado")?.acao === "reparar", JSON.stringify(verificado?.plano.motores));
  const um = json(corpo(await chama({ plano: true, engine: "f-novo" })));
  check("com `engine`: só o plano daquele motor", um?.plano.motores.map((m) => m.name).join() === "f-novo" && um.engines.length === 1, JSON.stringify(um?.plano));
  const ruim = await chama({ plano: "sim" });
  check("`plano` do tipo errado é recusado", ruim.result?.isError === true && /plano/.test(corpo(ruim)), corpo(ruim));
  globalThis.fetch = realFetch;
  check("sem rede: só chamadas ao loopback (o /health do daemon falso)", chamadas.every((u) => u.startsWith("http://127.0.0.1:")), chamadas.join());
  check("o MCP não gravou nada nem derrubou o daemon", foto() === antes && await vivo());
}

console.log("\n== o --fix de verdade faz o que o plano disse ==");
{
  const plano = json(cli("doctor", "--fix", "--dry-run", "--verify", "--json").stdout);
  process.kill(daemon.pid);
  await new Promise((r) => setTimeout(r, 300));
  const real = cli("doctor", "--fix", "--verify");
  const t = real.stdout;
  const removidas = [...t.matchAll(/^ +removido (.+)$/gm)].map((m) => m[1].trim());
  check("apagou exatamente as sobras do plano", JSON.stringify(removidas.sort()) === JSON.stringify([...plano.sobras].sort()) && plano.sobras.every((s) => !existsSync(s)), `${removidas.join(" | ")}\n${t}`);
  check("o cache fresco ficou", existsSync(cacheFresco));
  check("instalou o ausente, atualizou o velho e reparou o adulterado", /OK +f-novo v1\.1\.0/.test(t) && /OK +f-velho v1\.1\.0/.test(t) && /OK +f-adulterado v1\.0\.0/.test(t) && existsSync(join(homeOf("f-novo"), "bin", "f-novo.mjs")), t);
  check("pulou o que o plano disse que pularia", /PULADO f-quar: v1\.1\.0 em quarentena/.test(t) && !/OK +f-quar/.test(t), t);
  const depois = cli("doctor", "--fix", "--dry-run", "--verify", "--json");
  const p2 = json(depois.stdout);
  check("depois do --fix o plano só tem o pulo da quarentena e o exit é 0", depois.status === 0 && p2?.sobras.length === 0 && JSON.stringify(p2.motores.map((m) => m.acao)) === JSON.stringify(["pular"]), depois.stdout + depois.stderr);
}

try { process.kill(daemon.pid); } catch { /* já saiu */ }
rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
