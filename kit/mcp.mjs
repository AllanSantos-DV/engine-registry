// engine-kit/mcp.mjs — `engine-kit mcp`: servidor MCP (stdio, JSON-RPC por linha) com os verbos de LEITURA do kit.
// Ferramental: nunca importado por consumidor. Nenhuma tool instala, atualiza, fixa, desliga ou reverte: ensure, pin, stop, update, rollback, fetch e trust --restaurar ficam de fora.
// Leem do disco sem gravar. `engine_doctor` com `plano` só CALCULA o que o `doctor --fix` faria (sobras e ação por motor): nada é apagado, instalado nem religado; `engine_fetch_plan` só CALCULA o que o `fetch` baixaria: nada é baixado nem criado. Falam com o registry engine_plan (um motor, com `version`; todos os instalados; ou, com `de`, os motores de um manifesto de plugin lido do disco) engine_fetch_plan e engine_check com `rede`: a consulta atualiza o cache do descritor em ~/.engine-kit, a única escrita, e nenhum artefato é baixado.
// A exceção é engine_verify_release: baixa o artefato publicado de UM motor (ou, com `todos`, de cada motor instalado, como job) para a pasta de conferência (`verify/` do ENGINE_KIT_HOME), nunca para a instalação, onde fica até o doctor --fix limpar a pasta pela idade.
// O progresso do job (engine_verify_release_job) é só leitura do estado em memória do processo: nada vai para o disco.
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { statSync } from "node:fs";
import { listCommand, ensureCommand, ensureDeCommand, planoEm, instaladosAtualizaveis } from "./ensure.mjs";
import { exportCommand, importCommand } from "./export-import.mjs";
import { historyCommand, checkCommand, trustCommand, pathCommand, urlCommand, reportCommand, infoCommand, versionsCommand } from "./inspect.mjs";
import { ownVersion, autoUpdateEnabled } from "./update.mjs";
import { diagnoseEngines, engineView, planoDoFix } from "./diagnose.mjs";
import { fetchCommand } from "./fetch.mjs";

const VERSOES = ["2025-06-18", "2025-03-26", "2024-11-05"];
const str = (description) => ({ type: "string", description });
const bool = (description) => ({ type: "boolean", description });
const esquema = (properties = {}, required = []) => ({ type: "object", properties, required, additionalProperties: false });

