// engine-kit/provision.mjs — PROVISION: garante o motor instalado em <home>/<extractTo>.
// Generalização do provision.mjs do embed-house (medido em produção), agora parametrizado pelo
// descritor do registry. Mantém as garantias que já funcionavam:
//   • SHA256 sidecar OBRIGATÓRIO, fail-closed (ausente/malformado/mismatch = ABORT, não instala);
//   • lock atômico ('wx') para serializar consumidores concorrentes na mesma máquina;
//   • reúso por semver same-major >= (dois consumidores com pins diferentes convergem no maior);
//   • download em fluxo -> .part -> rename atômico (prazo por inatividade); extração em staging -> swap;
//   • shutdown-first (Windows: DLL/EXE em uso impede sobrescrever o diretório).
// NUNCA lança: devolve { ok:false, reason }.
import {mkdirSync, existsSync, renameSync, rmSync, openSync, closeSync, readSync, readFileSync, writeFileSync, unlinkSync, readdirSync, utimesSync, lstatSync} from "node:fs";
import {open} from "node:fs/promises";
import {join, dirname, resolve as resolvePath, relative, isAbsolute} from "node:path";
import {homedir} from "node:os";
import {createHash, randomUUID} from "node:crypto";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {verifyDigest, DEFAULT_ALGORITHM, ko} from "./signature.mjs";
import {checkTrust, trustPath, cmpVer, rollbackReason, noteVersion, firstContactKeys, embeddedEngine, recordSwap, noteAttestation, dropStaleLock, dropFile} from "./trust.mjs";
import {verificarAtestado} from "./sigstore.mjs";
import {RAIZ} from "./sigstore-raiz.mjs";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// No Windows o handle de quem acabou de sair solta um instante depois: rename ocupado repete com backoff, depois lança.
export async function renameRetry(a, b, tries = 8){for (let i = 1; ; await sleep(100 * i++)) try {return renameSync(a, b);} catch (e){if (i >= tries || !/^(EBUSY|EPERM|EACCES)$/.test(e.code)) throw e;}}

/** A versão do registry vira nome de pasta: só semver simples (com pré-release ou metadata) entra num caminho. */
export const SEMVER = /^\d+\.\d+\.\d+([-+][\w.+-]*)?$/;

/** Apaga `p` e tudo sob ele; não falha se não existe. */
export const rmTree = (p) => rmSync(p, {recursive: true, force: true});

/** As pastas `<bin>.old-<pid>.guardada` que o `ensureEngine` deixa quando a volta de versão falha, pelo nome exato; é a única cópia local da versão anterior. */
export const guardadas = (bin, d = dirname(bin)) => {try {return readdirSync(d).map((n) => join(d, n)).filter((p) => p.startsWith(bin) && /^\.old-\d+\.guardada$/.test(p.slice(bin.length)));} catch {return [];}};

/** Linha de log do kit: `[engine-kit] <motor>: <msg>`. */
export const say = (log, engine, msg) => log(`[engine-kit] ${engine.name}: ${msg}`);

/** Recusa uniforme do kit: `{ ok:false, reason:"<motor>: <msg>" }`. */
export const refuse = (engine, msg) => ko(`${engine.name}: ${msg}`);

/** Cria `dir` com `mk` (default `mkdirSync`; o plano do `fetch --dry-run` passa uma conferência que não cria); devolve a recusa, ou undefined se criou. */
export const mkdirRefusal = (dir, engine, mk = mkdirSync) => {try {mk(dir, {recursive: true});} catch (e){return refuse(engine, `não consegui criar ${dir}: ${e?.message || e}`);}};

/** Lock mais velho que isto é considerado ÓRFÃO (processo morreu antes do finally). */
export const LOCK_STALE_MS = 120000;

/**
 * Binário do tar. No Windows, o tar NATIVO (bsdtar, System32) quando existir: um processo aberto a partir de um terminal
 * Git Bash herda o GNU tar do Git na frente do PATH, e o GNU tar lê "C:\..." como host remoto ("Cannot connect to C:
 * resolve failed") — a instalação de QUALQUER motor quebrava só por onde o host foi aberto.
 * @returns {string} caminho do tar nativo ou `"tar"` (PATH).
 */
export function tarBinary({platform = process.platform, systemRoot = process.env.SystemRoot || process.env.windir, exists = existsSync} = {}){const native = platform === "win32" && systemRoot && join(systemRoot, "System32", "tar.exe"); return native && exists(native) ? native : "tar";}

/**
 * Extrai o .tgz sem bloquear o event loop (o heartbeat do lock do `provision` segue durante uma extração longa). Usa o `tar`
 * do sistema (presente por padrão no Windows 10 1803+, macOS e Linux). Se faltar, falha com razão EXPLÍCITA e acionável em vez
 * de um erro cru de spawn — nunca instala pela metade. Falha da extração leva o stderr do tar na razão. Artefato com qualquer link (simbólico ou físico) é recusado pela listagem, antes de extrair.
 * Artefato com `package/package.json` (o layout do `npm pack`) é extraído sem o prefixo `package/`: o `fetch` e a instalação leem o artefato do mesmo jeito.
 * @param {string} tgz arquivo a extrair.
 * @param {string} dest pasta de destino.
 * @param {string[]} [tar] comando e argumentos fixos antes dos do tar (default `[tarBinary()]`; testes injetam um tar falso).
 * @returns {Promise<{ok:true} | {ok:false, reason:string}>} nunca lança.
 */
