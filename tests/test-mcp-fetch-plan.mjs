// test-mcp-fetch-plan.mjs — a tool `engine_fetch_plan` do `engine-kit mcp` devolve o plano do `fetch --dry-run`: o que o fetch baixaria, sem baixar nem gravar.
//
// O que precisa ser verdade:
//   • o tools/list ganha `engine_fetch_plan` (engine obrigatório, version e dest opcionais), são dezesseis tools e nenhuma de escrita;
//   • motor e app: o plano é o do `fetchCommand` com `dryRun` (versão, nome do artefato, tamanho só se o descritor informa, destino), mais o `detail` em texto;
//   • as recusas são as do fetch real, compartilhadas (asset que não é nome de arquivo, versão fora de semver, destino dentro do home, pending-release, pin, motor fora do manifest);
//   • argumento vazio, que começa com `-`, desconhecido ou de tipo errado é recusado com o motivo;
//   • nada é baixado (o `fetch` global nem é chamado), a pasta de destino e a de conferência não são criadas, nada vai para o histórico, e a tool não espera a fila das conferências.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA e ENGINE_KIT_HOME isolados, manifest injetado; as pastas reais do dono são conferidas antes e depois.
//
//   node tests/test-mcp-fetch-plan.mjs
import "./_tmp.mjs";
import { fotografarPastasReais } from "./_pastas-reais.mjs";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const reais = fotografarPastasReais();

const RUN = mkdtempSync(join(tmpdir(), "ee-mcpfp-"));
const KIT_HOME = join(RUN, "kit-home");
const LOCAL = join(RUN, "local-app-data");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, APPDATA: join(RUN, "appdata"), LOCALAPPDATA: LOCAL, ENGINE_KIT_HOME: KIT_HOME });
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { handleMessage, TOOLS } = await import("../kit/mcp.mjs");
const { fetchCommand } = await import("../kit/fetch.mjs");
const { pin } = await import("../kit/index.mjs");
const { registry, homeOf } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) { failures++; } console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const chama = (name, args, opts) => handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, opts);
const corpo = (r) => r.result.content[0].text;
const json = (r) => { try { return JSON.parse(corpo(r)) ?? {}; } catch { return {}; } };
const recusou = (r, trecho) => r.result.isError === true && trecho.test(corpo(r));
let seq = 0;
const pasta = () => join(RUN, `dest-${++seq}`);

const reg = registry({ "fp-motor": "2.0.0", "fp-grande": "2.0.0", "fp-fixado": "2.0.0", "fp-pendente": "2.0.0", "fp-asset-ruim": "2.0.0" });
reg.manifest.engines.find((e) => e.name === "fp-grande").install.size = 7654321;
reg.manifest.engines.find((e) => e.name === "fp-asset-ruim").install.asset = "../fora.tgz";
reg.manifest.engines.find((e) => e.name === "fp-pendente").status = "pending-release";
reg.manifest.apps = [{ name: "fp-app", version: "3.1.0", summary: "app", platforms: ["any"], release: { repo: "x/y", tag: "fp-app-v{version}", assets: [{ name: "fp-app-{version}.tgz", platform: "any", checksum: "{asset}.sha256" }] } }];
pin("fp-fixado", "1.5.0");
const injetado = { bundled: reg.manifest, manifest: reg.manifest };
const plano = (args) => chama("engine_fetch_plan", { dest: pasta(), ...args }, injetado);

const chamadas = [];
globalThis.fetch = async (url) => { chamadas.push(String(url)); throw new Error("sem rede neste teste"); };

