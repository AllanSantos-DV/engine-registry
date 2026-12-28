// engine-kit/diagnose.mjs — diagnóstico SOMENTE LEITURA de vida e de ponteiro, usado pelo doctor.
// Não sobe nem derruba o motor: lê o runtime que ele anuncia, pergunta o `/health` ao daemon vivo e lê o `cli.json`
// que ele publica (CONTRATO-MOTOR §4). Nunca lança.
import {existsSync, readFileSync, readdirSync, rmSync, statSync} from "node:fs"; import {homedir} from "node:os";
import {basename, dirname, isAbsolute, join, relative} from "node:path"; import {readRuntime} from "./lifecycle.mjs";
import {resolve, platformReason} from "./resolve.mjs";
import {satisfiesPin, installedVersion, binDirOf, guardadas, hashTree, FILES_MANIFEST, LOCK_STALE_MS, SEMVER, autoUpdateEnabled, desvioDoEmbarcado} from "./provision.mjs";
import {pinOf, readTrust, firstContactKeys, failedVersions, lc} from "./trust.mjs";
import {horasDeCarencia, motivoDeCarencia} from "./carencia.mjs";

export const alive = (pid) => {
  if (!(pid > 0)) return false;
  try {process.kill(pid, 0); return true;} catch (e) {return e.code === "EPERM";}
};

/**
 * GET no `healthPath` do motor: 200 e 503 (degradado) são vivo, como no `discover` do cliente.
 * @returns {Promise<{ok:true} | {ok:false, reason:string}>} `reason` = status HTTP, código de rede ou o prazo estourado.
 */
export async function probeHealth(url, path = "/health", timeoutMs = 2000) {
  try {
    const r = await fetch(url + path, {signal: AbortSignal.timeout(timeoutMs)});
    return r.status === 200 || r.status === 503 ? {ok: true} : {ok: false, reason: `HTTP ${r.status}`};
  } catch (e) {return {ok: false, reason: e.name === "TimeoutError" ? `sem resposta em ${timeoutMs}ms` : e.cause?.code ?? e.message};}
}

/**
 * Vida do motor: o arquivo de runtime que ele declara (pid, porta, idade do heartbeat) conferido com o `/health` do daemon e com a versão instalada.
 * Estados: SEM-DECLARAÇÃO (o registry não declara arquivo de runtime), PARADO (sem runtime), ÓRFÃO (o pid não existe mais),
 * TRAVADO (pid existe, mas o `/health` não responde), PID-VIVO (pid existe, mas o anúncio não traz porta válida: `/health` não conferido),
 * VIVO (pid existe e o `/health` responde, inclusive com 401, de quem exige autenticação). `warns` (idade do heartbeat, versão anunciada ≠ instalada) nunca mudam o estado.
 * @param {object} engine
 * @param {{now?:number, timeoutMs?:number}=} opts `timeoutMs` é o prazo do `/health`.
 * @returns {Promise<{state:string, detail:string, warns:string[]}>}
 */