export async function extractTgz(tgz, dest, tar = [tarBinary()]){const run = (args) => promisify(execFile)(tar[0], [...tar.slice(1), ...args], {windowsHide: true, maxBuffer: 1e9}); try {await run(["--version"]);} catch {return ko("`tar` não encontrado no PATH: instale-o para extrair o artefato.");} try {const l = (await run(["-tvzf", tgz])).stdout; if (/^[lh]/m.test(l)) return ko("link no artefato"); await run(["-xzf", tgz, "-C", dest, ...(/ package\/package\.json\s*$/m.test(l) ? ["--strip-components=1"] : [])]); return {ok: true};} catch (e){return ko(`extração (tar) falhou: ${e?.message || e}`);}
}

/**
 * Tenta claim do lock de provisionamento. Grava o PID para diagnóstico e reclama locks
 * órfãos (sem renovação há mais de `staleMs`, {@link LOCK_STALE_MS} por padrão) — sem isso, um processo morto entre o
 * `openSync` e o `finally` travaria todos os consumidores para sempre. Quem está provisionando renova o mtime (`provision`).
 */
function claimLock(lock, staleMs){
  // o pid gravado no lock é só diagnóstico
for (let i = 0; i < 2; i++) try {const fd = openSync(lock, "wx"); try {writeFileSync(lock, String(process.pid));} catch {} return fd;} catch {if (!i) dropStaleLock(lock, staleMs);} return null;
}

/** `ENGINE_KIT_NO_AUTO_UPDATE` ligado ("1", "true" ou "yes") desliga a troca automática de versão. */
export const autoUpdateEnabled = (env = process.env) => !["1", "true", "yes"].includes(String(env.ENGINE_KIT_NO_AUTO_UPDATE ?? "").toLowerCase());

/** true se a versão instalada serve o pin: MESMO major e >= (protocolo é atado ao major). */
export const satisfiesPin = (installed, pinned) => String(installed).split(".")[0] === String(pinned).split(".")[0] && cmpVer(installed, pinned) >= 0;

/**
 * Grava o artefato em `part` em fluxo, sem nunca tê-lo inteiro em memória, e devolve o sha256 calculado durante o fluxo.
 * O prazo vale por leitura: cada pedaço recebido reinicia a contagem; `idleMs` sem byte aborta (e aciona o `signal` do fetcher).
 * O fetcher devolve um iterável assíncrono de pedaços (o `body` do `fetch`) ou, por compatibilidade, os bytes de uma vez.
 * @returns {Promise<Buffer>} digest sha256 (32 bytes).
 */
async function streamToDisk(fetcher, url, part, idleMs){const ac = new AbortController(), guard = (p) => new Promise((ok, no) => {const t = setTimeout(() => {ac.abort(); no(new Error(`inatividade: ${idleMs} ms sem receber bytes`));}, idleMs); Promise.resolve(p).then(ok, no).finally(() => clearTimeout(t));}), hash = createHash("sha256"), fh = await open(part, "w"); try {const src = await guard(fetcher(url, idleMs, {stream: true, signal: ac.signal})); const it = Symbol.asyncIterator in Object(src) ? src[Symbol.asyncIterator]() : [src][Symbol.iterator](); for (let n; !(n = await guard(it.next())).done;){hash.update(n.value); await fh.appendFile(n.value);}} finally {ac.abort(); await fh.close();} return hash.digest();
}

/**
 * Baixa o artefato para `part` e confere o sidecar SHA256 (obrigatório, fail-closed) sobre o digest do fluxo.
 * @returns {Promise<{digest:Buffer} | {ok:false, reason:string}>}
 */
async function downloadChecked(engine, part, {log, fetcher, idleMs}){let expected; try {expected = String(await fetcher(engine.checksumUrl, 15000)).trim().split(/\s+/)[0].toLowerCase();} catch (e){return refuse(engine, `sha256 sidecar inacessível (${e.status || e.message}) → ABORT (fail-closed)`);} if (!/^[0-9a-f]{64}$/.test(expected)) return refuse(engine, "sha256 sidecar malformado → ABORT"); log(`[engine-kit] baixando ${engine.assetUrl} …`); let digest; try {digest = await streamToDisk(fetcher, engine.assetUrl, part, idleMs);} catch (e){return refuse(engine, `download falhou (${e.status || e.message})`);} const actual = digest.toString("hex"); return actual === expected ? {digest} : refuse(engine, `SHA256 mismatch (esperado ${expected.slice(0, 12)}…, obtido ${actual.slice(0, 12)}…) → ABORT`);
}

/** Tentativas extras de `ENGINE_KIT_RETRY` em falha transitória de rede: 0 (desligado) a 5; valor inválido vale 0. */
export const tentativasDeRede = (env = process.env) => Math.min(Math.max(+env.ENGINE_KIT_RETRY | 0, 0), 5);

