// test-mcp-verify-todos.mjs — `engine_verify_release` com `todos` confere a release de todo motor instalado como JOB, e `engine_verify_release_job` mostra o progresso.
//
// O que precisa ser verdade:
//   • `todos: true` lista os motores instalados que o kit conhece (a lista do `ensure --instalados`, sem rede), enfileira uma conferência por motor e devolve na hora { ok, job, engines, pendentes };
//   • sem `engine` nem `todos: true`, ou com os dois, ou com `engine` vazio, a tool recusa com o motivo; lista vazia de instalados é recusada, nunca um job vazio "concluído";
//   • engine_verify_release_job devolve o progresso (rodando com resultados parciais, depois concluído com tudo na ordem); job desconhecido é recusado;
//   • as conferências rodam uma por vez, também entre jobs e a forma de um motor só (`engine`); a falha de um motor, inclusive uma exceção, não esconde os outros;
//   • o estado fica só em memória e guarda os 20 jobs mais recentes.
// Hermético: HOME e ENGINE_KIT_HOME isolados, manifest injetado, nada é baixado (a conferência é sempre injetada), sem daemon, áudio nem janela.
//
//   node tests/test-mcp-verify-todos.mjs
import "./_tmp.mjs";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ee-mcpvt-"));
const KIT_HOME = join(RUN, "kit-home");
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: KIT_HOME });
delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { handleMessage, TOOLS } = await import("../kit/mcp.mjs");
const { instaladosAtualizaveis } = await import("../kit/ensure.mjs");
const { preinstalar, registry } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const chama = (name, args, opts) => handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, opts);
const corpo = (r) => r?.result?.content?.[0]?.text ?? JSON.stringify(r?.error ?? r);
const recusou = (r) => r?.result?.isError === true;
const aceitou = (r) => r?.result?.isError === false;
const json = (r) => { try { return JSON.parse(corpo(r)) ?? {}; } catch { return {}; } };
const espera = async (cond) => { for (let i = 0; i < 400 && !cond(); i++) { await new Promise((r) => setTimeout(r, 5)); } return cond(); };
const progresso = async (job) => json(await chama("engine_verify_release_job", { job }));
const ateConcluir = async (job) => { let p = {}; for (let i = 0; i < 400 && p.estado !== "concluido"; i++) { p = await progresso(job); if (p.estado !== "concluido") { await new Promise((r) => setTimeout(r, 5)); } } return p; };

for (const n of ["vr-a", "vr-b", "vr-c", "vr-proprio"]) { preinstalar(n, "1.0.0"); }
const reg = registry({ "vr-a": "1.0.0", "vr-b": "1.0.0", "vr-c": "1.0.0", "vr-proprio": "1.0.0", "vr-ausente": "1.0.0" });
reg.manifest.engines.find((e) => e.name === "vr-proprio").status = "self-managed";
const injetado = { bundled: reg.manifest, manifest: reg.manifest };
const vazio = (() => { const m = registry({ "vr-ninguem": "1.0.0" }).manifest; return { bundled: m, manifest: m }; })();

const baixou = [];
const fetchReal = globalThis.fetch;
globalThis.fetch = async (url) => { baixou.push(String(url)); throw new Error("sem rede neste teste"); };

const BOA = (n) => `motor : ${n} v1.0.0\nsha256 : abc OK\nassinatura     : ed25519-sha256-raw OK\n\nOK: a release publicada instala pelo caminho real de um consumidor.\n`;

