// test-mcp-plan-version-de.mjs — `engine_plan` do `engine-kit mcp` ganha `version` (o plano de uma versão exata) e `de` (o plano do `ensure --de`), sem instalar nada.
//
// O que precisa ser verdade:
//   • `version` (com `engine`) dá o plano da versão pedida, como `ensure <motor> --version x --dry-run`: instalar, atualizar ou reusar; versão contra o pin é recusada;
//   • `de` (manifesto do plugin, por caminho) dá o plano do `ensure --de --dry-run`: `acao` por motor (instalaria, atualizaria, reusado, pulado, recusado);
//   • `de` só lê um arquivo comum de até 1 MiB; ausente, pasta, grande demais e faixa inválida são recusados e nada é instalado;
//   • as combinações inválidas, o texto vazio e o valor que começa com `-` são recusados com o motivo; tipo errado volta como isError;
//   • nada é baixado, instalado nem registrado no histórico; sem `version` nem `de` a resposta é a de sempre.
// Hermético: HOME e ENGINE_KIT_HOME isolados, manifest injetado, nenhum artefato baixado.
//
//   node tests/test-mcp-plan-version-de.mjs
import "./_tmp.mjs";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ee-mcppvd-"));
const KIT_HOME = join(RUN, "kit-home");
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: KIT_HOME });
delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { handleMessage } = await import("../kit/mcp.mjs");
const { homeOf, registry, instalado, preinstalar, plugin } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const chama = (name, args, opts) => handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, opts);
const corpo = (r) => r.result.content[0].text;
const json = (r) => { try { return JSON.parse(corpo(r)) ?? {}; } catch { return {}; } };
const recusou = (r, trecho) => r.result.isError === true && trecho.test(corpo(r));
const historico = join(KIT_HOME, "history.jsonl");

preinstalar("mcp-velho", "1.0.0");
preinstalar("mcp-em-dia", "2.0.0");
preinstalar("mcp-fixado", "1.0.0");
const reg = registry({ "mcp-novo": "2.0.0", "mcp-velho": "2.0.0", "mcp-em-dia": "2.0.0", "mcp-fixado": "2.0.0", "mcp-proprio": "2.0.0" });
reg.manifest.engines.find((e) => e.name === "mcp-proprio").status = "self-managed";
const { pin } = await import("../kit/index.mjs");
pin("mcp-fixado", "1.0.0");
const injetado = { bundled: reg.manifest, manifest: reg.manifest };

const baixou = [];
const fetchReal = globalThis.fetch;
globalThis.fetch = async (url) => { baixou.push(String(url)); throw new Error("sem rede neste teste"); };