/**
 * GET pequeno com prazo total. Com `stream`, devolve o `body` (iterável de pedaços) e o prazo fica a cargo de quem lê, via `signal`.
 * Com `ENGINE_KIT_RETRY`, repete a conexão que caiu, o 5xx e o 429 com espera crescente; 4xx e prazo estourado pelo `signal` de quem chama sobem de primeira.
 */
export async function fetchBuf(url, timeoutMs, {stream, signal} = {}){const extras = tentativasDeRede(); for (let i = 0; ; i++) try {const res = await fetch(url, {signal: signal ?? AbortSignal.timeout(timeoutMs)}); if (!res.ok){const e = new Error(`HTTP ${res.status}`); e.status = res.status; throw e;} return stream ? res.body : Buffer.from(await res.arrayBuffer());} catch (e){if (i >= extras || signal?.aborted || (e.status < 500 && e.status !== 429)) throw e; await sleep(500 * 2 ** i);}
}

/** Registro dos hashes dos arquivos extraídos, gravado dentro da pasta instalada para acompanhar o swap e o rollback. */
export const FILES_MANIFEST = ".engine-kit-files.json";

/** sha256 (hex) de um arquivo lido em pedaços de 1 MiB: um arquivo de GB nunca ocupa esse tamanho em memória. */
function hashFile(p){const h = createHash("sha256"), buf = Buffer.alloc(1 << 20), fd = openSync(p, "r"); try {for (let n; (n = readSync(fd, buf)) > 0;) h.update(buf.subarray(0, n));} finally {closeSync(fd);} return h.digest("hex");}

/** sha256 de cada arquivo sob `dir` (caminho relativo com `/`), exceto o próprio registro. Lança com link (simbólico ou físico) ou outro que não é arquivo nem pasta. */
export function hashTree(dir, sub = ""){const out = {}; for (const d of readdirSync(join(dir, sub), {withFileTypes: true})){const rel = sub ? `${sub}/${d.name}` : d.name; if (d.isDirectory()) Object.assign(out, hashTree(dir, rel)); else if (rel !== FILES_MANIFEST){if (!d.isFile() || lstatSync(join(dir, rel)).nlink > 1) throw Error(`link no artefato: ${rel}`); out[rel] = hashFile(join(dir, rel));}} return out;}

/** Pasta em que o artefato do motor é extraído: `<home>/<extractTo>`. */
export const binDirOf = (engine) => join(engine.homeDir, engine.install.extractTo ?? "bin");

/** Lê a versão instalada a partir do package.json do artefato (se houver). */
export function installedVersion(binDir){try {return JSON.parse(readFileSync(join(binDir, "package.json"), "utf8")).version;} catch {return null;}}

/**
 * AUTENTICIDADE do artefato (Ed25519 hash-then-sign) — o passo que o SHA256 não cobre.
 *
 * O sidecar `.sha256` só prova que o download não corrompeu: quem publica o artefato publica o
 * hash junto, então um artefato TROCADO vem com o hash certo do artefato trocado. A assinatura é
 * o que amarra o artefato a quem detém a chave privada (que nunca sai da máquina do dono).
 *
 * Política, deliberadamente fail-closed e sem meio-termo silencioso:
 *   • `publicKey` declarada no registry  → assinatura é OBRIGATÓRIA (declarar = exigir);
 *   • `signatureRequired:true` sem `publicKey` → manifesto INCONSISTENTE, aborta (não "passa");
 *   • nenhum dos dois → motor ainda não migrado: instala, mas o log SINALIZA (nunca calado).
 *
 * Motor com `install.attestation` no manifest EMBARCADO (registry público) exige o atestado Sigstore no lugar do `.sig`, sem cair para a chave
 * quando ele falha; o registry que omite a política recusa, e a política que ele serve é ignorada.
 *
 * @param {Buffer|null} digest sha256 do artefato (o que a assinatura e o atestado cobrem), calculado durante o download; null com `plano`.
 * @param {boolean} [opts.plano] só as recusas que se sabem sem o artefato e sem gravar a chave: o plano do `fetch --dry-run` as repete. O atestado Sigstore não entra: o sha256 que ele cobre é o do artefato baixado.
 * @returns {Promise<{ok:true, signed:boolean, attested?:true, integradoEm?:string} | {ok:false, reason:string}>} nunca lança.
 */