export async function lifeOf(engine, {now = Date.now(), timeoutMs} = {}) {
  const rt = engine.runtime, warns = [];
  if (!rt?.runtimeFile) {return {state: "SEM-DECLARAÇÃO", detail: rt?.transport ? `transporte ${rt.transport}, sem arquivo de runtime` : "motor sem bloco runtime", warns};}
  const data = readRuntime(engine);
  if (!data) {return {state: "PARADO", detail: `sem ${rt.runtimeFile}`, warns};}
  // O mcp-gateway escreve o runtime só no boot: a idade do arquivo não diz nada sobre a saúde dele.
  const limitMs = engine.name === "mcp-gateway" || !rt.heartbeatMs ? 0 : rt.heartbeatMs * 3; let age = "";
  try {
    const ms = now - statSync(join(engine.homeDir, rt.runtimeFile)).mtimeMs, limit = limitMs ? ` (limite ${Math.round(limitMs / 1000)}s)` : "";
    age = `, runtime atualizado há ${Math.round(ms / 1000)}s${limit}`;
    if (limitMs && ms > limitMs) {warns.push(`heartbeat atrasado: runtime atualizado há ${Math.round(ms / 1000)}s${limit}`);}
  } catch { /* o arquivo sumiu entre a leitura e o stat */}
  const where = `pid ${data.pid ?? "?"}${data.port ? `, porta ${data.port}` : ""}${age}`;
  if (!(data.pid && alive(data.pid))) {return {state: "ÓRFÃO", detail: `${where}; o pid não existe mais`, warns};}

  const installed = installedVersion(join(engine.homeDir, engine.install?.extractTo ?? "bin")), announced = String(data.version ?? "").replace(/^v/, "");
  if (announced && installed && announced !== installed) {warns.push(`versão anunciada ${announced} ≠ instalada ${installed}: o daemon roda outra versão que a do disco → engine-kit stop ${engine.name} e suba de novo`);}

  const {port} = data, url = data.url ?? `http://127.0.0.1:${port}`;
  const semUrl = data.url || (port > 0 && port < 65536 && Number.isInteger(port)) ? null : port === undefined ? "o anúncio não traz porta nem url" : `porta inválida ${JSON.stringify(port)} no anúncio`;
  if (semUrl) {return {state: "PID-VIVO", detail: `${where}; /health não conferido: ${semUrl}`, warns};}
  const path = rt.healthPath ?? "/health", h = await probeHealth(url, path, timeoutMs);
  return h.ok || h.reason === "HTTP 401" ? {state: "VIVO", detail: where, warns} : {state: "TRAVADO", detail: `${where}; o pid existe, mas ${path} em ${url} não responde (${h.reason})`, warns};
}

/**
 * Ponteiro `<home>/cli.json`: todo caminho absoluto que o motor publica precisa existir, e o kit
 * avisa quando o ponteiro vive fora da instalação que ele provisionou.
 * Estados: AUSENTE, ILEGÍVEL, QUEBRADO (algum caminho não existe), FORA-DA-INSTALAÇÃO, OK.
 * @returns {{state:string, detail:string}}
 */
export function pointerOf(engine) {
  const file = join(engine.homeDir, "cli.json");
  if (!existsSync(file)) {return {state: "AUSENTE", detail: "o motor ainda não publicou o ponteiro"};}
  let data;
  try {data = JSON.parse(readFileSync(file, "utf8"));}
  catch {return {state: "ILEGÍVEL", detail: `${file} não é JSON válido`};}
  const paths = Object.entries(data).filter(([, v]) => typeof v === "string" && isAbsolute(v));
  const missing = paths.filter(([, v]) => !existsSync(v)).map(([k]) => k);
  if (missing.length) {return {state: "QUEBRADO", detail: `aponta para caminho inexistente: ${missing.join(", ")}`};}
  const binDir = binDirOf(engine);
  const outside = paths.filter(([k, v]) => {
    const rel = relative(binDir, v);
    return k !== "node" && (rel.startsWith("..") || isAbsolute(rel));
  });
  return outside.length
    ? {state: "FORA-DA-INSTALAÇÃO", detail: `${outside.map(([k]) => k).join(", ")} fora de ${binDir}`}
    : {state: "OK", detail: `${paths.length} caminho(s) existem`};
}

const bundled = () => JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")), UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * Sobras que o `provision` deixa quando extração, swap ou remoção falham, só pelos nomes exatos que ele grava: `stage-<semver>` e `<asset>.<uuid>.part` no home,
 * `<bin>.old-<pid>` ao lado do bin. Com `provision.lock` fresco há instalação em curso: nada é sobra.
 * O `.old-<pid>` só é sobra se o pid do nome morreu: o `ensureEngine` guarda a versão anterior ali, sem lock, até o motor novo responder, e a volta precisa dela. Pid morto é sobra mesmo que um consumidor de `provision` com `keepPrevious` ainda quisesse a pasta.
 * Quando a volta falha, o `ensureEngine` renomeia essa pasta para `<bin>.old-<pid>.guardada`: o nome não é só dígitos depois de `.old-`, então nunca entra aqui, e a única cópia boa fica até o dono a mover ou apagar.
 * O descritor do registry não é confiável para caminhos: motor do manifest embarcado cujo home ou `extractTo`, no registry, difere do embarcado não é varrido (`recusa` diz por quê).
 * A pasta de instalação e a da entrada viva nunca são sobra, mesmo com nome de sobra.
 * @param {object} engine descritor resolvido.
 * @param {object=} manifest o embarcado (default: o do pacote); motor fora dele vale só pelos nomes exatos.
 * @returns {{left:string[], recusa?:string}}
 */
