// test-mcp-irmas.mjs — `engine-kit mcp` ganha o modo `instalados` do engine_plan, engine_import_plan e engine_verify_release.
//
// O que precisa ser verdade:
//   • engine_plan com `instalados` true devolve o plano do `ensure --instalados --dry-run` (um por motor instalado que o ensure sabe atualizar), sem baixar nada nem gravar;
//     com `engine` continua como era; sem nenhum dos dois, ou com os dois, é recusado com o motivo;
//   • engine_import_plan lê um documento do `export` por caminho e devolve o plano do `import --dry-run`, sem instalar nem fixar; documento ruim ou ausente é recusado inteiro;
//   • engine_verify_release devolve a conferência da release publicada (a do `verify-release`): ok com o resumo, ou isError com o motivo; motor fora do manifest é recusado pelo script de verdade;
//   • as três ficam no tools/list e nenhuma tem nome de escrita.
// Hermético: HOME e ENGINE_KIT_HOME isolados, manifest injetado, nenhum artefato baixado e a conferência da release é injetada (o script real só roda no caso sem rede).
//
//   node tests/test-mcp-irmas.mjs
import "./_tmp.mjs";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ee-mcpirm-"));
const KIT_HOME = join(RUN, "kit-home");
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: KIT_HOME });
delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { handleMessage, TOOLS } = await import("../kit/mcp.mjs");
const { homeOf, registry, instalado, preinstalar } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const chama = (name, args, opts) => handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, opts);
const corpo = (r) => r.result.content[0].text;
const json = (r) => { try { return JSON.parse(corpo(r)) ?? {}; } catch { return {}; } };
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
  const por = Object.fromEntries(tools.map((t) => [t.name, t]));
  const plan = por.engine_plan?.inputSchema;
  check("engine_plan aceita `engine` (texto) e `instalados` (booleano), nenhum obrigatório", plan?.properties.engine?.type === "string" && plan.properties.instalados?.type === "boolean" && plan.required.length === 0, JSON.stringify(plan));
  check("engine_import_plan pede só `arquivo`", por.engine_import_plan?.inputSchema.required.join() === "arquivo" && Object.keys(por.engine_import_plan.inputSchema.properties).join() === "arquivo", JSON.stringify(por.engine_import_plan));
  check("engine_verify_release aceita `engine` e `todos`, nenhum obrigatório no esquema (a tool recusa a chamada sem um dos dois)", por.engine_verify_release?.inputSchema.required.length === 0 && Object.keys(por.engine_verify_release.inputSchema.properties).join() === "engine,todos", JSON.stringify(por.engine_verify_release));
  check("as descrições dizem o que cada uma usa: rede (plan, verify) e que o import_plan não instala", /rede/i.test(por.engine_plan?.description ?? "") && /rede/i.test(por.engine_verify_release?.description ?? "") && /não instala/i.test(por.engine_import_plan?.description ?? ""), [por.engine_plan?.description, por.engine_import_plan?.description, por.engine_verify_release?.description].join(" | "));
  check("nenhuma tool nova tem nome de escrita (as _plan só planejam)", !TOOLS.filter((t) => !/_plan$/.test(t.name)).some((t) => /ensure|pin|stop|update|rollback|restaur|fetch|register/i.test(t.name)));
}

