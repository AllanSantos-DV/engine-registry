// test-sigstore-verificador.mjs — `verificarAtestado` (kit/sigstore.mjs) confere um bundle Sigstore só com node:crypto e recusa o que não prova a origem.
//
// O que precisa ser verdade:
//   • o bundle REAL de procedência do npm (engine-kit@0.2.22, tests/fixtures/sigstore) é aceito com a identidade que o certificado declara,
//     contra a raiz embutida e sem olhar o relógio (a folha dura 10 min: a validade é medida no integratedTime do Rekor);
//   • cada adulteração do bundle real é recusada com o motivo da etapa que a pega: sujeito, envelope, SET, cadeia e política;
//   • o que o log real não deixa adulterar (assinatura DSSE, validade da folha e da intermediária, kind do log, usos da chave, chave do Rekor)
//     é provado numa PKI sintética gerada aqui, que também prova o caminho feliz sem depender do bundle real;
//   • entrada ruim (JSON malformado, mediaType desconhecido, só publicKey, sem tlogEntries, nada) devolve { ok:false, reason } e nunca lança.
// Hermético: HOME isolado, nenhuma rede (fixture em disco), nenhum processo filho.
//
//   node tests/test-sigstore-verificador.mjs
import "./_tmp.mjs";
import { createHash, createPublicKey, randomBytes, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EMISSOR, FUL, ID, T0, atestado, b64, der, ext, novaPki, par, sha256hex, utf8 } from "./_sigstore-sintetico.mjs";

const RUN = mkdtempSync(join(tmpdir(), "ee-sigs-"));
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN });
process.on("exit", () => rmSync(RUN, { recursive: true, force: true }));