export async function verifyAuthenticity(engine, digest, {log, fetcher, trustedKeys, sigstoreRaiz = RAIZ, plano}){const publicKey = engine.install?.publicKey, required = engine.install?.signatureRequired === true, algorithm = engine.install?.signatureAlgorithm ?? DEFAULT_ALGORITHM, por = trustedKeys?.[engine.name] ? "consumidor" : "manifest embarcado"; let politica; if (engine.publicRegistry) try {const emb = embeddedEngine(engine.name); politica = emb?.install?.attestation; if (politica && !engine.install?.attestation) return refuse(engine, "registry sem atestado, mas o manifest embarcado deste engine-kit o exige → ABORT (possível comprometimento do registry)"); if (!trustedKeys?.[engine.name] && !(trustedKeys = firstContactKeys(engine.name)) && (publicKey || !emb)) return refuse(engine, `não está no manifest embarcado deste engine-kit → atualize o kit ${publicKey ? "ou fixe a chave (trustedKeys)" : "(o registry também não declara publicKey)"}`);} catch (e){return refuse(engine, `manifest embarcado ilegível (${e.message})`);} if (!publicKey){
    // Chave fixada pelo consumidor e registry sem chave: tirar a publicKey do manifest não pode
    // ser o atalho para instalar sem assinatura.
if (trustedKeys?.[engine.name]) return refuse(engine, `o ${por} fixou uma chave mas o registry não declara publicKey → ABORT (registry pode estar comprometido)`); if (required) return refuse(engine, `registry pede assinatura (signatureRequired) mas não declara publicKey → ABORT (manifesto inconsistente)`); if (politica) return plano ? {ok: true} : verifyAttestation(engine, digest, politica, {log, fetcher, sigstoreRaiz}); say(log, engine, `SEM assinatura no registry — integridade (sha256) verificada, AUTENTICIDADE não`); return {ok: true, signed: false};}

  // A chave veio do MESMO manifest que o kit baixou — sozinha, ela não prova nada contra um
  // registry comprometido. Confronta com a raiz de confiança LOCAL antes de usá-la.
const trust = (plano) => checkTrust(engine.name, publicKey, {trustedKeys, rotation: engine.install?.rotation, plano, por}); let t = trust(true), v; if (!t.ok || plano) return t; if (politica) v = await verifyAttestation(engine, digest, politica, {log, fetcher, sigstoreRaiz}); else {let sig; try {sig = await fetcher(engine.signatureUrl, 15000);} catch (e){return refuse(engine, `sidecar .sig inacessível (${e.status || e.message}) mas o registry declara publicKey → ABORT (fail-closed)`);} v = verifyDigest(digest, sig, publicKey, {algorithm}); if (!v.ok) return refuse(engine, v.reason); say(log, engine, `assinatura Ed25519 CONFERE (${algorithm})`); v = {ok: true, signed: true};} t = v.ok ? trust() : v; if (!t.ok) return t; if (t.rotated) say(log, engine, `chave rotacionada, assinada pela chave anterior${t.saved === false ? ` (NÃO gravada em ${trustPath()})` : ""}`); else if (t.saved === false) say(log, engine, `chave aceita, mas NÃO gravada em ${trustPath()} — o próximo ensure repete o primeiro contato`); else if (t.tofu){const how = trustedKeys?.[engine.name] ? `chave FIXADA pelo ${por} conferiu e foi gravada` : "chave pública gravada na 1ª vez (TOFU)"; say(log, engine, `${how} em ${trustPath()} — trocas futuras serão ABORT`);} return v;
}

/** `attested`, `integradoEm` e `atestado` (repositório, workflow, ref e hora do Rekor) de um resultado que passou pelo atestado; nada nos demais (para espalhar com `...`). */
export const atestadoDe = (r) => (r.attested && {attested: true, integradoEm: r.integradoEm, atestado: r.atestado});

/**
 * Confere o atestado Sigstore do artefato contra a `politica` do manifest embarcado: busca os bundles na API pública de atestados do GitHub
 * (pelo sha256 do artefato) e aceita o primeiro que `verificarAtestado` confirma. Fail-closed: API inacessível, sem atestado ou nenhum conferindo é recusa.
 * @returns {Promise<{ok:true, signed:true, attested:true, integradoEm:string, atestado:{repositorio:string, workflow:string, ref:string, integradoEm:string}} | {ok:false, reason:string}>} nunca lança.
 */
async function verifyAttestation(engine, digest, politica, {log, fetcher, sigstoreRaiz}){const hex = digest.toString("hex"), exige = `o motor exige atestado Sigstore e a API de atestados de ${politica.repositorio}`; let lista; try {lista = JSON.parse(await fetcher(`https://api.github.com/repos/${politica.repositorio}/attestations/sha256:${hex}`, 15000)).attestations;} catch (e){return refuse(engine, `${exige} falhou (${e.status || e.message}) → ABORT (fail-closed)`);} if (!Array.isArray(lista) || !lista.length) return refuse(engine, `${exige} não listou nenhum atestado para sha256:${hex} → ABORT`);

let v; for (const a of lista){v = verificarAtestado({bundle: a?.bundle, digestHex: hex, politica: {emissor: "https://token.actions.githubusercontent.com", ...politica}, raiz: sigstoreRaiz}); if (v.ok) break;} if (!v.ok) return refuse(engine, `nenhum dos ${lista.length} atestado(s) confere com a política de ${politica.repositorio} → ABORT: ${v.reason}`);

const {repositorio, workflow, ref} = v.identidade, integradoEm = v.integradoEm.toISOString(); say(log, engine, `atestado Sigstore CONFERE (${repositorio}, ${workflow}, ${ref}, Rekor ${integradoEm})`); return {ok: true, signed: true, attested: true, integradoEm, atestado: {repositorio, workflow, ref, integradoEm}};
}