/** As tools expostas: nome, descrição, esquema de entrada e a função que devolve o resultado do verbo. `run(args, opts)` recebe as opções de teste do `handleMessage` (`bundled`, `manifest`, `registryUrl`). */
export const TOOLS = [
  { name: "engine_list", description: "Motores do pacote, plataformas que atendem e o que está instalado aqui (sem rede); com `apps` true acrescenta os apps do manifest.", inputSchema: esquema({ apps: bool("true = acrescenta o campo apps (nome, versão, plataformas e pin de cada app)") }), run: (a, o) => listCommand({ apps: a.apps === true, bundled: o.bundled }) },
  { name: "engine_history", description: "Trocas de versão gravadas nesta máquina, opcionalmente de um motor.", inputSchema: esquema({ engine: str("motor") }), run: (a) => historyCommand(a.engine) },
  { name: "engine_check", description: "Confere o bloco `engines` de um manifesto de plugin contra o instalado; sem rede, a menos que `rede` seja true.", inputSchema: esquema({ manifest: str("caminho do manifesto do plugin"), rede: bool("true = consulta o registry (usa a rede e atualiza o cache do descritor) e diz se a versão publicada satisfaz a faixa do que falta ou está fora dela") }, ["manifest"]), run: (a, o) => { const reason = recusaDoArquivo(a.manifest, "um manifesto de plugin"); return reason ? { ok: false, reason } : checkCommand(a.manifest, { rede: a.rede === true, manifest: o.manifest, registryUrl: o.registryUrl }); } },
  { name: "engine_path", description: "Caminho do executável de um motor instalado e o estado do cli.json dele.", inputSchema: esquema({ engine: str("motor") }, ["engine"]), run: (a) => pathCommand(a.engine) },
  { name: "engine_url", description: "Endereço do daemon vivo de um motor (url, versão, pid); nunca o token.", inputSchema: esquema({ engine: str("motor") }, ["engine"]), run: (a) => urlCommand(a.engine) },
  { name: "engine_trust", description: "O que o trust.json guarda por motor (só chave pública), sem gravar.", inputSchema: esquema({ engine: str("motor") }), run: (a) => trustCommand(a.engine) },
  { name: "engine_doctor", description: "Diagnóstico de cada motor do manifest, como o `doctor --json --local`: estado, detalhe, avisos, pin, vida e ponteiro (sem rede); `engine` limita a um motor, `verify` true confere a integridade dos arquivos instalados (ADULTERADO) e `plano` true acrescenta o plano do `doctor --fix --dry-run` (sobras que apagaria e, por motor, instalar, atualizar, reparar ou pular, com o motivo), só calculado: nada é apagado, instalado nem religado.", inputSchema: esquema({ engine: str("só este motor"), verify: bool("true = confere o sha256 dos arquivos instalados contra o registro da extração (só lê)"), plano: bool("true = acrescenta `plano` { sobras, motores }: o que o doctor --fix faria, sem fazer (sem rede, sem gravar)") }), run: async (a, o) => { if (a.engine === "") { return { ok: false, reason: "argumento engine não pode ser vazio" }; } const d = await diagnoseEngines({ local: true, only: a.engine, verify: a.verify === true, manifest: o.manifest }); if (!d.ok) { return d; } const engines = await Promise.all(d.rows.map(engineView)); return a.plano === true ? { ok: true, engines, plano: planoDoFix(d.rows) } : { ok: true, engines }; } },
  { name: "engine_info", description: "Descritor, versão no manifest, versão instalada, estado, pin, plataformas e release de um motor (sem rede).", inputSchema: esquema({ engine: str("motor") }, ["engine"]), run: (a, o) => infoCommand(a.engine, { bundled: o.bundled }) },
  { name: "engine_versions", description: "Versões que o kit conhece de um motor ou app, da mais nova para a mais velha (sem rede): a do registry (o registry expõe só a versão atual), a instalada e a fixada, cada uma com suas marcas e a release.", inputSchema: esquema({ engine: str("motor ou app") }, ["engine"]), run: (a, o) => versionsCommand(a.engine, { bundled: o.bundled }) },
  { name: "engine_plan", description: "O que o `ensure` faria (instalar, atualizar, reusar ou manter), como o `ensure --dry-run`: de um motor (`engine`, com `version` para uma versão exata, como o `ensure <motor> --version x --dry-run`), de todo motor instalado que o ensure atualiza (`instalados` true, como o `ensure --instalados --dry-run`) ou dos motores que um manifesto de plugin pede (`de`, como o `ensure --de <manifesto> --dry-run`: por motor, `acao` instalaria, atualizaria, reusado, mantido ou pulado). Usa a rede: consulta o registry e atualiza o cache do descritor em ~/.engine-kit; não baixa artefato, não instala e não grava histórico.", inputSchema: esquema({ engine: str("motor"), instalados: bool("true = o plano de cada motor instalado que o ensure atualiza (não combina com `engine`)"), version: str("versão exata a planejar (só com `engine`)"), de: str("caminho do manifesto de plugin (arquivo comum de até 1 MiB): o plano de cada motor do bloco `engines` dele (não combina com `engine`, `instalados` nem `version`)") }), run: (a, o) => {
    const reason = recusaDoPlano(a);
    if (reason) { return { ok: false, reason }; }
    return a.de !== undefined ? planoDoManifesto(a.de, o) : a.instalados === true ? planoDosInstalados(o) : planoDe(a.engine, o, a.version);
  } },
  { name: "engine_import_plan", description: "O que o `import --dry-run` faria com um documento do `export` (arquivo por caminho): instalar, trocar ou fixar cada motor, em ordem. Não instala, não fixa e não baixa artefato; usa a rede só para consultar o registry e atualizar o cache do descritor em ~/.engine-kit. Documento inválido é recusado inteiro.", inputSchema: esquema({ arquivo: str("caminho do documento gerado por engine-kit export (ou pela tool engine_export)") }, ["arquivo"]), run: (a, o) => planoDoDocumento(a.arquivo, o) },
  { name: "engine_fetch_plan", description: "O plano do `fetch --dry-run` para um motor ou app (`engine`), o que o fetch baixaria: versão, nome do artefato, tamanho (só se o descritor informa) e destino, como o `fetch <motor|app> --dry-run`, com as mesmas recusas do fetch (asset, versão, destino dentro do home do motor, pending-release, pin). `version` pede uma versão exata e `dest` a pasta de destino (default: a pasta atual do servidor). Usa a rede só para consultar o registry e atualizar o cache do descritor em ~/.engine-kit; não baixa o artefato e não cria a pasta de destino nem a de conferência.", inputSchema: esquema({ engine: str("motor ou app"), version: str("versão exata a planejar (x.y.z)"), dest: str("pasta de destino do fetch (default: a pasta atual do servidor)") }, ["engine"]), run: (a, o) => { const reason = recusaDoPlano(a) ?? (a.dest === "" ? "argumento dest não pode ser vazio" : undefined); return reason ? { ok: false, reason } : planoDoFetch(a, o); } },
  { name: "engine_verify_release", description: "Confere a release publicada de um motor (`engine`) como um consumidor faria, igual ao `verify-release`, na versão que o manifest deste kit anuncia (a resposta diz qual): baixa o artefato (usa a rede) e confere sha256, versão no pacote e assinatura Ed25519, inclusive que um artefato adulterado é recusado; motor sem publicKey no manifest é recusado, nunca aprovado. Com `todos` true confere cada motor instalado que o kit conhece, como um JOB: devolve na hora { job, engines, pendentes } e o progresso se lê em engine_verify_release_job. Uma conferência por vez, entre motores e entre chamadas. O download vai para a pasta de conferência, nunca para a instalação; pode demorar (até 10 min por motor).", inputSchema: esquema({ engine: str("motor"), todos: bool("true = confere todo motor instalado, como um job (não combina com `engine`)") }), run: (a, o) => {
    const reason = recusaDoModo(a, "todos");
    if (reason) { return { ok: false, reason }; }
    return a.todos === true ? iniciarConferenciaDeTodos(o) : conferirRelease(a.engine, o);
  } },
  { name: "engine_verify_release_job", description: "Progresso de um job de `engine_verify_release` com `todos` true: estado (rodando ou concluido), total, feitos, o resultado de cada motor já conferido (na ordem) e os pendentes. Só lê o estado em memória do servidor (guarda os 20 jobs mais recentes); não usa a rede.", inputSchema: esquema({ job: str("id devolvido por engine_verify_release com todos true") }, ["job"]), run: (a) => progressoDoJob(a.job) },
  { name: "engine_export", description: "O documento do `engine-kit export` (formato, kit e, por motor instalado, nome, versão e pin), o mesmo que o `import -` aceita; só devolve, nunca grava arquivo (sem rede).", inputSchema: esquema(), run: (_a, o) => { const r = exportCommand(undefined, { bundled: o.bundled }); return r.ok ? r.doc : r; } },
  { name: "engine_report", description: "Texto de suporte: kit, Node, plataforma, estado de cada motor (sem rede, sem token nem chave).", inputSchema: esquema(), run: () => reportCommand({ local: true }) },
];