const { verificarAtestado } = await import("../kit/sigstore.mjs");
const { RAIZ } = await import("../kit/sigstore-raiz.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const recusado = (name, r, motivo) => check(name, r.ok === false && motivo.test(r.reason), JSON.stringify(r).slice(0, 300));
const clone = (o) => structuredClone(o);

// ── o bundle real ─────────────────────────────────────────────────────────────────────────────────
const REAL = JSON.parse(readFileSync(new URL("./fixtures/sigstore/engine-kit-0.2.22-slsa.bundle.json", import.meta.url), "utf8"));
const DECLARACAO = JSON.parse(Buffer.from(REAL.dsseEnvelope.payload, "base64"));
const DIGEST = DECLARACAO.subject[0].digest.sha512;
const WF = DECLARACAO.predicate.buildDefinition.externalParameters.workflow;
const POLITICA = { emissor: EMISSOR, repositorio: WF.repository.replace("https://github.com/", ""), workflow: WF.path.split("/").pop(), refs: [WF.ref] };
const AGORA = new Date("2026-12-17T00:00:00Z");
const real = (over = {}) => verificarAtestado({ bundle: REAL, digestHex: DIGEST, politica: POLITICA, raiz: RAIZ, agora: AGORA, ...over });

{
  const r = real();
  check("bundle real do npm é aceito com a identidade do certificado", r.ok === true, JSON.stringify(r));
  check("a identidade devolvida é a que a procedência assinada declara (repositório, workflow, ref, commit, runner hospedado)",
    r.ok && r.identidade.emissor === EMISSOR && r.identidade.repositorio === POLITICA.repositorio && r.identidade.workflow === POLITICA.workflow
      && r.identidade.ref === WF.ref && r.identidade.sha === DECLARACAO.predicate.buildDefinition.resolvedDependencies[0].digest.gitCommit && r.identidade.runner === "github-hosted",
    JSON.stringify(r.identidade));
  check("a hora e o índice vêm do Rekor", r.ok && r.integradoEm.toISOString() === "2026-12-16T20:14:03.000Z" && r.logIndex === 4441606696, JSON.stringify(r));
  check("o bundle em texto JSON ou em Buffer vale o mesmo que o objeto", real({ bundle: JSON.stringify(REAL) }).ok && real({ bundle: Buffer.from(JSON.stringify(REAL)) }).ok);
  check("digest em maiúsculas casa", real({ digestHex: DIGEST.toUpperCase() }).ok);
  recusado("política sem workflow ou sem refs é recusada (política frouxa não vale)", real({ politica: { emissor: EMISSOR, repositorio: POLITICA.repositorio } }), /identidade: política precisa/);
  recusado("política com refs como texto é recusada (nada de casamento por substring)", real({ politica: { ...POLITICA, refs: "refs/heads/main" } }), /identidade: política precisa/);
  recusado("verificarAtestado(null) devolve ok:false sem lançar", verificarAtestado(null), /^configuração: raiz de confiança/);
  recusado("raiz ausente é erro de configuração, não atestado ilegível", real({ raiz: undefined }), /configuração: raiz de confiança/);
  recusado("mediaType da cadeia de protótipos (__proto__) é recusado como desconhecido", real({ bundle: { ...clone(REAL), mediaType: "__proto__" } }), /mediaType desconhecido/);
  check("a validade dos certificados é a do log, não a do relógio: anos depois da folha de 10 min vencer, o bundle segue aceito", real({ agora: new Date("2030-01-01T00:00:00Z") }).ok);

  const esc = real({ bundle: { ...clone(REAL), mediaType: "\u001b[31mvermelho\u202e" } });
  check("motivo que ecoa campo do bundle sai sem caracteres de controle (ESC, bidi)", esc.ok === false && /mediaType desconhecido/.test(esc.reason) && !/\p{C}/u.test(esc.reason), JSON.stringify(esc.reason));
  const jsonEsc = real({ bundle: "{\u001b[31m" });
  check("motivo de erro interno que ecoa a entrada (JSON malformado) também sai limpo", jsonEsc.ok === false && /ilegível ou entrada inválida/.test(jsonEsc.reason) && !/\p{C}/u.test(jsonEsc.reason), JSON.stringify(jsonEsc.reason));
}

// ── mutações do bundle real ───────────────────────────────────────────────────────────────────────
{
  const trocado = (DIGEST[0] === "0" ? "1" : "0") + DIGEST.slice(1);
  recusado("digest do sujeito trocado é recusado", real({ digestHex: trocado }), /sujeito: nenhum subject/);
  recusado("sha256 que não consta na declaração é recusado (a declaração só tem sha512)", real({ digestHex: "a".repeat(64) }), /sujeito: nenhum subject/);
  recusado("digestHex de tamanho que não é sha256 nem sha512 é recusado", real({ digestHex: "abcd" }), /sujeito: digestHex/);

  const payload = clone(REAL);
  const bytes = Buffer.from(payload.dsseEnvelope.payload, "base64");
  bytes[bytes.indexOf("engine-kit")] ^= 1;
  payload.dsseEnvelope.payload = b64(bytes);
  recusado("byte do payload alterado: o hash do envelope no log não confere", real({ bundle: payload }), /rekor: o hash do envelope/);

  const assin = clone(REAL);
  const sig = Buffer.from(assin.dsseEnvelope.signatures[0].sig, "base64");
  sig[sig.length - 1] ^= 1;
  assin.dsseEnvelope.signatures[0].sig = b64(sig);
  recusado("assinatura DSSE adulterada: o hash do envelope no log não confere", real({ bundle: assin }), /rekor: o hash do envelope/);

  const set = clone(REAL);
  const sbytes = Buffer.from(set.verificationMaterial.tlogEntries[0].inclusionPromise.signedEntryTimestamp, "base64");
  sbytes[10] ^= 1;
  set.verificationMaterial.tlogEntries[0].inclusionPromise.signedEntryTimestamp = b64(sbytes);
  recusado("SET adulterado é recusado", real({ bundle: set }), /rekor: o SET não confere/);

  const hora = clone(REAL);
  hora.verificationMaterial.tlogEntries[0].integratedTime = String(Number(hora.verificationMaterial.tlogEntries[0].integratedTime) + 3600);
  recusado("integratedTime adulterado invalida o SET (a hora vem assinada pelo Rekor)", real({ bundle: hora }), /rekor: o SET não confere/);

  const indice = clone(REAL);
  indice.verificationMaterial.tlogEntries[0].logIndex = "1";
  recusado("logIndex adulterado invalida o SET", real({ bundle: indice }), /rekor: o SET não confere/);

  const semSet = clone(REAL);
  delete semSet.verificationMaterial.tlogEntries[0].inclusionPromise;
  recusado("entrada sem SET é recusada (só inclusionProof não basta)", real({ bundle: semSet }), /rekor: entrada sem inclusionPromise/);

  const outroLog = clone(REAL);
  outroLog.verificationMaterial.tlogEntries[0].logId.keyId = b64(randomBytes(32));
  recusado("entrada de outro log (logId) é recusada", real({ bundle: outroLog }), /rekor: o logId/);

  recusado("entrada de log datada no futuro do relógio é recusada", real({ agora: new Date("2026-12-16T19:00:00Z") }), /no futuro/);
}

// ── política ──────────────────────────────────────────────────────────────────────────────────────
{
  recusado("política com repositório de outro dono é recusada", real({ politica: { ...POLITICA, repositorio: "invasor/engine-registry" } }), /identidade: repositório/);
  recusado("política com prefixo do repositório não basta (igualdade exata)", real({ politica: { ...POLITICA, repositorio: POLITICA.repositorio.slice(0, -1) } }), /identidade: repositório/);
  recusado("política com outro emissor OIDC é recusada", real({ politica: { ...POLITICA, emissor: "https://accounts.google.com" } }), /identidade: emissor/);
  recusado("política com outro workflow é recusada", real({ politica: { ...POLITICA, workflow: "outro.yml" } }), /identidade: workflow/);
  recusado("política com prefixo do nome do workflow não basta (o @ fecha o nome)", real({ politica: { ...POLITICA, workflow: "publish" } }), /identidade: workflow/);
  recusado("ref fora da lista da política é recusado", real({ politica: { ...POLITICA, refs: ["refs/heads/main", "refs/tags/engine-kit-v9.9.9"] } }), /identidade: ref/);
  check("ref numa lista com várias entradas é aceito", real({ politica: { ...POLITICA, refs: ["refs/heads/main", WF.ref] } }).ok);
  recusado("política sem repositório é recusada (nada de política vazia)", real({ politica: { emissor: EMISSOR } }), /identidade: política/);
  recusado("sem política é recusado", real({ politica: undefined }), /identidade: política/);
}

// ── formato do bundle ─────────────────────────────────────────────────────────────────────────────
{
  const soChave = clone(REAL);
  delete soChave.verificationMaterial.certificate;
  soChave.verificationMaterial.publicKey = { hint: "chave-qualquer" };
  recusado("bundle v0.3 só com publicKey (sem certificado) é recusado", real({ bundle: soChave }), /sem certificado de folha/);

  const soChaveV02 = clone(soChave);
  soChaveV02.mediaType = "application/vnd.dev.sigstore.bundle+json;version=0.2";
  recusado("bundle v0.2 só com publicKey (a forma do atestado de publicação do npm) é recusado", real({ bundle: soChaveV02 }), /sem certificado de folha/);

  const desconhecido = clone(REAL);
  desconhecido.mediaType = "application/vnd.dev.sigstore.bundle.v0.4+json";
  recusado("mediaType desconhecido é recusado", real({ bundle: desconhecido }), /mediaType desconhecido/);

  const v02sem = clone(REAL);
  v02sem.mediaType = "application/vnd.dev.sigstore.bundle+json;version=0.2";
  recusado("v0.2 com o certificado no lugar do v0.3 (sem x509CertificateChain) é recusado", real({ bundle: v02sem }), /sem certificado de folha/);

  recusado("JSON malformado devolve ok:false sem lançar", real({ bundle: "{ isto não é json" }), /ilegível ou entrada inválida/);

  const semTlog = clone(REAL);
  semTlog.verificationMaterial.tlogEntries = [];
  recusado("bundle sem tlogEntries é recusado", real({ bundle: semTlog }), /sem tlogEntries/);

  const certRuim = clone(REAL);
  certRuim.verificationMaterial.certificate.rawBytes = b64("não é um certificado");
  recusado("certificado ilegível devolve ok:false sem lançar", real({ bundle: certRuim }), /ilegível ou entrada inválida/);

  for (const [nome, entrada] of [["nada", undefined], ["null", { bundle: null }], ["número", { bundle: 7 }], ["objeto vazio", { bundle: {} }], ["lista", { bundle: [] }]]) {
    let r;
    try { r = verificarAtestado(entrada); } catch (e) { r = { threw: e.message }; }
    check(`entrada ruim (${nome}) devolve ok:false sem lançar`, r.ok === false && typeof r.reason === "string", JSON.stringify(r));
  }
  let r;
  try { r = real({ raiz: {} }); } catch (e) { r = { threw: e.message }; }
  check("raiz sem as chaves devolve ok:false sem lançar", r.ok === false && typeof r.reason === "string", JSON.stringify(r));
}

// ── a raiz embutida ───────────────────────────────────────────────────────────────────────────────
{
  const certs = RAIZ.fulcio.flatMap((c) => c.cadeia.map((p) => new X509Certificate(p)));
  const agora = new Date();
  check("as CAs da Fulcio embutidas não venceram (a raiz precisa ser regerada antes)", certs.length >= 2 && certs.every((c) => new Date(c.validTo) > agora), certs.map((c) => c.validTo).join(" | "));
  const rekorLogId = createHash("sha256").update(createPublicKey(RAIZ.rekor.chavePublica).export({ type: "spki", format: "der" })).digest("base64");
  check("o logId da chave do Rekor embutida é o do bundle real", rekorLogId === REAL.verificationMaterial.tlogEntries[0].logId.keyId, rekorLogId);
  check("a raiz traz a data em que foi obtida", /^\d{4}-\d{2}-\d{2}$/.test(RAIZ.obtidaEm));
}

// ── PKI sintética (tests/_sigstore-sintetico.mjs) ─────────────────────────────────────────────────
const POL = { emissor: ID.emissor, repositorio: ID.repo, workflow: ID.workflow, refs: [ID.ref] };
/** O OpenSSL recusa na cadeia o OID malformado antes do parser DER do kit: o encadeamento é neutralizado só para alcançar o parser. */
const semOpenSsl = (fn) => {
  const { checkIssued, verify } = X509Certificate.prototype;
  Object.assign(X509Certificate.prototype, { checkIssued: () => true, verify: () => true });
  try { return fn(); } finally { Object.assign(X509Certificate.prototype, { checkIssued, verify }); }
};
const FORA_DA_CADEIA =/^rekor: integratedTime \S+ fora da validade do certificado da folha ou da cadeia$/;
const sint = (pki, bundle, over = {}) => verificarAtestado({ bundle, digestHex: sha256hex("artefato"), politica: POL, raiz: pki.raiz, agora: new Date("2026-06-02T00:00:00Z"), ...over });

// ── caminho feliz sintético ───────────────────────────────────────────────────────────────────────
{
  const pki = novaPki();
  const r = sint(pki, atestado(pki));
  check("PKI sintética completa (v0.3, dsse, sha256) é aceita, independente do bundle real", r.ok === true, JSON.stringify(r));
  check("a identidade sintética sai com os campos do certificado", r.ok && r.identidade.repositorio === ID.repo && r.identidade.workflow === ID.workflow && r.identidade.ref === ID.ref && r.identidade.sha === ID.sha && r.identidade.runner === ID.runner, JSON.stringify(r.identidade));
  check("o integradoEm e o logIndex vêm do log sintético", r.ok && r.integradoEm.getTime() === T0.getTime() && r.logIndex === 7);
  check("bundle v0.2 (cadeia x509) sintético é aceito", sint(pki, atestado(pki, { v02: true })).ok);
  check("entrada intoto com o hash do payload conferindo é aceita", sint(pki, atestado(pki, { kind: "intoto" })).ok);
  check("emissor só na extensão nova (.1.8) é lido", sint(pki, atestado(pki, { soEmissorV2: true })).ok);
  check("sujeito em sha512 casa por tamanho do digest", (() => { const d = "b".repeat(128); return sint(pki, atestado(pki, { digest: { sha512: d } }), { digestHex: d }).ok; })());
}

// ── mutações que só a PKI sintética alcança (o log real não deixa adulterar) ──────────────────────
{
  const pki = novaPki();
  recusado("workflow com @ extra no SAN não passa por prefixo (igualdade exata)", sint(pki, atestado(pki, { id: { ...ID, workflow: ID.workflow + "@hack" } })), /identidade: workflow/);
  recusado("assinatura DSSE de outra chave (com o log consistente) é recusada", sint(pki, atestado(pki, { assinarCom: par().privateKey })), /dsse: a assinatura do envelope/);
  recusado("payload adulterado depois de assinado (com o log consistente) é recusado pela assinatura DSSE", sint(pki, atestado(pki, { adulterarPayload: true })), /dsse: a assinatura do envelope/);
  recusado("integratedTime depois do fim da validade do certificado da folha é recusado", sint(pki, atestado(pki, { folhaAte: new Date(T0.getTime() - 1000) })), FORA_DA_CADEIA);
  recusado("integratedTime antes do início da validade do certificado da folha é recusado", sint(pki, atestado(pki, { folhaDe: new Date(T0.getTime() + 1000), folhaAte: new Date(T0.getTime() + 600000) })), FORA_DA_CADEIA);
  recusado("kind do log que não é dsse nem intoto é recusado com o motivo", sint(pki, atestado(pki, { kind: "hashedrekord" })), /rekor: kind hashedrekord/);
  recusado("folha sem as extensões de uso é recusada", sint(pki, atestado(pki, { usos: false })), /cadeia: o certificado da folha não tem o uso/);
  recusado("folha sem o uso digitalSignature é recusada", sint(pki, atestado(pki, { usos: "semAssinatura" })), /uso digitalSignature/);
  recusado("folha sem o uso codeSigning é recusada", sint(pki, atestado(pki, { usos: "semCodeSigning" })), /uso codeSigning/);
  recusado("folha que é certificado de CA é recusada", sint(pki, atestado(pki, { folhaCa: true })), /cadeia: a folha é um certificado de CA/);
  recusado("folha cujo emissor declarado não é o nome da intermediária é recusada, mesmo com a assinatura certa", sint(pki, atestado(pki, { emissorDaFolha: "outro-nome" })), /cadeia: o certificado da folha não encadeia/);
  recusado("chave da folha que não é ECDSA P-256 é recusada", sint(pki, atestado(pki, { curva: "secp384r1" })), /dsse: a chave do certificado não é ECDSA P-256/);
  recusado("payloadType que não é in-toto é recusado (com assinatura e log consistentes)", sint(pki, atestado(pki, { tipo: "text/plain" })), /dsse: payloadType/);
  recusado("declaração que não é in-toto é recusada (com assinatura e log consistentes)", sint(pki, atestado(pki, { tipoDeclaracao: "https://exemplo.com/Outra/v1" })), /sujeito: declaração/);
  recusado("declaração com _type de outra versão do in-toto é recusada (igualdade exata, não prefixo)", sint(pki, atestado(pki, { tipoDeclaracao: "https://in-toto.io/Statement/v0.1" })), /sujeito: declaração/);
  recusado("declaração com _type que só começa como o do in-toto é recusada", sint(pki, atestado(pki, { tipoDeclaracao: "https://in-toto.io/Statement/v1/falso" })), /sujeito: declaração/);
  recusado("predicateType que não é SLSA provenance v1 é recusado (com assinatura e log consistentes)", sint(pki, atestado(pki, { tipoPredicado: "https://exemplo.com/predicado/v1" })), /sujeito: declaração \S+ \(https:\/\/exemplo\.com\/predicado\/v1\) não é in-toto v1 com SLSA v1/);
  recusado("entrada intoto cujo hash do payload não é o do bundle é recusada", sint(pki, atestado(pki, { kind: "intoto", hashDoPayloadNoLog: "0".repeat(64) })), /rekor: o hash do payload/);
  recusado("entrada intoto cujo content.hash não é o do envelope do bundle é recusada", sint(pki, atestado(pki, { kind: "intoto", hashDoEnvelopeNoLog: "0".repeat(64) })), /rekor: o hash do envelope/);
  recusado("digest do sujeito em array (e não texto) não casa", sint(pki, atestado(pki, { digest: { sha256: [sha256hex("artefato")] } })), /sujeito: nenhum subject/);
  const SAN_OUTRO_REPO = `https://github.com/invasor/repo/.github/workflows/${ID.workflow}@${ID.ref}`;
  recusado("SAN de outro repositório (com o resto da identidade certo) é recusado", sint(pki, atestado(pki, { san: SAN_OUTRO_REPO })), /identidade: workflow/);
  recusado("certificado sem a extensão .14 (ref) é recusado", sint(pki, atestado(pki, { semRef: true })), /identidade: o certificado não traz o ref/);
  recusado("certificado com a extensão .14 duplicada, mesmo com o mesmo valor, é recusado", sint(pki, atestado(pki, { extsExtra: [ext(`${FUL}14`, utf8(ID.ref))] })), /extensão 1\.3\.6\.1\.4\.1\.57264\.1\.14 duplicada/);
  recusado("certificado com a extensão .12 (repositório) duplicada com outro valor é recusado como duplicado, não como repositório", sint(pki, atestado(pki, { extsExtra: [ext(`${FUL}12`, utf8("https://github.com/invasor/repo"))] })), /extensão 1\.3\.6\.1\.4\.1\.57264\.1\.12 duplicada/);
  recusado("DER com TLV sem o byte de comprimento é recusado", sint(pki, atestado(pki, { runnerDer: Buffer.from([0x0c]) })), /^DER: comprimento inválido$/);
  recusado("DER com comprimento indefinido (0x80) é recusado", sint(pki, atestado(pki, { runnerDer: Buffer.from([0x0c, 0x80]) })), /^DER: comprimento inválido$/);
  recusado("DER com o comprimento longo cortado é recusado", sint(pki, atestado(pki, { runnerDer: Buffer.from([0x0c, 0x82, 0x01]) })), /^DER: comprimento inválido$/);
  recusado("DER com comprimento longo para valor menor que 128 (0x81 0x05) é recusado", sint(pki, atestado(pki, { runnerDer: Buffer.concat([Buffer.from([0x0c, 0x81, 0x05]), Buffer.from("hello")]) })), /^DER: comprimento inválido$/);
  recusado("OID vazio é recusado, não decodificado como NaN.NaN", semOpenSsl(() => sint(pki, atestado(pki, { ekuExtra: der(0x06, Buffer.alloc(0)) }))), /DER: OID/);
  recusado("OID com o último subidentificador ainda em continuação (bit 0x80) é recusado", semOpenSsl(() => sint(pki, atestado(pki, { ekuExtra: der(0x06, Buffer.from([0x2b, 0x81])) }))), /DER: OID/);
  recusado("OID com primeiro subidentificador multi-byte (2.999) é recusado, não decodificado errado", sint(pki, atestado(pki, { ekuExtra: der(0x06, Buffer.from([0x88, 0x37])) })), /DER: OID/);
  recusado("OID com primeiro subidentificador 120 ou mais em um byte é recusado", sint(pki, atestado(pki, { ekuExtra: der(0x06, Buffer.from([120])) })), /DER: OID/);
  const tipoEsc = sint(pki, atestado(pki, { tipo: "\u001b[31mx" }));
  check("motivo com o payloadType do bundle sai sem caracteres de controle", tipoEsc.ok === false && /dsse: payloadType/.test(tipoEsc.reason) && !/\p{C}/u.test(tipoEsc.reason), JSON.stringify(tipoEsc.reason));

  const velha = novaPki({ intermediariaAte: new Date("2026-01-01T00:00:00Z") });
  recusado("intermediária vencida na hora do log é recusada mesmo com a folha vigente", sint(velha, atestado(velha)), FORA_DA_CADEIA);

  const outro = novaPki();
  recusado("certificado de outra cadeia (CA falsa, mesmas extensões) é recusado na cadeia", sint(pki, atestado(outro)), /cadeia: o certificado da folha não encadeia/);

  const falsa = atestado(outro, { id: { ...ID, repo: POLITICA.repositorio, workflow: POLITICA.workflow, ref: WF.ref } });
  const enxerto = clone(REAL);
  enxerto.verificationMaterial.certificate.rawBytes = b64(falsa.folhaDer);
  recusado("folha de CA falsa enxertada no bundle real, com as extensões do real, é recusada contra a raiz embutida", real({ bundle: enxerto }), /cadeia: o certificado da folha não encadeia/);

  const raizOutraCa = { ...pki.raiz, fulcio: [{ ...pki.raiz.fulcio[0], validoDe: "2027-01-01T00:00:00Z" }] };
  recusado("CA cujo período não cobre a hora do log é recusada", sint(pki, atestado(pki), { raiz: raizOutraCa }), FORA_DA_CADEIA);

  recusado("chave do Rekor de outro log é recusada pelo logId", sint(pki, atestado(pki), { raiz: { ...pki.raiz, rekor: { ...pki.raiz.rekor, chavePublica: par().publicKey.export({ type: "spki", format: "pem" }) } } }), /rekor: o logId/);
  recusado("chave do Rekor vencida na hora do log é recusada", sint(pki, atestado(pki), { raiz: { ...pki.raiz, rekor: { ...pki.raiz.rekor, validoAte: "2026-05-01T00:00:00Z" } } }), /^rekor: integratedTime \S+ fora da validade da chave do Rekor$/);

  const doutroDigest = atestado(pki, { digest: { sha256: sha256hex("outro artefato") } });
  recusado("sujeito de outro artefato, com tudo o mais válido, é recusado", sint(pki, doutroDigest), /sujeito: nenhum subject/);
  recusado("identidade de outro repositório, com tudo o mais válido, é recusada pela política", sint(pki, atestado(pki, { id: { ...ID, repo: "invasor/repo" } })), /identidade: repositório/);
}

console.log(failures ? `\n${failures} FALHA(S)` : "\nTUDO VERDE");
process.exit(failures ? 1 : 0);