/** Chave `<plataforma>-<arquitetura>` desta máquina, a de `platforms` e de `install.byPlatform`. */
export const target = () => `${process.platform}-${process.arch}`;

/** Expande o `~` do começo de um caminho do manifest para o home do usuário. */
export const expandHome = (p) => (p.startsWith("~") ? join(homedir(), p.slice(1).replace(/^[/\\]/, "")) : p);

/**
 * O que o descritor declara de `home`, de `extractTo` (salvo com `semBin`), de `runtime.runtimeFile` e, quando o embarcado tem valor, de `runtime.updatePath` e `runtime.shutdownPath`, e difere do motor `emb` do manifest embarcado: o registry não move a pasta que o kit instala, troca e apaga, nem o anúncio que o religar apaga, nem os endereços do motor que recebem o token (updater e desligamento).
 * `updatePath` e `shutdownPath` são rotas de servidor, comparadas letra a letra (não caminho de arquivo); com o embarcado sem valor o campo fica livre, ainda sob a regra de caminho do servidor local do {@link descritorRecusado}: o motor que ganha o endereço depois não é recusado por um kit antigo. `healthPath` não entra: já mudou em motor publicado (o vox-engine o perdeu).
 * @param {object} engine descritor resolvido, com `homeDir` texto.
 * @param {object=} emb o motor no manifest embarcado; sem ele nada é conferido.
 * @param {boolean=} semBin não confere o `extractTo`.
 * @returns {string|null} o que difere, com o valor declarado e o embarcado; null se nada difere.
 */
export function desvioDoEmbarcado(engine, emb, semBin){if (!emb) return null; const d = [["home", expandHome(String(emb.home)), engine.homeDir], ["extractTo", {...emb.install, ...emb.install?.byPlatform?.[target()]}.extractTo ?? "bin", engine.install?.extractTo ?? "bin"], ...["runtimeFile", "updatePath", "shutdownPath"].map((k) => [`runtime.${k}`, emb.runtime?.[k] ?? "", `${engine.runtime?.[k] ?? ""}`])].find(([, c, x], n) => (n != 1 || !semBin) && (n > 2 ? c && c !== x : relative(c, x))); return d ? `${d[0]} "${d[2]}" difere do embarcado "${d[1]}"` : null;
}

/** `p` (relativo a `home` ou absoluto) fica fora de `home`; o próprio `home` está dentro. */
export const foraDoHome = (home, p) => {const r = relative(home, resolvePath(home, p)); return /^\.\.([\\/]|$)/.test(r) || isAbsolute(r);};

/** Caminho que o Windows lê como outro: barra final, segmento que termina em espaço ou ponto (`.` e `..` valem), `:` (unidade ou fluxo) e nome reservado de dispositivo. */
const RUIM = /(^|[\\/])(?!\.\.?([\\/]|$))[^\\/]*[ .]([\\/]|$)|[\\/]$|:|(^|[\\/])(con|prn|aux|nul|(com|lpt)[1-9])([.\\/]|$)/i;

/**
 * A recusa do descritor que escapa, ou null. O `home` precisa ser texto absoluto e ficar dentro do home do usuário, sem ser ele nem a pasta de estado do kit (a do trust.json, que o religar e o doctor mexem). `extractTo`, `entry` e `runtime.runtimeFile` são recusados
 * se não são texto, se ficam fora do home ou são o próprio home (o kit renomeia, apaga, lança e lê o anúncio ali; `extractTo` igual ao home só vale no motor self-managed, que o kit não instala),
 * ou se casam com {@link RUIM}. O `runtimeFile` também não pode ser o `entry` nem ficar dentro da pasta do artefato (`extractTo`, que o swap troca; no self-managed com `extractTo` igual ao home só vale o `entry`).
 * Com `exigeEntry`, o `name` segue o schema (`^[a-z0-9][a-z0-9-]*$`) e vale o {@link fetchRefusal} (asset e versão semver): viram nome de arquivo e de pasta. `extractTo` não começa com `stage-` (o staging do `provision`).
 * O `entry` também fica dentro de `extractTo` (o `provision` o confere no staging), salvo no motor self-managed, que o kit não instala.
 * Motor do manifest embarcado: o `home`, o `runtime.runtimeFile` e, fora de `soCaminhos`, o `extractTo` (default `bin`) têm de ser os embarcados, e o `runtime.updatePath` e o `runtime.shutdownPath` também quando o embarcado os tem ({@link desvioDoEmbarcado}); o registry não move onde o kit troca, apaga e lê o anúncio, nem os endereços que recebem o token.
 * `shutdownPath`, `updatePath` e `healthPath` (nulo vale como ausente) precisam ser caminho do servidor local: começam com um único `/` e não têm `@`, espaço nem `\` (senão o token mudaria de host ou de porta).
 * @param {object} engine descritor resolvido.
 * @param {boolean} [soCaminhos] confere só o `home`, o `runtimeFile` e os caminhos do servidor.
 * @param {boolean} [exigeEntry] recusa o descritor sem `install.entry` (ou com `install` nulo), que o `provision` e o consumidor do `resolve` juntam a `homeDir`.
 * @returns {{ok:false, reason:string}|null}
 */