export function leftovers(engine, manifest = bundled()) {
  const {name, homeDir} = engine, bin = binDirOf(engine), lock = join(homeDir, "provision.lock"), asset = `${engine.assetName}.`, old = `${basename(bin)}.old-`;
  const desvio = desvioDoEmbarcado(engine, manifest.engines?.find((x) => x.name === name));
  if (desvio) return {left: [], recusa: `${name}: ${desvio}: as sobras não foram varridas`};
  const vivos = [bin, join(homeDir, `${engine.install.entry ?? ""}`)].map((p) => relative(homeDir, p).split(/[\\/]/)[0]);
  try {
    const pid = Number(readFileSync(lock, "utf8"));
    if (Date.now() - statSync(lock).mtimeMs < LOCK_STALE_MS || alive(pid)) return {left: []};
  } catch { /* sem lock legível: nada indica instalação em curso */ }
  const ls = (dir, isLeft) => {try {return readdirSync(dir).filter(isLeft).map((n) => join(dir, n));} catch {return [];}};
  return {left: [
    ...ls(homeDir, (n) => !vivos.includes(n) && ((n.startsWith("stage-") && SEMVER.test(n.slice(6))) || (n.startsWith(asset) && n.endsWith(".part") && UUID.test(n.slice(asset.length, -5))))),
    ...ls(dirname(bin), (n) => n.startsWith(old) && /^\d+$/.test(n.slice(old.length)) && !alive(+n.slice(old.length))),
  ]};
}

/**
 * Apaga as sobras do plano, relendo cada uma na hora (a mesma regra de {@link leftovers} e {@link staleVerify}): entre o diagnóstico e a remoção um `provision` pode ter tomado o lock e recriado o mesmo
 * `stage-<semver>`, um `fetch` pode ter reescrito o cache de conferência e o pid de um `.old-` pode ter voltado a viver; o que não é mais sobra fica ("mantido"). Resta só o intervalo entre essa leitura e o `rmSync`:
 * o `provision` é o único que cria o lock (`openSync(lock, "wx")`, helper não exportado do runtime), então o doctor só o lê.
 * @param {object[]} rows linhas do diagnóstico que geraram `sobras`.
 * @param {string[]} sobras caminhos do plano ({@link planoDoFix}).
 * @returns {number} quantas remoções falharam.
 */
export function limparSobras(rows, sobras, log = console.log) {
  let n = 0;
  for (const p of sobras) {
    const r = rows.find((x) => x.left?.includes(p)), ainda = (r ? leftovers(r.engine).left : staleVerify()).includes(p);
    try {if (ainda) rmSync(p, {recursive: true, force: true}); log(`  ${ainda ? "removido" : "mantido (em uso)"} ${p}`);} catch (e) {n++; log(` FALHA ${p} — ${e.message}`);}
  }
  return n;
}

/** Hooks do neural-link no config global: um `_dispatcher-<Evento>.json` por evento (convenção do próprio motor, gravada pelo `install()`). */
function hooksOf() {
  const dir = join(homedir(), ".copilot", "hooks");
  try {
    const events = readdirSync(dir).filter((n) => n.startsWith("_dispatcher-") && n.endsWith(".json")).map((n) => n.slice(12, -5));
    return {registered: events.length > 0, events};
  } catch {return {registered: false, events: []};}
}

/** Versão que o histórico marca como volta e que o registry ainda oferece ao motor instalado, a regra do `ensureEngine`; undefined se não há. */
export const quarantineOf = (name, offered, installed) => installed && !satisfiesPin(installed, offered) && failedVersions(name).includes(offered) ? {version: offered} : undefined;

/** Recusa de um nome que o manifest embarcado não traz: só um kit mais novo o conhece. `verbo` é o comando que o dono rodou. */
export const foraDoManifest = (name, verbo) => `motor "${name}" não está no manifest deste engine-kit → atualize o kit (npx engine-kit@latest ${verbo} ${name})`;