/**
 * Recusa o pedido que não escolhe exatamente um modo: um motor (`engine`) ou todos (a chave booleana `todos`).
 * @param {{engine?:string}} a argumentos da tool.
 * @param {string} todos nome da chave booleana do modo de todos.
 * @returns {string|undefined} o motivo da recusa, ou `undefined` se o pedido é válido.
 */
const recusaDoModo = (a, todos) => a.engine !== undefined && a[todos] === true ? `engine e ${todos} não combinam: passe um ou outro`
  : a.engine === "" ? "argumento engine não pode ser vazio"
  : a.engine === undefined && a[todos] !== true ? `passe engine (um motor) ou ${todos} true (todo motor instalado)` : undefined;

/**
 * Recusa o pedido do engine_plan que não escolhe um modo válido: `de` sozinho, `version` só com `engine`, ou o que `recusaDoModo` cobre. Texto vazio e valor que começa com `-` também são recusados.
 * @param {{engine?:string, instalados?:boolean, version?:string, de?:string}} a argumentos da tool.
 * @returns {string|undefined} o motivo da recusa, ou `undefined` se o pedido é válido.
 */
const recusaDoPlano = (a) => {
  const malformado = (k) => a[k] === "" ? `argumento ${k} não pode ser vazio` : a[k]?.startsWith("-") ? `${k} inválido: ${a[k]}` : undefined;
  if (a.de !== undefined) {
    return malformado("de") ?? (a.engine !== undefined || a.instalados === true || a.version !== undefined ? "de não combina com engine, instalados nem version: passe só de" : undefined);
  }
  return malformado("version") ?? (a.version !== undefined && a.engine === undefined ? "version só vale junto com engine" : recusaDoModo(a, "instalados"));
};