export function descritorRecusado(engine, soCaminhos, exigeEntry){const {homeDir: h, home = h ?? ""} = engine, r = engine.runtime ?? {}, i = engine.install ?? {}, u = homedir(), at = (x) => join(h, `${x}`), s = engine.status === "self-managed"; if (typeof h != "string" || !isAbsolute(h) || foraDoHome(u, join(h, ".."))) return refuse(engine, `home "${home}" não fica dentro de ${u}`); if (!relative(h, dirname(trustPath()))) return refuse(engine, `home "${home}" é a pasta de estado do kit`); if (exigeEntry && i.entry == null) return refuse(engine, "install.entry ausente"); if (exigeEntry){const f = /^[a-z0-9][a-z0-9-]*$/.test(engine.name) ? fetchRefusal(engine, 0, 1) : refuse(engine, "nome fora do schema"); if (f) return f;} const l = [i.extractTo ?? "bin", i.entry, r.runtimeFile], bin = at(l[0]), p = l.find((x, n) => x != null && (n > 1 || !soCaminhos) && (typeof x != "string" || RUIM.test(x) || !n && /^stage-/i.test(relative(h, bin)) || foraDoHome(h, !n && s ? x : join(x, "..")) || n == 1 && !s && foraDoHome(bin, at(x)) || n > 1 && (!relative(at(i.entry), at(x)) || relative(h, bin) && !foraDoHome(bin, at(x))))), k = Object.keys(r).find((x) => /Path$/.test(x) && !/^\/(?!\/)[^@\s\\]*$/.test(r[x] ?? "/")); if (p != null || k) return refuse(engine, p != null ? `"${p}" não serve no home ${h}` : `runtime.${k} "${r[k]}" não é caminho do servidor local`); try {const d = desvioDoEmbarcado(engine, embeddedEngine(engine.name), soCaminhos); return d && refuse(engine, `${d}: o registry não decide onde o kit instala e apaga`);} catch (e){return refuse(engine, `manifest embarcado ilegível (${e.message})`);}
}

/**
 * As recusas que valem antes de qualquer byte tocar o disco, as mesmas no `fetchArtifact` e no plano do `fetch --dry-run`: asset que não é nome de arquivo,
 * versão que não é semver e destino dentro do home do motor (o `doctor --fix` trata o artefato ali como sobra e o apagaria), este liberado por `intoHome`.
 * @param {object} engine descritor resolvido.
 * @param {string} dir pasta de destino.
 * @param {boolean} [intoHome] o próprio `provision` grava dentro do home.
 * @returns {{ok:false, reason:string}|null} a recusa, ou null se pode seguir.
 */
export function fetchRefusal(engine, dir, intoHome){const {assetName: a, version: v, name, homeDir} = engine, bad = !/^[A-Za-z0-9][\w.+-]*$/.test(a) || RUIM.test(a) ? `asset "${a}" não é um nome de arquivo` : !SEMVER.test(v) ? `versão "${v}" não é semver (x.y.z)` : !intoHome && !foraDoHome(homeDir, resolvePath(dir)) && `destino ${dir} está dentro do home de ${name} (${homeDir}): o doctor --fix trata o artefato ali como sobra de instalação e o apagaria → escolha outra pasta`; return bad ? refuse(engine, bad) : null;
}

/**
 * Baixa e VERIFICA um artefato sem instalar — o caminho dos motores `self-managed`.
 *
 * Existe para fechar o ovo-e-galinha do primeiro install: um motor que traz o próprio
 * instalador (o `vox-engine` é um app Python com `install.ps1`) não pode se instalar sozinho
 * numa máquina onde ainda não está. Alguém tem de buscar o instalador — e esse alguém estava
 * sendo CADA consumidor, cada um com sua cópia de resolução de release, SHA256 e Ed25519.
 *
 * Aqui o kit faz o que já sabe fazer (integridade + autenticidade fail-closed) e devolve o
 * caminho do arquivo verificado. Quem sabe o que fazer com ele — rodar um instalador, extrair,
 * conferir uma assinatura extra — é o consumidor. O kit não executa nada.
 *
 * O artefato desce em FLUXO para `<assetName>.<sufixo único>.part` (nunca inteiro em memória), com o sha256 calculado no caminho; o
 * `.part` só vira `<assetName>` depois de sha256 e assinatura conferirem, e é apagado se qualquer passo falhar.
 * O prazo é por INATIVIDADE: o download aborta se ficar `idleTimeoutMs` sem receber nenhum byte, e um download lento
 * que continua recebendo não expira por maior que seja. `downloadTimeoutMs` é o nome antigo e vale como `idleTimeoutMs`.
 * `fetcher(url, timeoutMs, { stream, signal })` devolve Buffer/string (sidecars; por compatibilidade, o artefato também)
 * ou, com `stream:true`, um iterável assíncrono de pedaços.
 *
 * `sigstoreRaiz` (default a raiz embutida) é a raiz de confiança do Sigstore; testes injetam uma PKI sintética.
 *
 * @returns {Promise<{ok:true, path:string, version:string, signed:boolean, attested?:true, integradoEm?:string, atestado?:object} | {ok:false, reason:string}>} nunca lança.
 */