/** O aviso de uma versão em quarentena, o mesmo no doctor, no info e no plano do ensure. */
export const quarantineWarn = (version) => `v${version} em quarentena: não subiu aqui; sai com versão nova ou --version ${version}`;

export const SEM_ACAO = ["OK", "SELF-MANAGED", "FIXADO", "SEM-BUILD", "SEM-RELEASE"];

/** Raiz estável das conferências de artefato; o `verify-release` põe aqui o asset baixado. */
export const verifyRoot = () => join(process.env.LOCALAPPDATA || join(homedir(), ".cache"), "engine-kit", "verify");

/** Maior mtime de `p` e de tudo sob ele: o tar escreve fundo na árvore sem tocar a pasta de cima, então só o mtime dela não diz se há extração em curso. */
const maisNovo = (p) => {const s = statSync(p); return s.isDirectory() ? Math.max(s.mtimeMs, ...readdirSync(p).map((n) => maisNovo(join(p, n)))) : s.mtimeMs;};

/**
 * Entradas do cache de conferência (`verifyRoot`) cuja árvore inteira é mais velha que o lock de instalação: um `fetch` em curso escreve agora, e o cache se refaz sob demanda.
 * Entrada que some ou não abre durante a leitura fica (não é dada como velha).
 * @returns {string[]} caminhos a remover.
 */
export function staleVerify(now = Date.now()) {
  const root = verifyRoot();
  let names;
  try {names = readdirSync(root);} catch {return [];}
  return names.map((n) => join(root, n)).filter((p) => {try {return now - maisNovo(p) > LOCK_STALE_MS;} catch {return false;}});
}

/**
 * Confere a pasta instalada contra os hashes gravados na extração: arquivo alterado ou sumido é ADULTERADO.
 * Arquivos novos não contam: a conferência olha só os arquivos do registro. Instalação anterior ao registro volta SEM-REGISTRO; registro que não é um objeto não vazio de caminho → sha256 volta ILEGÍVEL.
 * Nunca lança.
 * @returns {{state:"OK"|"ADULTERADO"|"SEM-REGISTRO"|"ILEGÍVEL", detail:string, changed?:string[], missing?:string[]}}
 */
export function verifyInstall(engine) {
  const bin = binDirOf(engine);
  let expected;
  try {expected = JSON.parse(readFileSync(join(bin, FILES_MANIFEST), "utf8"));}
  catch (e) {return e.code === "ENOENT" ? {state: "SEM-REGISTRO", detail: "instalação anterior ao registro de hashes: reprovisionar para poder conferir"} : {state: "ILEGÍVEL", detail: `registro de hashes corrompido: ${e.message}`};}
  const hashes = expected && typeof expected === "object" && !Array.isArray(expected) ? Object.values(expected) : [];
  if (!hashes.length || !hashes.every((h) => typeof h === "string")) return {state: "ILEGÍVEL", detail: "registro de hashes inválido: esperava caminho → sha256"};
  let actual;
  try {actual = hashTree(bin);} catch (e) {return {state: "ILEGÍVEL", detail: `não consegui ler ${bin}: ${e.message}`};}
  const files = Object.keys(expected), missing = files.filter((f) => !(f in actual)), changed = files.filter((f) => f in actual && actual[f] !== expected[f]);
  return missing.length || changed.length
    ? {state: "ADULTERADO", detail: [...changed.map((f) => `alterado: ${f}`), ...missing.map((f) => `ausente: ${f}`)].join("; "), changed, missing}
    : {state: "OK", detail: `${files.length} arquivo(s) conferem`};
}

/**
 * Concilia os motores do manifest com o disco, sem baixar nem alterar nada (o que o `engine-kit doctor` mostra).
 * Estados: OK, AUSENTE, DESATUALIZADO, ADULTERADO (com `verify`), FIXADO, FORA DO PIN, ILEGÍVEL, SELF-MANAGED, SEM-BUILD (motor sem build para esta plataforma), SEM-RELEASE (entrada `pending-release`), ERRO. Nunca lança.
 * @param {{only?:string, local?:boolean, soDisco?:boolean, verify?:boolean, registryUrl?:string, manifest?:object}=} opts `local` usa o manifest em vez do publicado; `soDisco` (default `local`) não busca na rede a data da release;
 *        `verify` confere os hashes dos arquivos instalados (estado ADULTERADO); `manifest` default = o embarcado no pacote.
 * @returns {Promise<{ok:true, rows:object[]} | {ok:false, reason:string}>}
 */