console.log("== o que o tools/list mostra ==");
{
  const tools = (await handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" })).result.tools;
  const por = Object.fromEntries(tools.map((t) => [t.name, t]));
  const v = por.engine_verify_release?.inputSchema;
  check("engine_verify_release aceita `engine` (texto) e `todos` (booleano), nenhum obrigatório", v?.properties.engine?.type === "string" && v.properties.todos?.type === "boolean" && Object.keys(v.properties).join() === "engine,todos" && v.required.length === 0, JSON.stringify(v));
  const j = por.engine_verify_release_job?.inputSchema;
  check("engine_verify_release_job pede só `job` (texto)", j?.required.join() === "job" && Object.keys(j.properties).join() === "job" && j.properties.job.type === "string", JSON.stringify(j));
  check("as descrições dizem que `todos` é um job e que o outro mostra o progresso", /todos/.test(por.engine_verify_release?.description ?? "") && /job/i.test(por.engine_verify_release?.description ?? "") && /progresso/i.test(por.engine_verify_release_job?.description ?? ""), [por.engine_verify_release?.description, por.engine_verify_release_job?.description].join(" | "));
  check("nenhuma tool tem nome de escrita (as _plan só planejam)", !TOOLS.filter((t) => !/_plan$/.test(t.name)).some((t) => /install|ensure|pin|stop|update|rollback|restaur|fetch|register/i.test(t.name)));
}

console.log("\n== argumentos recusados em voz alta ==");
{
  const pedidos = [];
  const o = { ...injetado, verificarRelease: async (n) => { pedidos.push(n); return { ok: true, saida: BOA(n) }; } };
  const nenhum = await chama("engine_verify_release", {}, o);
  check("sem `engine` nem `todos`: isError:true dizendo o que passar", recusou(nenhum) && /engine/.test(corpo(nenhum)) && /todos/.test(corpo(nenhum)), corpo(nenhum));
  const falso = await chama("engine_verify_release", { todos: false }, o);
  check("`todos` false sozinho é o mesmo que nenhum: recusado", recusou(falso) && /todos/.test(corpo(falso)), corpo(falso));
  const ambos = await chama("engine_verify_release", { engine: "vr-a", todos: true }, o);
  check("os dois juntos: isError:true dizendo que não combinam", recusou(ambos) && /não combina/.test(corpo(ambos)), corpo(ambos));
  const vaz = await chama("engine_verify_release", { engine: "" }, o);
  check("`engine` vazio é recusado", recusou(vaz) && /engine/.test(corpo(vaz)), corpo(vaz));
  const tipo = await chama("engine_verify_release", { todos: "sim" }, o);
  check("`todos` que não é booleano é recusado pelo tipo", recusou(tipo) && /boolean/.test(corpo(tipo)), corpo(tipo));
  const semJob = await chama("engine_verify_release_job", {}, o);
  check("engine_verify_release_job sem `job`: isError:true citando o campo", recusou(semJob) && /job/.test(corpo(semJob)), corpo(semJob));
  const jobVazio = await chama("engine_verify_release_job", { job: "" }, o);
  check("`job` vazio é recusado", recusou(jobVazio) && /job/.test(corpo(jobVazio)), corpo(jobVazio));
  const jobFalso = await chama("engine_verify_release_job", { job: "nao-existe" }, o);
  check("job desconhecido: isError:true dizendo que é desconhecido", recusou(jobFalso) && /desconhecido/.test(corpo(jobFalso)), corpo(jobFalso));
  check("nenhuma recusa chegou a conferir ou baixar algo", pedidos.length === 0 && baixou.length === 0, pedidos.concat(baixou).join());
}

console.log("\n== lista vazia de instalados ==");
{
  const pedidos = [];
  const r = await chama("engine_verify_release", { todos: true }, { ...vazio, verificarRelease: async (n) => { pedidos.push(n); return { ok: true, saida: BOA(n) }; } });
  check("nenhum motor instalado: isError:true com o motivo, sem job", recusou(r) && /instalado/.test(corpo(r)) && !("job" in json(r)) && pedidos.length === 0, corpo(r));
}

console.log("\n== job com progresso parcial ==");
{
  const portoes = {}, resultados = {};
  const ordem = [];
  let ativas = 0, pico = 0;
  const esperaPor = (n) => new Promise((liberar) => { portoes[n] = liberar; });
  const promessas = { "vr-a": esperaPor("vr-a"), "vr-b": esperaPor("vr-b"), "vr-c": esperaPor("vr-c"), "vr-solto": esperaPor("vr-solto") };
  const verificarRelease = async (n) => { ordem.push(n); ativas++; pico = Math.max(pico, ativas); await promessas[n]; ativas--; return resultados[n]; };
  const o = { ...injetado, verificarRelease };
  Object.assign(resultados, { "vr-a": { ok: true, saida: BOA("vr-a") }, "vr-b": { ok: false, saida: "motor : vr-b v1.0.0\nFALHOU: SHA256 divergente (release=aaa… baixado=bbb…)\n" }, "vr-c": { ok: true, saida: BOA("vr-c") }, "vr-solto": { ok: true, saida: BOA("vr-solto") } });

  const esperadosNomes = instaladosAtualizaveis({ bundled: reg.manifest }).names;
  const r = await chama("engine_verify_release", { todos: true }, o);
  const j = { engines: [], ...json(r) };
  check("devolve na hora ok, o id do job, os motores e quantos estão pendentes", aceitou(r) && j.ok === true && typeof j.job === "string" && j.job.length > 0 && j.job.length <= 12 && j.pendentes === 3 && Array.isArray(j.engines), corpo(r));
  check("os motores são os instalados que o kit conhece (a lista do ensure --instalados), sem o ausente nem o self-managed", j.engines?.join() === esperadosNomes.join() && [...j.engines].sort().join() === "vr-a,vr-b,vr-c", corpo(r));
  const job = j.job;

  await espera(() => ordem.length === 1);
  const zero = await progresso(job);
  check("com a primeira pendente: rodando, total 3, nenhuma feita, resultados vazios e os três pendentes", zero.ok === true && zero.job === job && zero.estado === "rodando" && zero.total === 3 && zero.feitos === 0 && zero.resultados?.length === 0 && zero.pendentes?.join() === j.engines.join(), JSON.stringify(zero));
  check("só a primeira conferência começou (uma por vez)", ordem.join() === j.engines[0], ordem.join());

  const avulsa = chama("engine_verify_release", { engine: "vr-solto" }, o);
  portoes[j.engines[0]]?.();
  await espera(() => ordem.length === 2);
  const um = await progresso(job);
  check("liberada a primeira: parcial observável, 1 feita e 2 pendentes, ainda rodando", um.estado === "rodando" && um.feitos === 1 && um.resultados?.length === 1 && um.pendentes?.join() === j.engines.slice(1).join(), JSON.stringify(um));
  check("o resultado traz o motor, ok, a versão e o resumo", um.resultados?.[0]?.engine === j.engines[0] && um.resultados?.[0]?.ok === true && um.resultados?.[0]?.versao === "1.0.0" && /OK: a release publicada/.test(um.resultados?.[0]?.detail), JSON.stringify(um.resultados?.[0]));

  portoes[j.engines[1]]?.();
  await espera(() => ordem.length === 3);
  portoes[j.engines[2]]?.();
  await espera(() => ordem.length === 4);
  check("a conferência avulsa que entrou no meio espera o job inteiro (fila única)", ordem.slice(0, 3).join() === j.engines.join() && ordem[3] === "vr-solto", ordem.join());
  portoes["vr-solto"]();
  const solto = await avulsa;
  const feito = await ateConcluir(job);
  check("concluído: estado concluido, 3 de 3, nenhum pendente, resultados na ordem dos motores", feito.estado === "concluido" && feito.feitos === 3 && feito.total === 3 && feito.pendentes?.length === 0 && feito.resultados?.map((x) => x.engine).join() === j.engines.join(), JSON.stringify(feito));
  const porNome = Object.fromEntries((feito.resultados ?? []).map((x) => [x.engine, x]));
  check("a falha de um motor aparece com o motivo e não esconde os outros", porNome["vr-b"]?.ok === false && /SHA256 divergente/.test(porNome["vr-b"].reason) && !("versao" in porNome["vr-b"]) && porNome["vr-a"]?.ok === true && porNome["vr-c"]?.ok === true, JSON.stringify(feito.resultados));
  check("com um motor reprovado o job concluído é ok:false e diz quantos reprovaram", feito.ok === false && /1 de 3/.test(feito.reason ?? ""), JSON.stringify(feito));
  check("nunca duas conferências ao mesmo tempo", pico === 1, `pico de ${pico}`);
  const js = json(solto);
  check("a forma de um motor só segue idêntica: { ok, engine, versao, detail } sem job", aceitou(solto) && Object.keys(js).sort().join() === "detail,engine,ok,versao" && js.engine === "vr-solto" && js.versao === "1.0.0", corpo(solto));
  check("nada foi baixado", baixou.length === 0, baixou.join());
}

console.log("\n== conferência que lança não esconde os outros ==");
{
  const o = { ...injetado, verificarRelease: async (n) => { if (n === "vr-a" || n === "vr-b") { throw new Error(`spawn falhou em ${n}`); } return { ok: true, saida: BOA(n) }; } };
  const j = json(await chama("engine_verify_release", { todos: true }, o));
  const p = await ateConcluir(j.job);
  const por = Object.fromEntries((p?.resultados ?? []).map((x) => [x.engine, x]));
  check("a exceção vira ok:false com a mensagem e os demais seguem", p?.estado === "concluido" && por["vr-a"]?.ok === false && /spawn falhou em vr-a/.test(por["vr-a"].reason) && por["vr-b"]?.ok === false && por["vr-c"]?.ok === true, JSON.stringify(p));
  const um = await chama("engine_verify_release", { engine: "vr-a" }, o);
  check("um motor só que lança segue isError:true com a mensagem", recusou(um) && /spawn falhou em vr-a/.test(corpo(um)), corpo(um));
}

console.log("\n== só os 20 jobs mais recentes ficam guardados ==");
{
  const o = { ...injetado, verificarRelease: async (n) => ({ ok: true, saida: BOA(n) }) };
  const ids = [];
  for (let i = 0; i < 21; i++) { const id = json(await chama("engine_verify_release", { todos: true }, o)).job; ids.push(id); await ateConcluir(id); }
  const ultimo = await progresso(ids.at(-1));
  const primeiro = await chama("engine_verify_release_job", { job: ids[0] }, o);
  const segundo = await progresso(ids[1]);
  check("21 ids distintos, o mais recente concluído e o segundo ainda guardado", new Set(ids).size === 21 && ultimo.estado === "concluido" && segundo.ok === true, ids.join());
  check("o mais antigo foi esquecido: job desconhecido", recusou(primeiro) && /desconhecido/.test(corpo(primeiro)), corpo(primeiro));
}

console.log("\n== uma conferência de todos por vez ==");
{
  let solta;
  const portao = new Promise((r) => { solta = r; });
  const o = { ...injetado, verificarRelease: async (n) => { await portao; return { ok: true, saida: BOA(n) }; } };
  const primeira = json(await chama("engine_verify_release", { todos: true }, o));
  const segunda = await chama("engine_verify_release", { todos: true }, o);
  check("com um job rodando, outro de todos é recusado e cita o job em andamento", recusou(segunda) && corpo(segunda).includes(primeira.job), corpo(segunda));
  solta();
  const feita = await ateConcluir(primeira.job);
  const terceira = await chama("engine_verify_release", { todos: true }, o);
  check("depois de concluído, um novo job de todos é aceito", feita.estado === "concluido" && !recusou(terceira), corpo(terceira));
  await ateConcluir(json(terceira).job);
}

console.log("\n== o estado não vai para o disco ==");
check("nenhum arquivo foi criado no ENGINE_KIT_HOME", !existsSync(join(KIT_HOME, "verify")) && !existsSync(join(KIT_HOME, "jobs")));

globalThis.fetch = fetchReal;
rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