const comDetalhe = (r) => r.ok ? { ...r, detail: planoEm(r) } : r;

const planoDe = async (engine, o, version) => comDetalhe(await ensureCommand(engine, { version, bundled: o.bundled, manifest: o.manifest, registryUrl: o.registryUrl, autoUpdate: autoUpdateEnabled(), dryRun: true }));

const planoDoFetch = async (a, o) => comDetalhe(await fetchCommand(a.engine, { version: a.version, destDir: a.dest, bundled: o.bundled, manifest: o.manifest, registryUrl: o.registryUrl, dryRun: true }));

const planoDosInstalados = async (o) => {
  const lista = instaladosAtualizaveis({ bundled: o.bundled });
  if (!lista.ok) { return lista; }
  const engines = [];
  for (const name of lista.names) { engines.push({ name, ...(await planoDe(name, o)) }); }
  return { ok: engines.every((e) => e.ok), engines };
};

const TAMANHO_MAX_DOCUMENTO = 1048576;

/**
 * Recusa o caminho que não é um arquivo comum legível de até 1 MiB: as tools que leem um arquivo do disco passam por aqui antes do verbo.
 * @param {string} arquivo caminho pedido.
 * @param {string} esperado o que o arquivo deveria ser, para a mensagem do tamanho.
 * @returns {string|undefined} o motivo da recusa, ou `undefined` se o arquivo serve.
 */
const recusaDoArquivo = (arquivo, esperado) => {
  let st;
  try { st = statSync(arquivo); } catch (e) { return `não consegui ler ${arquivo}: ${e.message}`; }
  if (!st.isFile()) { return `${arquivo} não é um arquivo comum`; }
  if (st.size > TAMANHO_MAX_DOCUMENTO) { return `${arquivo} passa de ${TAMANHO_MAX_DOCUMENTO} bytes: ${esperado} é bem menor`; }
};

const planoDoManifesto = async (de, o) => {
  const reason = recusaDoArquivo(de, "um manifesto de plugin");
  if (reason) { return { ok: false, reason }; }
  return ensureDeCommand(de, { bundled: o.bundled, manifest: o.manifest, registryUrl: o.registryUrl, autoUpdate: autoUpdateEnabled(), dryRun: true });
};

const planoDoDocumento = async (arquivo, o) => {
  if (arquivo === "-") { return { ok: false, reason: "arquivo precisa ser um caminho: a entrada padrão do CLI não existe no servidor MCP" }; }
  const reason = recusaDoArquivo(arquivo, "um documento do export");
  if (reason) { return { ok: false, reason }; }
  const r = await importCommand(arquivo, { bundled: o.bundled, manifest: o.manifest, registryUrl: o.registryUrl, autoUpdate: autoUpdateEnabled(), dryRun: true });
  return r.engines ? { ...r, engines: r.engines.map(([name, e]) => ({ name, ...e, ...(e.ok ? { detail: planoEm(e) } : {}) })) } : r;
};