export async function diagnoseEngines({only = null, local = false, soDisco = local, verify = false, registryUrl, manifest} = {}) {
  try {
    manifest ??= bundled(); readTrust(); horasDeCarencia();
  } catch (e) {return {ok: false, reason: e.message};}
  const names = (manifest.engines ?? []).map((e) => e.name).filter((n) => !only || n === only);
  if (only && names.length === 0) {return {ok: false, reason: `motor "${only}" não existe no manifest`};}

  const rows = [];
  for (const name of names) {
    // `refresh`: diagnóstico com cache velho mente — dizer "atualizado" olhando um descritor vencido é pior do que não diagnosticar.
    const opts = {allowNetwork: !local, manifest: local ? manifest : undefined, refresh: !local, registryUrl}; let r = await resolve(name, opts);
    const latest = r.engine?.version, pin = r.ok && r.engine.status !== "self-managed" && pinOf(name);
    if (pin && pin !== latest) {r = await resolve(name, {...opts, version: pin});}
    if (!r.ok) {rows.push({name, state: "ERRO", detail: r.reason}); continue;}

    const engine = r.engine; const present = existsSync(join(engine.homeDir, engine.install.entry));
    const inst = present ? installedVersion(binDirOf(engine)) : null;

    let state, detail, semBuild;
    // O doctor não opina sobre a versão: olhar o disco pelo caminho do manifest daria "ausente" para um motor instalado em outro lugar.
    if (engine.status === "self-managed") {state = "SELF-MANAGED"; detail = `v${engine.version} no registry — atualiza pelo próprio updater`;}
    else if ((semBuild = platformReason(engine))) {state = "SEM-BUILD"; detail = semBuild;}
    else if (engine.status === "pending-release") {state = "SEM-RELEASE"; detail = `v${engine.version} ainda sem release publicada`;}
    else if (pin && inst === pin) {state = "FIXADO"; detail = `v${pin} fixado (registry v${latest}) → engine-kit unpin ${name} volta a atualizar`;}
    else if (!present) {state = "AUSENTE"; detail = `baixar v${engine.version}`;}
    else if (!inst) {state = "ILEGÍVEL"; detail = "instalado, mas package.json ausente/corrompido → reprovisionar";}
    else if (pin) {state = "FORA DO PIN"; detail = `v${inst} → v${pin} fixada`;}
    else if (satisfiesPin(inst, engine.version)) {state = "OK"; detail = `v${inst} satisfaz o pin v${engine.version} → reusar`;}
    else if (engine.runtime?.updatePath) {state = "OK"; detail = `v${inst} (registry v${engine.version}) → o motor atualiza pelo próprio updater`;}
    else {state = "DESATUALIZADO"; detail = `v${inst} → v${engine.version}`;}
    let integrity;
    if (verify && inst && engine.status !== "self-managed" && !engine.runtime?.updatePath) {
      integrity = verifyInstall(engine);
      if (integrity.state === "ADULTERADO") {state = "ADULTERADO"; detail = `v${inst} em disco difere do que foi extraído (${integrity.detail}) → doctor --fix reinstala`;}
      else if (integrity.state === "ILEGÍVEL") {state = "ILEGÍVEL"; detail = `v${inst}: conferência impossível (${integrity.detail}) → doctor --fix reinstala`;}
    }
    const quarantined = pin ? undefined : quarantineOf(name, engine.version, inst);
    const adiado = !pin && !quarantined && !semBuild && autoUpdateEnabled() ? await motivoDeCarencia(name, engine, inst, {soDisco}) : undefined;
    const warns = [];
    if (!local && engine.offline) warns.push(engine.staleCache ? "registry fora do ar: descritor do cache vencido" : "registry não consultado nesta execução");
    const gravado = readTrust()[name], known = gravado?.publicKey;
    if (known && engine.install.publicKey && lc(known) !== lc(engine.install.publicKey) && !engine.install.rotation) warns.push("chave do registry ≠ chave gravada em trust.json e sem rotação assinada: o próximo ensure/--fix aborta");
    const first = !known && !registryUrl && firstContactKeys(name)?.[name];
    if (first && engine.install.publicKey && lc(first) !== lc(engine.install.publicKey) && !engine.install.rotation) warns.push("chave do registry ≠ chave embarcada no kit: o próximo ensure/--fix aborta já na primeira instalação (rotação chega com npx engine-kit@latest)");
    if (quarantined) warns.push(quarantineWarn(quarantined.version));
    const {left, recusa: recusaSobras} = engine.status === "self-managed" ? {left: []} : leftovers(engine, manifest);
    if (recusaSobras) warns.push(recusaSobras);
    if (left.length) warns.push(`${left.length} sobra(s) de instalação interrompida em ${engine.homeDir}: doctor --fix as remove`);
    for (const g of guardadas(binDirOf(engine))) warns.push(`guardada: ${g} — única cópia local da versão anterior; engine-kit rollback ${name}`);
    rows.push({name, state, detail, warns, integrity, installed: inst, engine, pin, quarantined, adiado, left, recusaSobras, attestation: inst ? gravado?.attestation : undefined, hooks: name === "neural-link" ? hooksOf() : undefined, needsWork: !SEM_ACAO.includes(state), engineEm: (version) => resolve(name, {...opts, version})});
  }
  return {ok: true, rows};
}