export async function fetchArtifact(engine, {log = () => {}, destDir: dir = process.cwd(), idleTimeoutMs, downloadTimeoutMs, fetcher = fetchBuf, trustedKeys, intoHome = false, sigstoreRaiz} = {}){const a = engine.assetName, recusa = fetchRefusal(engine, dir, intoHome) ?? mkdirRefusal(dir, engine); if (recusa) return recusa;

  // .part → rename: nunca entregar um caminho que aponta para download pela metade nem não conferido.
const part = join(dir, `${a}.${randomUUID()}.part`); const dl = await downloadChecked(engine, part, {log, fetcher, idleMs: idleTimeoutMs ?? downloadTimeoutMs ?? 60000}), auth = dl.digest ? await verifyAuthenticity(engine, dl.digest, {log, fetcher, trustedKeys, sigstoreRaiz}).catch((e) => refuse(engine, e.message)) : dl; if (!auth.ok){dropFile(part); return auth;} const out = join(dir, a); try {renameSync(part, out);} catch (e){dropFile(part); return refuse(engine, `não consegui gravar ${out}: ${e?.message || e}`);} log(`[engine-kit] ${engine.name} v${engine.version} verificado`); return {ok: true, path: out, version: engine.version, signed: auth.signed, ...atestadoDe(auth)};
}

/**
 * Garante o motor instalado. `onBeforeReplace` é o gancho de shutdown do MOTOR (o kit nunca
 * adivinha como derrubar um daemon: quem sabe é o descritor/consumidor). A pasta `extractTo` que já existe é do kit se tem o `entry` ou o `.engine-kit-files.json` que o próprio kit grava nela (prova ligada à pasta; a instalação antiga sem o arquivo só vale com o `entry` e o update a grava; a pasta sem o `entry` e sem o arquivo é recusada de propósito); senão é recusada, nunca renomeada nem apagada. O `entry` do artefato é conferido no staging antes do swap: faltando, a instalação anterior fica.
 * @returns {Promise<{ok:true, entryPath:string, version:string, reused?:boolean, installed?:boolean} | {ok:false, reason:string}>}
 */