const VERIFY_RELEASE = fileURLToPath(new URL("./verify-release.mjs", import.meta.url));
const PRAZO_VERIFY_MS = 600000;

const verificarReleaseDoScript = (engine) => new Promise((resolve) => {
  execFile(process.execPath, [VERIFY_RELEASE, engine], { windowsHide: true, encoding: "utf8", timeout: PRAZO_VERIFY_MS }, (erro, stdout, stderr) => {
    resolve({ ok: !erro, saida: `${stdout}${stderr}${erro?.killed ? `FALHOU: a conferência passou de ${PRAZO_VERIFY_MS / 60000} min e foi encerrada\n` : ""}` });
  });
});

let filaDeConferencias = Promise.resolve();
const emFila = (tarefa) => { const vez = filaDeConferencias.then(tarefa, tarefa); filaDeConferencias = vez.catch(() => {}); return vez; };

const conferirRelease = async (engine, o) => {
  if (engine.startsWith("-")) { return { ok: false, reason: `engine inválido: ${engine}` }; }
  const { ok, saida } = await emFila(() => (o.verificarRelease ?? verificarReleaseDoScript)(engine));
  const ultima = saida.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? "sem saída";
  if (!ok) { return { ok: false, reason: ultima }; }
  if (!/^assinatura\s*:.*\bOK\b/m.test(saida)) { return { ok: false, reason: `a assinatura não foi conferida (motor sem publicKey no manifest do kit): ${ultima}` }; }
  const versao = /^motor\s*:\s*\S+ v(\S+)/m.exec(saida)?.[1];
  return { ok: true, engine, versao, detail: ultima };
};

const JOBS_GUARDADOS = 20;
const jobsDeConferencia = new Map();

/**
 * Enfileira (na mesma fila de `emFila`) uma conferência por motor instalado que o kit conhece e devolve o job na hora.
 * Falha ou exceção de um motor vira o resultado dele e não impede os outros.
 * @param {object} o opções de teste do `handleMessage`.
 * @returns {{ok:true, job:string, engines:string[], pendentes:number} | {ok:false, reason:string}}
 */
const iniciarConferenciaDeTodos = (o) => {
  const lista = instaladosAtualizaveis({ bundled: o.bundled });
  if (!lista.ok) { return lista; }
  if (lista.names.length === 0) { return { ok: false, reason: "nenhum motor instalado que o kit conheça: nada a conferir" }; }
  const emAndamento = [...jobsDeConferencia].find(([, j]) => !j.concluido);
  if (emAndamento) { return { ok: false, reason: `já há uma conferência de todos em andamento (job ${emAndamento[0]}): espere ela terminar ou consulte-a com engine_verify_release_job` }; }
  const id = randomBytes(4).toString("hex");
  const job = { engines: lista.names, resultados: [], concluido: false };
  jobsDeConferencia.set(id, job);
  if (jobsDeConferencia.size > JOBS_GUARDADOS) { jobsDeConferencia.delete(jobsDeConferencia.keys().next().value); }
  Promise.all(job.engines.map((engine) => conferirRelease(engine, o)
    .catch((e) => ({ ok: false, reason: String(e?.message ?? e) }))
    .then((r) => { job.resultados.push({ engine, ...r }); }))).then(() => { job.concluido = true; });
  return { ok: true, job: id, engines: job.engines, pendentes: job.engines.length };
};

/**
 * @param {string} id job devolvido por `iniciarConferenciaDeTodos`.
 * @returns {{ok:true, job:string, estado:"rodando"|"concluido", total:number, feitos:number, resultados:object[], pendentes:string[]} | {ok:false, reason:string}}
 */