/** O atestado Sigstore gravado na instalação (`{repositorio, workflow, ref, integradoEm}`) em uma linha, como o `info` e o `doctor` o mostram. */
export const atestadoTexto = ({repositorio, workflow, ref, integradoEm}) => `${repositorio}, ${workflow}, ${ref} (Rekor ${integradoEm})`;

/** Linhas de detalhe de uma linha de `diagnoseEngines` (avisos, vida, ponteiro, stop, integridade, atestado, hooks), como o doctor e o `doctor --report` as mostram. */
export async function detailLines(row) {
  const v = await engineView(row);
  return [
    ...v.warns.map((w) => `aviso: ${w}`),
    ...(v.life ? [`vida: ${v.life.state} (${v.life.detail})`, ...v.life.warns.map((w) => `aviso: ${w}`), `ponteiro cli.json: ${v.pointer.state} (${v.pointer.detail})`, `stop: ${v.stoppable ? `suportado (engine-kit stop ${row.name})` : "não declarado no registry"}`] : []),
    ...(v.integrity ? [`integridade: ${v.integrity.state} (${v.integrity.detail})`] : []),
    ...(row.attestation ? [`atestado: ${atestadoTexto(row.attestation)}`] : []),
    ...(v.hooks ? [`hooks: ${v.hooks.registered ? `registrados (${v.hooks.events.join(", ")})` : "não registrados → engine-kit ensure neural-link --register"}`] : []),
  ];
}

/** Linha de `diagnoseEngines` no formato do `engine-kit doctor --json`. */
export async function engineView({name, state, detail, warns, pin, engine, hooks, integrity}) {
  return {
    name, state, detail, warns: warns ?? [], pin: pin || null,
    ...(engine && engine.status !== "self-managed" ? {life: await lifeOf(engine), pointer: pointerOf(engine), stoppable: Boolean(engine.runtime?.shutdownPath)} : {}),
    ...(hooks ? {hooks} : {}),
    ...(integrity ? {integrity: {state: integrity.state, detail: integrity.detail}} : {}),
  };
}

/** Recusa de `--dry-run` fora do `doctor --fix`, a mesma no cli e no doctor. */
export const DRY_RUN_SEM_FIX = "--dry-run só vale com --fix: engine-kit doctor --fix --dry-run mostra o que o --fix faria, sem alterar nada";

/** Recusa de `--json` com `--fix` sem `--dry-run`, a mesma no cli e no doctor. */
export const JSON_FIX_SEM_DRY_RUN = "--json e --fix não combinam: o --fix imprime o progresso, não JSON (--fix --dry-run --json devolve o plano)";