export async function provision(engine, {log = () => {}, allowNetwork = true, onBeforeReplace, idleTimeoutMs, downloadTimeoutMs, fetcher = fetchBuf, trustedKeys, allowDowngrade, exact, keepPrevious, repair, lockStaleMs = LOCK_STALE_MS, lockWaitMs = lockStaleMs, tar, sigstoreRaiz} = {}){const bad = descritorRecusado(engine, 0, 1); if (bad) return bad; const home = engine.homeDir, binDir = binDirOf(engine), entryPath = join(home, engine.install.entry), lock = join(home, "provision.lock"), serves = (v) => v && (exact ? v === engine.version : engine.runtime?.updatePath || satisfiesPin(v, engine.version));

  // Já instalado? Só reusa se a versão instalada for LEGÍVEL e satisfizer o pin.
  // Versão ilegível (package.json ausente/corrompido = extração interrompida, disco cheio,
  // arquivo truncado) NÃO é motivo para reusar: é estado desconhecido → reprovisiona.
  // Reusar aqui seria fail-open silencioso — o oposto do resto do kit — e congelaria a máquina
  // numa instalação quebrada para sempre, ignorando o pin do registry.
if (!repair && existsSync(entryPath)){const inst = installedVersion(binDir); if (serves(inst)){noteVersion(engine.name, inst); return {ok: true, entryPath, version: inst, reused: true};} if (!inst && engine.status !== "self-managed"){say(log, engine, `instalação em estado desconhecido (versão ilegível) → reprovisionando`); if (!allowNetwork) return refuse(engine, `instalação em estado desconhecido (package.json ausente/corrompido em ${binDir}) e rede desabilitada: sem como reparar`);} else if (inst) say(log, engine, `instalada v${inst} não satisfaz o pin v${engine.version} → atualizando`);}

  // Antes de qualquer teste de rede/estado local: o que o kit NÃO faz com este motor vale
  // independente de como ele está instalado.
  // Motor que traz o PRÓPRIO instalador (ex.: um app com updater embutido). A entrada no registry
  // existe como descritor de registro — release, chave, versão — mas quem instala é ele mesmo.
  // Tentar provisionar aqui daria erro obscuro (o artefato é um instalador, não um tarball de
  // `extractTo`); melhor recusar dizendo QUEM instala.
if (engine.status === "self-managed") return refuse(engine, "é self-managed: instala e atualiza pelo próprio updater, não pelo engine-kit"); if (!allowNetwork) return refuse(engine, "ausente/desatualizado e rede desabilitada"); if (engine.status === "pending-release") return refuse(engine, "ainda não publicou release (status: pending-release)"); const rb = !allowDowngrade && !exact && rollbackReason(engine.name, engine.version); if (rb) return ko(rb); const mk = mkdirRefusal(home, engine); if (mk) return mk; if (existsSync(binDir) && !existsSync(entryPath) && !existsSync(join(binDir, FILES_MANIFEST))) return refuse(engine, `${binDir} existe e não é uma instalação do kit (sem o entry nem ${FILES_MANIFEST}): mova ou apague a pasta para o kit instalar`);

  // LOCK atômico: só um consumidor provisiona; os demais aguardam o resultado dele.
  // Um lock órfão (processo morto) é reclamado por idade — não trava a máquina para sempre.
const lockFd = claimLock(lock, lockStaleMs); if (lockFd === null){for (const fim = Date.now() + lockWaitMs; Date.now() < fim; await sleep(1000)){const inst = existsSync(entryPath) && installedVersion(binDir); if (serves(inst)) return {ok: true, entryPath, version: inst, reused: true};} return refuse(engine, `provision-locked-timeout (outro consumidor está instalando há >${lockWaitMs / 1000}s)`);}

  // O mtime do lock acompanha a vida do processo: download e extração longos não o deixam parecer órfão.
  // se o lock sumiu, a instalação já acabou
const beat = setInterval(() => {const s = Date.now() / 1000; try {utimesSync(lock, s, s);} catch {}}, lockStaleMs / 3).unref(); let tgz; try {
    // 1-3.5) Sidecar SHA256 obrigatório, integridade e AUTENTICIDADE antes de qualquer byte tocar o disco.
const auth = await fetchArtifact(engine, {log, destDir: home, intoHome: true, idleTimeoutMs, downloadTimeoutMs, fetcher, trustedKeys, sigstoreRaiz}); if (!auth.ok) return auth; tgz = auth.path;

    // 4) Extrai em staging e faz o swap (com shutdown-first se já existe).
const staging = join(home, `stage-${engine.version}`); rmTree(staging); mkdirSync(staging, {recursive: true}); const abort = (reason) => {rmTree(staging); return refuse(engine, reason);}, ex = await extractTgz(tgz, staging, tar); if (!ex.ok) return abort(ex.reason);

    // 4.5) VERSÃO — a assinatura prova QUEM publicou o artefato, não QUAL versão ele é. Uma release
    //      antiga, legitimamente assinada, servida no lugar da nova (replay/downgrade) passaria pelo
    //      sha256 e pela Ed25519. O package.json do artefato tem de dizer a versão que o registry pede.
const got = installedVersion(staging); if (got !== engine.version) return abort(`o artefato diz v${got ?? "? (package.json ausente/ilegível)"} e o registry pede v${engine.version} → ABORT`); const m = join(staging, FILES_MANIFEST); try {if (!existsSync(join(staging, relative(binDir, entryPath)))) throw Error(`artefato extraído incompleto (sem ${engine.install.entry})`); rmSync(m, {force: true}); writeFileSync(m, JSON.stringify(hashTree(staging)));} catch (e){return abort(e.message);}

    // A instalação atual sai do caminho por RENAME, não por rmSync: no Windows, com o motor em uso
    // (sem shutdownPath, ou um host segurando o processo), o rmSync apagava metade da pasta antes do
    // EPERM e deixava a máquina sem motor nenhum. O rename falha inteiro ou passa inteiro.
let aside = null, from = installedVersion(binDir); if (existsSync(binDir)){
      // o gancho é best-effort
if (onBeforeReplace) try {await onBeforeReplace();} catch {} aside = `${binDir}.old-${process.pid}`; rmTree(aside); try {await renameRetry(binDir, aside);} catch (e){return abort(`não consegui trocar ${binDir} (${e.code || e.message}): arquivos em uso — feche quem usa o motor e rode de novo; a instalação atual ficou intacta`);}}
    // `extractTo` pode ser ANINHADO (ex.: "runtimes/<motor>", quando o home guarda estado que
    // precisa sobreviver ao swap — pesos, logs). O rename exige o diretório-pai existente: sem
    // isto, funciona na máquina que já tem a pasta e falha justamente na máquina limpa.
mkdirSync(dirname(binDir), {recursive: true}); try {await renameRetry(staging, binDir);} catch (e){
      // o reason abaixo diz onde a instalação anterior ficou
if (aside) try {renameSync(aside, binDir);} catch {} return refuse(engine, `swap falhou (${e.code || e.message})${aside && existsSync(aside) ? `; a instalação anterior está em ${aside}` : ""}`);} if (aside && !keepPrevious) try {rmTree(aside);} catch (e){say(log, engine, `instalado, mas a versão anterior ficou em ${aside} (${e.code || e.message})`);} noteVersion(engine.name, engine.version); noteAttestation(engine.name, auth.atestado); recordSwap(engine.name, from, engine.version, exact ? "version" : from ? "auto-update" : "ensure"); log(`[engine-kit] ${engine.name} instalado em ${binDir} (v${engine.version})`); return {ok: true, entryPath, version: engine.version, installed: true, signed: auth.signed, ...atestadoDe(auth), ...(keepPrevious && aside && {previousDir: aside})};} catch (e){return refuse(engine, `provision falhou: ${e?.message || e}`);} finally {dropFile(tgz); clearInterval(beat); try {closeSync(lockFd); unlinkSync(lock);} catch {}}
}