console.log("\n== engine_plan com `instalados` ==");
{
  const r = await chama("engine_plan", { instalados: true }, injetado);
  const j = json(r), porNome = Object.fromEntries((j.engines ?? []).map((e) => [e.name, e]));
  check("devolve ok e só os motores instalados que o ensure atualiza (sem o ausente nem o self-managed)", r.result.isError === false && j.ok === true && Object.keys(porNome).sort().join() === "mcp-em-dia,mcp-fixado,mcp-velho", corpo(r));
  check("cada um traz o plano do ensure --dry-run e o texto", porNome["mcp-velho"]?.plan === "atualizar" && porNome["mcp-velho"]?.version === "2.0.0" && /atualizaria v1\.0\.0 → v2\.0\.0/.test(porNome["mcp-velho"]?.detail) && porNome["mcp-em-dia"]?.plan === "reusar" && porNome["mcp-fixado"]?.plan === "reusar" && porNome["mcp-fixado"]?.pinned === "1.0.0", corpo(r));
  check("nada foi baixado, o velho segue na 1.0.0, o ausente não foi criado e não há histórico", baixou.length === 0 && instalado("mcp-velho") === "1.0.0" && !existsSync(homeOf("mcp-novo")) && !existsSync(historico), baixou.join());

  const um = json(await chama("engine_plan", { engine: "mcp-velho" }, injetado));
  check("com `engine` continua como era: o plano de um motor, sem envelope", um.ok === true && um.plan === "atualizar" && !("engines" in um), JSON.stringify(um));
  const falso = json(await chama("engine_plan", { engine: "mcp-velho", instalados: false }, injetado));
  check("`instalados` false com `engine` é o modo de um motor", falso.plan === "atualizar", JSON.stringify(falso));

  const nenhum = await chama("engine_plan", {}, injetado);
  check("sem `engine` nem `instalados`: isError:true dizendo o que passar", nenhum.result.isError === true && /engine/.test(corpo(nenhum)) && /instalados/.test(corpo(nenhum)), corpo(nenhum));
  const ambos = await chama("engine_plan", { engine: "mcp-velho", instalados: true }, injetado);
  check("os dois juntos: isError:true dizendo que não combinam", ambos.result.isError === true && /não combina/.test(corpo(ambos)), corpo(ambos));
  const vazio = await chama("engine_plan", { engine: "" }, injetado);
  check("`engine` vazio é recusado", vazio.result.isError === true, corpo(vazio));

  process.env.ENGINE_KIT_NO_AUTO_UPDATE = "1";
  const manter = json(await chama("engine_plan", { instalados: true }, injetado));
  delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
  const velho = (manter.engines ?? []).find((e) => e.name === "mcp-velho");
  check("com ENGINE_KIT_NO_AUTO_UPDATE o velho aparece como manter, com a versão nova em available", velho?.plan === "manter" && velho.available === "2.0.0", JSON.stringify(velho));
}

console.log("\n== engine_import_plan ==");
{
  const exportado = json(await chama("engine_export", {}, injetado));
  const doc = { ...exportado, engines: [{ name: "mcp-velho", version: "2.0.0" }, { name: "mcp-novo", version: "2.0.0", pin: "2.0.0" }, { name: "mcp-em-dia", version: "2.0.0" }] };
  const arquivo = join(RUN, "documento.json");
  writeFileSync(arquivo, JSON.stringify(doc));
  const r = await chama("engine_import_plan", { arquivo }, injetado);
  const j = json(r), por = Object.fromEntries((j.engines ?? []).map((e) => [e.name, e]));
  check("devolve ok, dryRun e um plano por motor do documento, na ordem dele", r.result.isError === false && j.ok === true && j.dryRun === true && (j.engines ?? []).map((e) => e.name).join() === "mcp-velho,mcp-novo,mcp-em-dia", corpo(r));
  check("atualizar o velho, instalar o novo já com o pin e reusar o que está em dia", por["mcp-velho"]?.plan === "atualizar" && /atualizaria/.test(por["mcp-velho"]?.detail) && por["mcp-novo"]?.pinned === "2.0.0" && /instalaria/.test(por["mcp-novo"]?.detail) && por["mcp-em-dia"]?.plan === "reusar", corpo(r));
  check("não instalou, não fixou, não baixou e não gravou histórico", instalado("mcp-velho") === "1.0.0" && instalado("mcp-novo") === null && !existsSync(homeOf("mcp-novo")) && baixou.length === 0 && !existsSync(historico), baixou.join());

  const ruim = join(RUN, "ruim.json");
  writeFileSync(ruim, JSON.stringify({ ...exportado, engines: [{ name: "mcp-velho", version: "dois" }] }));
  const recusado = await chama("engine_import_plan", { arquivo: ruim }, injetado);
  check("documento inválido é recusado inteiro, com o motivo", recusado.result.isError === true && /versão|x\.y\.z/.test(corpo(recusado)), corpo(recusado));
  const ausente = await chama("engine_import_plan", { arquivo: join(RUN, "nao-existe.json") }, injetado);
  check("arquivo ausente: isError:true dizendo que não leu", ausente.result.isError === true && /não consegui ler/.test(corpo(ausente)), corpo(ausente));
  const pasta = await chama("engine_import_plan", { arquivo: RUN }, injetado);
  check("pasta (ou dispositivo) no lugar do arquivo: isError:true dizendo que não é arquivo comum", pasta.result.isError === true && /não é um arquivo comum/.test(corpo(pasta)), corpo(pasta));
  const checkPasta = await chama("engine_check", { manifest: RUN }, injetado);
  check("engine_check recusa pasta no lugar do manifesto: isError:true dizendo que não é arquivo comum", checkPasta.result.isError === true && /não é um arquivo comum/.test(corpo(checkPasta)), corpo(checkPasta));
  const grande = join(RUN, "grande.json");
  writeFileSync(grande, " ".repeat(1048577));
  const gigante = await chama("engine_import_plan", { arquivo: grande }, injetado);
  check("documento acima de 1 MiB é recusado sem ler", gigante.result.isError === true && /passa de 1048576 bytes/.test(corpo(gigante)), corpo(gigante));
  const traco = await chama("engine_import_plan", { arquivo: "-" }, injetado);
  check("`-` (entrada padrão do CLI) não vale na tool: o servidor fala por ela", traco.result.isError === true && /caminho/.test(corpo(traco)), corpo(traco));
  const semArg = await chama("engine_import_plan", {}, injetado);
  check("sem `arquivo`: isError:true citando o campo", semArg.result.isError === true && /arquivo/.test(corpo(semArg)), corpo(semArg));
}

