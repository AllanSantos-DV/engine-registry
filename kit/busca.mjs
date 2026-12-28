// engine-kit/busca.mjs — a busca de rede das funções opcionais: visível em log e notificação, com prazo, tentativas limitadas e cópia em disco.
import {appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {spawn} from "node:child_process";
import {dirname, join} from "node:path";
import {trustPath} from "./trust.mjs";
import {verifyRoot} from "./diagnose.mjs";

/** O AppUserModelID do Windows PowerShell, registrado em todo Windows: uma notificação sem app instalado precisa de um. */
const APP = String.raw`{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe`;

const escapa = (s) => String(s).replace(/[&<>"]/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);

/** O XML do toast; `fica` usa o cenário que só sai da tela quando o dono dispensa, e ele exige um botão. */
export function xmlDaNotificacao({titulo, texto, fica}) {
  const botao = fica ? `<actions><action activationType="system" arguments="dismiss" content="Dispensar"/></actions>` : "";
  return `<toast${fica ? ' scenario="reminder"' : ""}><visual><binding template="ToastGeneric"><text>${escapa(titulo)}</text><text>${escapa(texto)}</text></binding></visual>${botao}</toast>`;
}

const SCRIPT = [
  "[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime] | Out-Null",
  "[Windows.Data.Xml.Dom.XmlDocument,Windows.Data.Xml.Dom.XmlDocument,ContentType=WindowsRuntime] | Out-Null",
  "$x = New-Object Windows.Data.Xml.Dom.XmlDocument; $x.LoadXml($env:EK_XML)",
  "$t = New-Object Windows.UI.Notifications.ToastNotification $x; $t.Tag = $env:EK_TAG; $t.Group = 'engine-kit'",
  `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${APP}').Show($t)`,
].join("; ");

let fila = Promise.resolve();

/** O texto vindo do servidor numa linha só, sem caractere de controle. */
const limpo = (s) => String(s).replace(/[\x00-\x1f\x7f]+/g, " ");

/**
 * Mostra uma notificação do Windows, em ordem de chamada; a mesma `tag` substitui a anterior. Fora do Windows, ou com `ENGINE_KIT_NO_NOTIFY`, não faz nada.
 * Uma notificação que não sai é dita no `log` e nunca derruba a busca.
 */
export function notificar({titulo, texto, fica, tag}, log = console.error) {
  if (process.platform !== "win32" || process.env.ENGINE_KIT_NO_NOTIFY) return fila;
  const env = {...process.env, EK_XML: xmlDaNotificacao({titulo, texto, fica}), EK_TAG: tag.slice(0, 60)};
  fila = fila.then(() => new Promise((feito) => {
    const falhou = (motivo) => {log(`engine-kit: notificação do Windows não saiu (${motivo}); o aviso está nas linhas acima`); feito();};
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(SCRIPT, "utf16le").toString("base64")], {env, stdio: "ignore", windowsHide: true, timeout: 15_000});
    p.on("error", (e) => falhou(e.message));
    p.on("exit", (code) => (code === 0 ? feito() : falhou(`powershell saiu ${code}`)));
  }));
  return fila;
}

const copiaDe = (url) => join(verifyRoot(), "..", "busca", createHash("sha256").update(url).digest("hex"));

const ler = (arquivo, validar) => {try {return {dados: validar(readFileSync(arquivo, "utf8"))};} catch {return null;}};

function gravarLog(linha) {
  const arquivo = join(dirname(trustPath()), "busca.log");
  mkdirSync(dirname(arquivo), {recursive: true});
  appendFileSync(arquivo, `${new Date().toISOString()} ${linha}\n`);
}

/** Uma tentativa; `final` marca a resposta que repetir não muda. */
async function tentar(url, validar, prazoMs, buscar) {
  try {
    const r = await buscar(url, {signal: AbortSignal.timeout(prazoMs), headers: {"user-agent": "engine-kit", accept: "application/json, text/plain"}});
    if (!r.ok) {
      const limite = r.status === 429 || r.status === 403 && r.headers.get("x-ratelimit-remaining") === "0";
      return {motivo: limite ? `limite de requisições do servidor (HTTP ${r.status})` : `HTTP ${r.status}`, final: limite || r.status < 500};
    }
    const texto = await r.text();
    return {texto, dados: validar(texto)};
  } catch (e) {
    return {motivo: e.name === "TimeoutError" ? `sem resposta em ${prazoMs} ms` : e.cause?.code ?? e.message};
  }
}

/**
 * Os eventos de uma busca (`inicio`, `progresso`, `conclusao`, `falha`): cada um é uma linha no log e no `busca.log`, com o próximo passo, e uma
 * notificação do Windows; conclusão e falha ficam na tela até serem dispensadas.
 */
export function anuncio(recurso, proximoPasso, {log = console.error, avisar = notificar} = {}) {
  return (evento, texto) => {
    const fica = evento === "conclusao" || evento === "falha";
    const passo = evento === "falha" ? proximoPasso : evento === "conclusao" ? "nenhum" : "aguardar";
    texto = limpo(texto);
    const linha = `engine-kit: ${recurso}: ${evento} — ${texto}; próximo passo: ${passo}`;
    log(linha);
    gravarLog(linha);
    avisar({titulo: `engine-kit: ${recurso}`, texto: evento === "falha" ? `${texto}. ${proximoPasso}` : texto, fica, evento, tag: recurso}, log);
  };
}

/**
 * Busca um texto por HTTP de forma visível. Recurso `imutavel` já em disco não vai à rede; o mutável cai na cópia em disco quando a rede falha.
 * @param {string} url
 * @param {object} opts `soDisco` não vai à rede nem anuncia; `recurso` nomeia o que se busca; `proximoPasso` diz o que fazer quando falha; `emUso` diz que o motor do disco continua rodando sem isto
 *   (falha `degradado`, senão `critico`); `validar` transforma o texto e lança no que não serve; `tentativas`, `prazoMs` por tentativa e `pausaMs` entre elas.
 * @returns {Promise<{ok:true, dados:*, origem:"rede"|"disco", estado?:"degradado", reason?:string} | {ok:false, estado:"degradado"|"critico", reason:string}>}
 */
export async function buscarVisivel(url, {recurso, proximoPasso, emUso = false, imutavel = false, soDisco = false, validar = (t) => t, tentativas = 3, prazoMs = 10_000, pausaMs = 500, log = console.error, avisar = notificar, buscar = fetch}) {
  const copia = copiaDe(url), guardado = ler(copia, validar);
  if (imutavel && guardado) return {ok: true, dados: guardado.dados, origem: "disco"};
  if (soDisco) return {ok: false, estado: "degradado", reason: `${recurso}: não consultado nesta execução sem rede`};

  const dizer = anuncio(recurso, proximoPasso, {log, avisar});
  const onde = new URL(url).host;
  dizer("inicio", `buscando em ${onde}`);
  let motivo;
  for (let n = 1; n <= tentativas; n++) {
    if (n > 1) {await new Promise((r) => setTimeout(r, pausaMs)); dizer("progresso", `tentativa ${n} de ${tentativas} depois de: ${motivo}`);}
    const t = await tentar(url, validar, prazoMs, buscar);
    if (t.texto !== undefined) {
      mkdirSync(dirname(copia), {recursive: true});
      writeFileSync(`${copia}.${process.pid}`, t.texto);
      renameSync(`${copia}.${process.pid}`, copia);
      dizer("conclusao", `recebido de ${onde}`);
      return {ok: true, dados: t.dados, origem: "rede"};
    }
    motivo = limpo(t.motivo);
    if (t.final) break;
  }
  const estado = guardado || emUso ? "degradado" : "critico";
  const reason = `${recurso}: ${motivo} (${onde}); ${guardado ? "uso a cópia em disco" : emUso ? "o motor já instalado segue rodando" : "nada instalado cobre a falta"}. ${proximoPasso}`;
  dizer("falha", `${estado}: ${motivo}`);
  return guardado ? {ok: true, dados: guardado.dados, origem: "disco", estado, reason} : {ok: false, estado, reason};
}