console.log("== o que o tools/list mostra ==");
{
  const tools = (await handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" })).result.tools;
  const plan = tools.find((t) => t.name === "engine_plan");
  const p = plan?.inputSchema.properties ?? {};
  check("engine_plan aceita engine, instalados, version e de, nenhum obrigatório", Object.keys(p).join() === "engine,instalados,version,de" && p.version?.type === "string" && p.de?.type === "string" && plan.inputSchema.required.length === 0, JSON.stringify(plan?.inputSchema));
  check("as descrições de `version` e `de` dizem com o que combinam", /engine/.test(p.version?.description ?? "") && /manifesto/.test(p.de?.description ?? "") && /engine/.test(p.de?.description ?? ""), JSON.stringify([p.version, p.de]));
  check("a descrição da tool cita o `ensure --de` e continua dizendo que usa a rede e não instala", /--de/.test(plan?.description ?? "") && /rede/i.test(plan?.description ?? "") && /não instala/.test(plan?.description ?? ""), plan?.description);
}

console.log("\n== engine_plan com `version` ==");
{
  const plano = async (engine, version) => json(await chama("engine_plan", { engine, version }, injetado));
  const novo = await plano("mcp-novo", "1.5.0");
  check("ausente: instalar a versão pedida, não a do registry", novo.ok && novo.dryRun === true && novo.plan === "instalar" && novo.version === "1.5.0" && /instalaria v1\.5\.0/.test(novo.detail), JSON.stringify(novo));
  const sobe = await plano("mcp-velho", "3.0.0");
  check("instalado: atualizar de 1.0.0 para a versão pedida", sobe.plan === "atualizar" && sobe.installed === "1.0.0" && sobe.version === "3.0.0" && /atualizaria v1\.0\.0 → v3\.0\.0/.test(sobe.detail), JSON.stringify(sobe));
  const igual = await plano("mcp-velho", "1.0.0");
  check("a versão pedida é a instalada: reusar, mesmo com o registry em 2.0.0", igual.plan === "reusar" && igual.version === "1.0.0", JSON.stringify(igual));
  const contraPin = await chama("engine_plan", { engine: "mcp-fixado", version: "2.0.0" }, injetado);
  check("versão diferente da fixada é recusada com isError", contraPin.result.isError === true && /1\.0\.0/.test(corpo(contraPin)), corpo(contraPin));
  const semVersao = json(await chama("engine_plan", { engine: "mcp-velho" }, injetado));
  check("sem `version` o plano segue sendo o do registry", semVersao.plan === "atualizar" && semVersao.version === "2.0.0" && !("pinned" in semVersao), JSON.stringify(semVersao));
  const dosInstalados = json(await chama("engine_plan", { instalados: true }, injetado));
  check("o modo `instalados` segue sem versão fixa: cada motor com o plano do registry", dosInstalados.engines?.find((e) => e.name === "mcp-velho")?.version === "2.0.0", JSON.stringify(dosInstalados));
}

console.log("\n== combinações inválidas de `version` ==");
{
  check("`version` sem `engine`: recusada", recusou(await chama("engine_plan", { version: "1.0.0" }, injetado), /version.*engine/), "");
  check("`version` com `instalados`: recusada", recusou(await chama("engine_plan", { instalados: true, version: "1.0.0" }, injetado), /version.*engine/), "");
  check("`version` vazia: recusada", recusou(await chama("engine_plan", { engine: "mcp-velho", version: "" }, injetado), /version.*vazi/), "");
  check("`version` que começa com `-`: recusada", recusou(await chama("engine_plan", { engine: "mcp-velho", version: "--registry-url" }, injetado), /version inválid/), "");
  check("`version` que não é texto: recusada pelo esquema", recusou(await chama("engine_plan", { engine: "mcp-velho", version: 2 }, injetado), /version.*string/), "");
}

console.log("\n== engine_plan com `de` ==");
{
  const f = plugin({ "mcp-novo": ">=1.0.0", "mcp-velho": ">=3.0.0", "mcp-em-dia": ">=1.0.0", "mcp-proprio": ">=1.0.0" });
  const r = await chama("engine_plan", { de: f }, injetado);
  const j = json(r), por = Object.fromEntries((j.engines ?? []).map((e) => [e.name, e]));
  check("ok, dryRun e o caminho do manifesto, sem isError", r.result.isError === false && j.ok === true && j.dryRun === true && j.manifest === f, corpo(r));
  check("ausente: instalaria, na versão do registry", por["mcp-novo"]?.acao === "instalaria" && por["mcp-novo"].version === "2.0.0", JSON.stringify(por["mcp-novo"]));
  check("fora da faixa: atualizaria, de 1.0.0 para 2.0.0", por["mcp-velho"]?.acao === "atualizaria" && por["mcp-velho"].previous === "1.0.0" && por["mcp-velho"].version === "2.0.0", JSON.stringify(por["mcp-velho"]));
  check("que já satisfaz: reusado", por["mcp-em-dia"]?.acao === "reusado", JSON.stringify(por["mcp-em-dia"]));
  check("self-managed: pulado", por["mcp-proprio"]?.acao === "pulado", JSON.stringify(por["mcp-proprio"]));
  check("nada foi baixado nem instalado, o velho segue na 1.0.0 e não há histórico", baixou.length === 0 && instalado("mcp-velho") === "1.0.0" && !existsSync(homeOf("mcp-novo")) && !existsSync(historico), baixou.join());

  const desconhecido = await chama("engine_plan", { de: plugin({ "motor-que-nao-existe": ">=1.0.0" }) }, injetado);
  const d = json(desconhecido);
  check("motor fora do manifest: recusado, com isError", desconhecido.result.isError === true && d.ok === false && d.engines?.[0]?.acao === "recusado", corpo(desconhecido));
  const invalida = await chama("engine_plan", { de: plugin({ "mcp-novo": "talvez" }) }, injetado);
  check("faixa inválida: isError com o motivo e nada instalado", recusou(invalida, /faixa inválida/) && json(invalida).engines?.every((e) => e.acao === "abortado") && !existsSync(homeOf("mcp-novo")), corpo(invalida));
}

console.log("\n== `de` lê só um arquivo comum e pequeno ==");
{
  const ausente = await chama("engine_plan", { de: join(RUN, "nao-existe.json") }, injetado);
  check("arquivo ausente: não consegui ler", recusou(ausente, /não consegui ler/), corpo(ausente));
  const pasta = await chama("engine_plan", { de: RUN }, injetado);
  check("pasta: não é um arquivo comum", recusou(pasta, /não é um arquivo comum/), corpo(pasta));
  const grande = join(RUN, "grande.json");
  writeFileSync(grande, " ".repeat(1048577));
  const g = await chama("engine_plan", { de: grande }, injetado);
  check("acima de 1 MiB: recusado antes de ler, citando o manifesto", recusou(g, /passa de 1048576 bytes.*manifesto/), corpo(g));
  const nojo = join(RUN, "nao-json.json");
  writeFileSync(nojo, "{ isto não é json");
  const n = await chama("engine_plan", { de: nojo }, injetado);
  check("conteúdo que não é JSON: isError com o motivo", recusou(n, /não consegui ler/), corpo(n));
}

console.log("\n== combinações inválidas de `de` ==");
{
  const f = plugin({ "mcp-novo": ">=1.0.0" });
  check("`de` com `engine`: recusada", recusou(await chama("engine_plan", { de: f, engine: "mcp-novo" }, injetado), /de não combina/), "");
  check("`de` com `instalados`: recusada", recusou(await chama("engine_plan", { de: f, instalados: true }, injetado), /de não combina/), "");
  check("`de` com `version`: recusada", recusou(await chama("engine_plan", { de: f, version: "1.0.0" }, injetado), /de não combina/), "");
  check("`de` vazio: recusado", recusou(await chama("engine_plan", { de: "" }, injetado), /de.*vazi/), "");
  check("`de` que começa com `-`: recusado", recusou(await chama("engine_plan", { de: "--json" }, injetado), /de inválid/), "");
  check("`de` que não é texto: recusado pelo esquema", recusou(await chama("engine_plan", { de: true }, injetado), /de.*string/), "");
  const falsos = json(await chama("engine_plan", { de: f, instalados: false }, injetado));
  check("`instalados: false` junto de `de` não conta como modo", falsos.ok === true && falsos.engines?.[0]?.acao === "instalaria", JSON.stringify(falsos));
  check("as recusas não baixaram nem instalaram nada", baixou.length === 0 && !existsSync(homeOf("mcp-novo")) && !existsSync(historico), baixou.join());
}

globalThis.fetch = fetchReal;
rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