console.log("\n== engine_verify_release ==");
{
  const pedidos = [];
  const bom = await chama("engine_verify_release", { engine: "mcp-velho" }, { verificarRelease: async (engine) => { pedidos.push(engine); return { ok: true, saida: "motor : mcp-velho v2.0.0\nsha256 : abc OK\nassinatura     : ed25519-sha256-raw OK\n\nOK: a release publicada instala pelo caminho real de um consumidor.\n" }; } });
  const jb = json(bom);
  check("release que confere: ok, o motor e a última linha como resumo", bom.result.isError === false && jb.ok === true && jb.engine === "mcp-velho" && jb.versao === "2.0.0" && /OK: a release publicada/.test(jb.detail) && pedidos.join() === "mcp-velho", corpo(bom));
  const ruim = await chama("engine_verify_release", { engine: "mcp-velho" }, { verificarRelease: async () => ({ ok: false, saida: "motor : mcp-velho v2.0.0\nFALHOU: SHA256 divergente (release=aaa… baixado=bbb…)\n" }) });
  check("release que não confere: isError:true com o motivo do script", ruim.result.isError === true && /SHA256 divergente/.test(corpo(ruim)), corpo(ruim));
  const lancou = await chama("engine_verify_release", { engine: "mcp-velho" }, { verificarRelease: async () => { throw new Error("spawn falhou"); } });
  check("conferência que lança: isError:true com a mensagem, nunca resposta de sucesso", lancou.result.isError === true && /spawn falhou/.test(corpo(lancou)), corpo(lancou));
  const semAssinatura = await chama("engine_verify_release", { engine: "mcp-velho" }, { verificarRelease: async () => ({ ok: true, saida: "motor : mcp-velho v2.0.0\nsha256 : abc OK\nAVISO: motor sem publicKey no registry — integridade verificada, AUTENTICIDADE não.\n" }) });
  check("script que sai 0 sem conferir assinatura não é aprovado: isError:true dizendo que a assinatura não foi conferida", semAssinatura.result.isError === true && /assinatura não foi conferida/.test(corpo(semAssinatura)), corpo(semAssinatura));
  let ativas = 0, picoDeAtivas = 0;
  const lenta = async () => { ativas++; picoDeAtivas = Math.max(picoDeAtivas, ativas); await new Promise((r) => setTimeout(r, 30)); ativas--; return { ok: true, saida: "motor : mcp-velho v2.0.0\nassinatura     : x OK\n" }; };
  await Promise.all([1, 2, 3].map(() => chama("engine_verify_release", { engine: "mcp-velho" }, { verificarRelease: lenta })));
  check("chamadas simultâneas rodam uma conferência por vez (o artefato tem centenas de MB)", picoDeAtivas === 1, `pico de ${picoDeAtivas}`);
  const real = await chama("engine_verify_release", { engine: "motor-que-nao-existe" });
  check("pelo script de verdade, motor fora do manifest: isError:true com o motivo e nada baixado", real.result.isError === true && /não existe no registry/.test(corpo(real)) && baixou.length === 0, corpo(real));
  const semArg = await chama("engine_verify_release", {}, injetado);
  check("sem `engine` nem `todos`: isError:true citando o campo", semArg.result.isError === true && /engine/.test(corpo(semArg)), corpo(semArg));
}

globalThis.fetch = fetchReal;
rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