/**
 * O que o `doctor --fix` faz com uma linha de `diagnoseEngines` que pede ação (`needsWork`): a decisão que o doctor aplica e o `--dry-run` mostra.
 * `pular` = desatualizado com a atualização automática desligada ou em carência de release, ou versão oferecida em quarentena; `falha` marca o pulo que o `--fix` conta como falha
 * (ADULTERADO ou ILEGÍVEL em quarentena, ou ILEGÍVEL sem versão instalada conhecida com a atualização automática desligada) e `por` diz qual dos dois pulos foi.
 * @param {object} row linha de `diagnoseEngines`.
 * @param {boolean} autoUpdate `autoUpdateEnabled()` (false = `ENGINE_KIT_NO_AUTO_UPDATE`).
 * Com `ENGINE_KIT_NO_AUTO_UPDATE` o reparo reinstala a versão instalada (`versao`), não a do registry; sem versão instalada conhecida nem pin, pula.
 * @returns {{acao:"instalar"|"atualizar"|"reparar"|"pular", motivo:string, falha?:true, por?:"auto-update"|"quarentena"|"carencia", versao?:string}}
 */
export function decisaoDoFix(row, autoUpdate) {
  const q = row.quarantined?.version, reparo = ["ADULTERADO", "ILEGÍVEL"].includes(row.state);
  if (row.state === "DESATUALIZADO" && !autoUpdate) {return {acao: "pular", por: "auto-update", motivo: `ENGINE_KIT_NO_AUTO_UPDATE desliga a troca de versão; engine-kit ensure ${row.name} --version ${row.engine.version} atualiza de propósito`};}
  if (q) {return reparo ? {acao: "pular", por: "quarentena", falha: true, motivo: `${row.state} e v${q} em quarentena: nada foi reparado (--version ${q} reinstala)`} : {acao: "pular", por: "quarentena", motivo: `v${q} em quarentena (--version ${q} força)`};}
  if (row.state === "DESATUALIZADO" && row.adiado) return {acao: "pular", por: "carencia", motivo: row.adiado};
  const fixa = reparo && (!autoUpdate || row.adiado) && !row.pin;
  if (fixa && !row.installed) return {acao: "pular", por: "auto-update", falha: true, motivo: `${row.state} e versão instalada desconhecida (ENGINE_KIT_NO_AUTO_UPDATE): engine-kit ensure ${row.name} --version <v> instala de propósito`};
  const versao = fixa && row.installed !== row.engine.version ? row.installed : undefined;
  return {acao: reparo ? "reparar" : row.installed ? "atualizar" : "instalar", motivo: row.detail + (versao ? ` (${row.adiado ?? "ENGINE_KIT_NO_AUTO_UPDATE"}: reinstala v${versao})` : ""), ...(versao && {versao})};
}

/**
 * O plano do `doctor --fix`, sem executar nada: as sobras que ele apagaria (as `left` de cada motor mais o cache de conferência vencido) e a ação por motor
 * que pede ação (a de `decisaoDoFix`; motor sem ação e em ERRO ficam de fora) e, só se houver, as `recusas` da varredura de sobras ({@link leftovers}), que o `--fix` conta como falha.
 * Só lê: não instala, não baixa, não apaga nem derruba daemon.
 * @param {object[]} rows linhas de `diagnoseEngines`.
 * @param {{autoUpdate?:boolean}=} opts `autoUpdate` default `autoUpdateEnabled()`.
 * @returns {{sobras:string[], motores:{name:string, acao:string, motivo:string, falha?:true}[], recusas?:string[]}}
 */
export function planoDoFix(rows, {autoUpdate = autoUpdateEnabled()} = {}) {
  const recusas = rows.flatMap((r) => r.recusaSobras ?? []);
  return {
    sobras: [...rows.flatMap((r) => r.left ?? []), ...staleVerify()],
    motores: rows.filter((r) => r.needsWork).map((r) => {const {por, ...d} = decisaoDoFix(r, autoUpdate); return {name: r.name, ...d};}),
    ...(recusas.length && {recusas}),
  };
}
