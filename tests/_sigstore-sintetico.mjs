/**
 * PKI e atestados Sigstore sintéticos para os testes: um mini-codificador DER (o node:crypto não emite certificado), uma
 * cadeia raiz → intermediária → folha com um Rekor próprio, e bundles assinados de ponta a ponta. Sem rede, sem HOME, sem relógio.
 */
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

export const EMISSOR = "https://token.actions.githubusercontent.com";
export const b64 = (b) => Buffer.from(b).toString("base64");
export const sha256hex = (b) => createHash("sha256").update(b).digest("hex");

export const der = (tag, ...partes) => {
  const c = Buffer.concat(partes);
  const n = c.length;
  const len = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return Buffer.concat([Buffer.from([tag, ...len]), c]);
};
export const oidDer = (s) => {
  const p = s.split(".").map(Number);
  const bytes = [p[0] * 40 + p[1]];
  for (const x of p.slice(2)) { const seg = [x & 127]; for (let y = x >> 7; y; y >>= 7) { seg.unshift((y & 127) | 128); } bytes.push(...seg); }
  return der(0x06, Buffer.from(bytes));
};
export const utf8 = (s) => der(0x0c, Buffer.from(s));
export const nome = (cn) => der(0x30, der(0x31, der(0x30, oidDer("2.5.4.3"), utf8(cn))));
export const utc = (d) => der(0x17, Buffer.from(`${d.toISOString().replace(/[-:T]/g, "").slice(2, 14)}Z`));
export const ext = (o, valor, critica = false) => der(0x30, oidDer(o), ...(critica ? [der(0x01, Buffer.from([0xff]))] : []), der(0x04, valor));
export const ALG = der(0x30, oidDer("1.2.840.10045.4.3.2"));
export const FUL = "1.3.6.1.4.1.57264.1.";
export const par = () => generateKeyPairSync("ec", { namedCurve: "prime256v1" });
export const spki = (k) => k.export({ type: "spki", format: "der" });
export const pemDe = (derBytes, rotulo) => `-----BEGIN ${rotulo}-----\n${b64(derBytes).match(/.{1,64}/g).join("\n")}\n-----END ${rotulo}-----`;

export function emitir({ cn, emissorCn, publica, privadaDoEmissor, de, ate, exts }) {
  const tbs = der(0x30, der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, Buffer.from([0x01, ...randomBytes(8)])), ALG, nome(emissorCn),
    der(0x30, utc(de), utc(ate)), nome(cn), spki(publica), der(0xa3, der(0x30, ...exts)));
  return der(0x30, tbs, ALG, der(0x03, Buffer.from([0]), sign("sha256", tbs, privadaDoEmissor)));
}

export const CA_EXTS = [ext("2.5.29.19", der(0x30, der(0x01, Buffer.from([0xff]))), true), ext("2.5.29.15", der(0x03, Buffer.from([0x01, 0x06])), true)];
export const ID = { emissor: EMISSOR, repo: "dono/repo", workflow: "publish.yml", ref: "refs/tags/v1", sha: "a".repeat(40), runner: "github-hosted" };
export const T0 = new Date("2026-06-01T12:00:00Z");

export function extsDaFolha({ id = ID, usos = true, soEmissorV2 = false, folhaCa = false, san, semRef = false, extsExtra = [], ekuExtra, runnerDer } = {}) {
  const url = `https://github.com/${id.repo}`;
  const ku = usos === "semAssinatura" ? [0x05, 0x20] : [0x07, 0x80];
  const eku = usos === "semCodeSigning" ? "1.3.6.1.5.5.7.3.2" : "1.3.6.1.5.5.7.3.3";
  return [
    ...(folhaCa ? [ext("2.5.29.19", der(0x30, der(0x01, Buffer.from([0xff]))), true)] : []),
    ...(usos ? [ext("2.5.29.15", der(0x03, Buffer.from(ku)), true), ext("2.5.29.37", der(0x30, ...(ekuExtra ? [ekuExtra] : []), oidDer(eku)))] : []),
    ext("2.5.29.17", der(0x30, der(0x86, Buffer.from(san ?? `${url}/.github/workflows/${id.workflow}@${id.ref}`))), true),
    ...(soEmissorV2 ? [] : [ext(`${FUL}1`, Buffer.from(id.emissor))]),
    ext(`${FUL}8`, utf8(id.emissor)), ext(`${FUL}11`, runnerDer ?? utf8(id.runner)), ext(`${FUL}12`, utf8(url)), ext(`${FUL}13`, utf8(id.sha)), ...(semRef ? [] : [ext(`${FUL}14`, utf8(id.ref))]),
    ...extsExtra,
  ];
}