console.log("== o que o tools/list mostra ==");
{
  const tools = (await handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" })).result.tools;
  const t = tools.find((x) => x.name === "engine_fetch_plan");
  check("engine_fetch_plan aceita engine, version e dest (texto), só engine obrigatório", Object.keys(t?.inputSchema.properties ?? {}).join() === "engine,version,dest" && Object.values(t.inputSchema.properties).every((p) => p.type === "string") && t.inputSchema.required.join() === "engine", JSON.stringify(t?.inputSchema));
  check("a descrição diz que é plano do fetch, que usa a rede só para o registry e que não baixa nem grava", /plano/i.test(t?.description ?? "") && /fetch/.test(t.description) && /rede/i.test(t.description) && /não baixa/i.test(t.description) && /não cria/i.test(t.description), t?.description);
  check("são dezesseis tools; as de escrita seguem de fora (engine_fetch_plan e engine_import_plan só planejam)", tools.length === 16 && TOOLS.length === 16 && !tools.filter((x) => !/_plan$/.test(x.name)).some((x) => /ensure|pin|stop|update|rollback|restaur|fetch|register|import/i.test(x.name)), tools.map((x) => x.name).join());
}

console.log("\n== o plano do motor ==");
{
  const dest = pasta();
  const r = await chama("engine_fetch_plan", { engine: "fp-motor", dest }, injetado);
  const j = json(r), f = j.files?.[0];
  check("ok, dryRun, plan baixar, versão do registry, artefato no destino e tamanho null sem install.size", r.result.isError === false && j.ok && j.dryRun === true && j.plan === "baixar" && j.kind === "engine" && j.version === "2.0.0" && f?.name === "fp-motor.tgz" && f.path === join(dest, "fp-motor.tgz") && f.size === null, corpo(r));
  check("o detail diz em texto o que baixaria e que nada é baixado", /baixaria v2\.0\.0: fp-motor\.tgz \(tamanho não informado\)/.test(j.detail ?? "") && /nada é baixado nem gravado/.test(j.detail), j.detail);
  check("o destino não foi criado", !existsSync(dest));
  const g = json(await plano({ engine: "fp-grande" }));
  check("o tamanho aparece quando o descritor informa install.size", g.ok && g.files[0].size === 7654321, JSON.stringify(g));
  const v = json(await plano({ engine: "fp-motor", version: "1.0.0" }));
  check("`version` entra no plano", v.ok && v.version === "1.0.0", JSON.stringify(v));
  const p = json(await plano({ engine: "fp-fixado" }));
  check("o pin vale como no fetch: o plano é da versão fixada", p.ok && p.version === "1.5.0", JSON.stringify(p));
  const igual = await fetchCommand("fp-motor", { bundled: reg.manifest, manifest: reg.manifest, dryRun: true, destDir: join(RUN, "dest-igual") });
  const viaTool = json(await chama("engine_fetch_plan", { engine: "fp-motor", dest: join(RUN, "dest-igual") }, injetado));
  const { detail, ...semDetail } = viaTool;
  check("o resultado é o do fetchCommand com dryRun, mais o detail", JSON.stringify(semDetail) === JSON.stringify(igual) && typeof detail === "string", JSON.stringify([semDetail, igual]));
  const semDest = json(await chama("engine_fetch_plan", { engine: "fp-motor" }, injetado));
  check("sem `dest` o destino é a pasta atual do servidor", semDest.ok && semDest.files[0].path === join(process.cwd(), "fp-motor.tgz"), JSON.stringify(semDest));
}

console.log("\n== o plano do app ==");
{
  const dest = pasta();
  const j = json(await chama("engine_fetch_plan", { engine: "fp-app", dest }, injetado));
  check("app: versão do manifest e o nome do asset no destino, sem tamanho", j.ok && j.kind === "app" && j.version === "3.1.0" && j.files.length === 1 && j.files[0].name === "fp-app-3.1.0.tgz" && j.files[0].path === join(dest, "fp-app-3.1.0.tgz") && j.files[0].size === null && /baixaria v3\.1\.0/.test(j.detail), JSON.stringify(j));
  check("o destino do app não foi criado", !existsSync(dest));
}

console.log("\n== as recusas do fetch real valem no plano ==");
{
  check("asset que não é nome de arquivo (../fora.tgz)", recusou(await plano({ engine: "fp-asset-ruim" }), /não é um nome de arquivo/));
  check("versão fora de semver", recusou(await plano({ engine: "fp-motor", version: "abc" }), /semver/));
  const casa = homeOf("fp-motor");
  check("destino dentro do home do motor, sem criar a pasta", recusou(await chama("engine_fetch_plan", { engine: "fp-motor", dest: join(casa, "sub") }, injetado), /dentro do home de fp-motor/) && !existsSync(join(casa, "sub")));
  check("pending-release", recusou(await plano({ engine: "fp-pendente" }), /pending-release/));
  check("--version contra o pin", recusou(await plano({ engine: "fp-fixado", version: "9.9.9" }), /fixado em v1\.5\.0/));
  check("motor fora do manifest", recusou(await plano({ engine: "motor-que-nao-existe" }), /não é motor nem app/));
}

console.log("\n== argumentos inválidos ==");
{
  check("sem engine", recusou(await chama("engine_fetch_plan", {}, injetado), /argumento obrigatório ausente: engine/));
  check("engine vazio", recusou(await chama("engine_fetch_plan", { engine: "" }, injetado), /argumento obrigatório ausente: engine/));
  check("version vazia", recusou(await plano({ engine: "fp-motor", version: "" }), /version não pode ser vazio/));
  check("version que começa com `-`", recusou(await plano({ engine: "fp-motor", version: "-1.0.0" }), /version inválido/));
  check("dest vazio", recusou(await chama("engine_fetch_plan", { engine: "fp-motor", dest: "" }, injetado), /dest não pode ser vazio/));
  check("argumento desconhecido (o plano não grava sidecar)", recusou(await plano({ engine: "fp-motor", comAssinaturas: true }), /argumento desconhecido: comAssinaturas/));
  check("tipo errado", recusou(await plano({ engine: "fp-motor", version: 2 }), /version deve ser string/));
}

console.log("\n== somente leitura e sem fila ==");
{
  let solta;
  const presa = chama("engine_verify_release", { engine: "fp-motor" }, { ...injetado, verificarRelease: () => new Promise((r) => { solta = r; }) });
  const t0 = Date.now();
  const j = json(await plano({ engine: "fp-motor" }));
  check("com uma conferência de release presa na fila, o plano responde na hora", j.ok && Date.now() - t0 < 2000, `${Date.now() - t0}ms`);
  solta({ ok: true, saida: "motor : fp-motor v2.0.0\nassinatura : OK\n" });
  await presa;
  check("o fetch global nunca foi chamado: nenhum artefato baixado, nenhuma consulta de rede", chamadas.length === 0, chamadas.join());
  check("nenhuma pasta de destino criada", readdirSync(RUN).filter((n) => /^dest-/.test(n)).length === 0, readdirSync(RUN).join());
  check("a pasta de conferência (verify/) não existe e o histórico está vazio", !existsSync(join(LOCAL, "engine-kit", "verify")) && !existsSync(join(KIT_HOME, "history.jsonl")));
}

console.log("\n-- as pastas reais do dono ficaram como estavam --");
reais.conferir(check);

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