const progressoDoJob = (id) => {
  const job = jobsDeConferencia.get(id);
  if (!job) { return { ok: false, reason: `job desconhecido: ${id}` }; }
  const feitos = new Set(job.resultados.map((r) => r.engine));
  const reprovados = job.resultados.filter((r) => !r.ok).length;
  const base = { job: id, estado: job.concluido ? "concluido" : "rodando", total: job.engines.length, feitos: job.resultados.length, resultados: job.resultados, pendentes: job.engines.filter((e) => !feitos.has(e)) };
  return job.concluido && reprovados ? { ok: false, reason: `${reprovados} de ${job.engines.length} conferências reprovadas`, ...base } : { ok: true, ...base };
};

const reply = (id, result) => ({ jsonrpc: "2.0", id, result });
const fail = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });

/**
 * Responde a uma mensagem JSON-RPC. Notificação (sem `id`) não tem resposta (`null`). Tool com argumento inválido ou verbo que devolve `ok:false` volta como `isError:true` com o motivo.
 * @param {object} msg mensagem já parseada.
 * @param {{bundled?:object, manifest?:object, registryUrl?:string}=} opts injeção de teste, repassada às tools: manifest embarcado, manifest dos motores e registry.
 * @returns {Promise<object|null>}
 */
export async function handleMessage(msg, opts = {}) {
  const { id, method, params } = msg ?? {};
  if (id === undefined || id === null) { return null; }
  if (method === "initialize") {
    const pedida = params?.protocolVersion;
    return reply(id, { protocolVersion: VERSOES.includes(pedida) ? pedida : VERSOES[0], capabilities: { tools: {} }, serverInfo: { name: "engine-kit", version: ownVersion() } });
  }
  if (method === "ping") { return reply(id, {}); }
  if (method === "tools/list") { return reply(id, { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) }); }
  if (method === "tools/call") {
    const tool = TOOLS.find((t) => t.name === params?.name);
    if (!tool) { return fail(id, -32602, `tool desconhecida: ${params?.name}`); }
    const args = params?.arguments ?? {};
    const faltando = tool.inputSchema.required.find((k) => typeof args[k] !== "string" || !args[k]);
    const invalido = Object.keys(args).find((k) => !Object.hasOwn(tool.inputSchema.properties, k));
    const tipoErrado = Object.keys(args).find((k) => Object.hasOwn(tool.inputSchema.properties, k) && typeof args[k] !== tool.inputSchema.properties[k].type);
    if (faltando || invalido || tipoErrado) { return reply(id, { isError: true, content: [{ type: "text", text: faltando ? `argumento obrigatório ausente: ${faltando}` : invalido ? `argumento desconhecido: ${invalido}` : `argumento ${tipoErrado} deve ser ${tool.inputSchema.properties[tipoErrado].type}` }] }); }
    let r;
    try { r = await tool.run(args, opts); } catch (e) { r = { ok: false, reason: String(e?.message ?? e) }; }
    return reply(id, { isError: r.ok === false, content: [{ type: "text", text: typeof r.text === "string" ? r.text : JSON.stringify(r) }] });
  }
  return fail(id, -32601, `método não suportado: ${method}`);
}

/**
 * Serve o MCP: uma mensagem JSON por linha na entrada, uma resposta por linha na saída. Linha que não é JSON recebe o erro -32700.
 * @param {NodeJS.ReadableStream} input
 * @param {{write:(s:string)=>void}} output
 * @returns {Promise<void>} termina quando a entrada fecha.
 */
export async function serve(input = process.stdin, output = process.stdout) {
  const fila = [];
  const rl = createInterface({ input });
  for await (const linha of rl) {
    if (!linha.trim()) { continue; }
    let msg;
    try { msg = JSON.parse(linha); } catch { output.write(`${JSON.stringify(fail(null, -32700, "JSON inválido"))}\n`); continue; }
    fila.push(handleMessage(msg).then((r) => { if (r) { output.write(`${JSON.stringify(r)}\n`); } }));
  }
  await Promise.all(fila);
}