/** Uma PKI de teste completa: raiz → intermediária → emissão de folhas, mais um Rekor próprio. */
export function novaPki({ intermediariaAte = new Date("2036-01-01T00:00:00Z") } = {}) {
  const r = par();
  const i = par();
  const k = par();
  const raizDer = emitir({ cn: "raiz-teste", emissorCn: "raiz-teste", publica: r.publicKey, privadaDoEmissor: r.privateKey, de: new Date("2025-01-01T00:00:00Z"), ate: new Date("2036-01-01T00:00:00Z"), exts: CA_EXTS });
  const intDer = emitir({ cn: "intermediaria-teste", emissorCn: "raiz-teste", publica: i.publicKey, privadaDoEmissor: r.privateKey, de: new Date("2025-01-01T00:00:00Z"), ate: intermediariaAte, exts: CA_EXTS });
  return {
    rekor: k,
    raiz: {
      obtidaEm: "2026-06-01",
      fulcio: [{ validoDe: "2025-01-01T00:00:00Z", validoAte: null, cadeia: [pemDe(intDer, "CERTIFICATE"), pemDe(raizDer, "CERTIFICATE")] }],
      rekor: { validoDe: "2025-01-01T00:00:00Z", validoAte: null, chavePublica: k.publicKey.export({ type: "spki", format: "pem" }) },
    },
    folha: ({ exts, de, ate, chave, emissorCn = "intermediaria-teste" }) => emitir({ cn: "", emissorCn, publica: chave.publicKey, privadaDoEmissor: i.privateKey, de, ate, exts }),
  };
}

/** Um atestado sintético assinado de ponta a ponta; as opções desligam uma garantia de cada vez, mantendo as demais consistentes. */
export function atestado(pki, {
  integrado = T0, digest = { sha256: sha256hex("artefato") }, v02 = false, kind = "dsse", id = ID, usos = true, soEmissorV2 = false,
  assinarCom, adulterarPayload = false, folhaDe, folhaAte, folhaCa = false, emissorDaFolha, curva = "prime256v1", tipo = "application/vnd.in-toto+json",
  tipoDeclaracao = "https://in-toto.io/Statement/v1", hashDoPayloadNoLog, hashDoEnvelopeNoLog, tipoPredicado = "https://slsa.dev/provenance/v1",
  san, semRef, extsExtra, ekuExtra, runnerDer,
} = {}) {
  const chave = generateKeyPairSync("ec", { namedCurve: curva });
  const exts = extsDaFolha({ id, usos, soEmissorV2, folhaCa, san, semRef, extsExtra, ekuExtra, runnerDer });
  const folhaDer = pki.folha({ exts, de: folhaDe ?? new Date(integrado.getTime() - 60000), ate: folhaAte ?? new Date(integrado.getTime() + 540000), chave, emissorCn: emissorDaFolha });
  const declaracao = { _type: tipoDeclaracao, subject: [{ name: "artefato", digest }], predicateType: tipoPredicado, predicate: {} };
  const original = Buffer.from(JSON.stringify(declaracao));
  const pae = (p) => Buffer.concat([Buffer.from(`DSSEv1 ${tipo.length} ${tipo} ${p.length} `), p]);
  const assinatura = sign("sha256", pae(original), assinarCom ?? chave.privateKey);
  const payload = adulterarPayload ? Buffer.from(JSON.stringify({ ...declaracao, predicate: { extra: 1 } })) : original;
  const envelope = { payload: b64(payload), payloadType: tipo, signatures: [{ sig: b64(assinatura) }] };
  const hashEnvelope = sha256hex(JSON.stringify(envelope));
  const corpo = kind === "dsse"
    ? { apiVersion: "0.0.1", kind, spec: { envelopeHash: { algorithm: "sha256", value: hashEnvelope }, payloadHash: { algorithm: "sha256", value: sha256hex(payload) } } }
    : kind === "intoto"
      ? { apiVersion: "0.0.2", kind, spec: { content: { hash: { algorithm: "sha256", value: hashDoEnvelopeNoLog ?? hashEnvelope }, payloadHash: { algorithm: "sha256", value: hashDoPayloadNoLog ?? sha256hex(payload) } } } }
      : { apiVersion: "0.0.1", kind, spec: {} };
  const corpoB64 = b64(JSON.stringify(corpo));
  const segundos = Math.floor(integrado.getTime() / 1000);
  const logId = createHash("sha256").update(spki(pki.rekor.publicKey));
  const logIdBytes = logId.digest();
  const set = sign("sha256", Buffer.from(JSON.stringify({ body: corpoB64, integratedTime: segundos, logID: logIdBytes.toString("hex"), logIndex: 7 })), pki.rekor.privateKey);
  const material = v02 ? { x509CertificateChain: { certificates: [{ rawBytes: b64(folhaDer) }] } } : { certificate: { rawBytes: b64(folhaDer) } };
  return {
    mediaType: v02 ? "application/vnd.dev.sigstore.bundle+json;version=0.2" : "application/vnd.dev.sigstore.bundle.v0.3+json",
    verificationMaterial: {
      ...material,
      tlogEntries: [{ logIndex: "7", logId: { keyId: b64(logIdBytes) }, kindVersion: { kind, version: corpo.apiVersion }, integratedTime: String(segundos),
        inclusionPromise: { signedEntryTimestamp: b64(set) }, canonicalizedBody: corpoB64 }],
    },
    dsseEnvelope: envelope,
    folhaDer,
  };
}
