// engine-kit/sigstore.mjs — verifica um atestado Sigstore (bundle) só com node:crypto, sem dependências.
import { X509Certificate, createHash, createPublicKey, verify } from "node:crypto";

const MEDIA = {
  "application/vnd.dev.sigstore.bundle+json;version=0.2": (m) => m.x509CertificateChain?.certificates?.[0]?.rawBytes,
  "application/vnd.dev.sigstore.bundle.v0.3+json": (m) => m.certificate?.rawBytes,
};
const FULCIO = "1.3.6.1.4.1.57264.1.";

/** Interrompe a verificação com um motivo (a única exceção que vira `reason` sem prefixo). */
const recusa = (motivo) => { throw Object.assign(new Error(motivo), { recusa: true }); };
const sha256 = (b) => createHash("sha256").update(b);

/** Lê um TLV DER em `o`: `{ tag, v (conteúdo), fim }`; recusa comprimento ausente, indefinido, longo para valor menor que 128 ou além do buffer. */
function tlv(b, o) {
  const l = b[o + 1];
  let n = l;
  let i = o + 2;
  if (n > 127) { const k = n & 127; n = 0; for (let j = 0; j < k; j++) { n = n * 256 + b[i++]; } }
  if (l === 128 || (l > 128 && n < 128) || !(i + n <= b.length)) { recusa("DER: comprimento inválido"); }
  return { tag: b[o], v: b.subarray(i, i + n), fim: i + n };
}

/** Os TLVs filhos de um conteúdo DER. */
function filhos(b) {
  const r = [];
  for (let o = 0; o < b.length;) { const t = tlv(b, o); r.push(t); o = t.fim; }
  return r;
}

/** OID em notação pontuada; recusa OID vazio, o último subidentificador em continuação e o primeiro que não cabe em 1.x ou 2.0 a 2.39 (byte de 120 em diante). */
function oid(b) {
  if (!b.length || b[0] > 119 || b.at(-1) & 128) { recusa("DER: OID inválido"); }
  const p = [Math.floor(b[0] / 40), b[0] % 40];
  for (let i = 1, n = 0; i < b.length; i++) { n = n * 128 + (b[i] & 127); if (!(b[i] & 128)) { p.push(n); n = 0; } }
  return p.join(".");
}

/** Extensões X.509 do DER: mapa OID → conteúdo do OCTET STRING; recusa OID repetido. */
function extensoes(der) {
  const campos = filhos(filhos(tlv(der, 0).v)[0].v);
  const ext = campos.find((c) => c.tag === 0xa3);
  const mapa = new Map();
  for (const e of ext ? filhos(filhos(ext.v)[0].v) : []) {
    const [o, ...resto] = filhos(e.v);
    const id = oid(o.v);
    if (mapa.has(id)) { recusa(`cadeia: extensão ${id} duplicada`); }
    mapa.set(id, resto.at(-1).v);
  }
  return mapa;
}

/** Texto de uma extensão da Fulcio: UTF8String DER nas novas (.8 em diante), bytes crus nas antigas (.1 a .7). */
function texto(octetos) {
  const t = octetos[0] === 0x0c ? tlv(octetos, 0) : undefined;
  return (t?.fim === octetos.length ? t.v : octetos).toString("utf8");
}

/** `t` está em [de, ate]; `ate` vazio é aberto. */
const dentro = (t, de, ate) => t >= new Date(de) && (!ate || t <= new Date(ate));
/** `c` nomeia o emissor e foi assinado pela chave dele. */
const assinadoPor = (c, emissor) => c.checkIssued(emissor) && c.verify(emissor.publicKey);

/** Cadeias da raiz cujas assinaturas levam da folha até a CA (sem olhar datas). */
function cadeiasDaFolha(folha, raiz) {
  return raiz.fulcio.map((ca) => ({ ca, certs: [folha, ...ca.cadeia.map((p) => new X509Certificate(p))] }))
    .filter(({ ca, certs }) => ca.cadeia.length && certs.every((c, i) => i === certs.length - 1 || assinadoPor(c, certs[i + 1])));
}

/** Confere a identidade do certificado contra a política e devolve a identidade. */
function identidadeDe(ext, politica) {
  const { repositorio, workflow, refs } = politica ?? {};
  const val = (n) => (ext.has(FULCIO + n) ? texto(ext.get(FULCIO + n)) : undefined);
  const san = ext.has("2.5.29.17") ? filhos(tlv(ext.get("2.5.29.17"), 0).v).filter((g) => g.tag === 0x86).map((g) => g.v.toString("utf8")) : [];
  const emissor = val(1) ?? val(8);
  const repoUrl = val(12);
  const ref = val(14);
  if (!politica?.emissor || !repositorio || !workflow || !Array.isArray(refs) || !refs.length) {
    recusa("identidade: política precisa de emissor, repositório, workflow e refs (lista)");
  }
  if (!ref) { recusa("identidade: o certificado não traz o ref da execução"); }
  if (emissor !== politica.emissor) { recusa(`identidade: emissor OIDC ${emissor} difere do exigido ${politica.emissor}`); }
  const url = `https://github.com/${repositorio}`;
  if (repoUrl !== url) { recusa(`identidade: repositório ${repoUrl} difere do exigido ${repositorio}`); }
  if (san.length !== 1 || san[0] !== `${url}/.github/workflows/${workflow}@${ref}`) {
    recusa(`identidade: workflow ${san[0]} difere do exigido ${workflow}@${ref}`);
  }
  if (!refs.includes(ref)) { recusa(`identidade: ref ${ref} fora da lista exigida (${refs.join(", ")})`); }
  return { emissor, repositorio, workflow, ref, sha: val(13), runner: val(11) };
}

/** A folha não é CA e tem os usos digitalSignature e codeSigning (o `ca` do Node ignora cA=true sem keyCertSign). */
function conferirUsos(ext) {
  const ku = ext.get("2.5.29.15");
  const eku = ext.get("2.5.29.37");
  const bc = ext.has("2.5.29.19") ? filhos(tlv(ext.get("2.5.29.19"), 0).v)[0] : undefined;
  if (bc?.tag === 0x01 && bc.v[0]) { recusa("cadeia: a folha é um certificado de CA"); }
  if (!ku || !(tlv(ku, 0).v[1] & 0x80)) { recusa("cadeia: o certificado da folha não tem o uso digitalSignature"); }
  if (!eku || !filhos(tlv(eku, 0).v).some((o) => oid(o.v) === "1.3.6.1.5.5.7.3.3")) { recusa("cadeia: o certificado da folha não tem o uso codeSigning"); }
}

/** Confere o SET do Rekor e devolve a hora de integração. */
function conferirRekor(te, raiz, agora) {
  const chave = createPublicKey(raiz.rekor.chavePublica);
  const logId = sha256(chave.export({ type: "spki", format: "der" })).digest();
  if (te.logId?.keyId !== logId.toString("base64")) { recusa("rekor: o logId da entrada não é o da chave do Rekor da raiz"); }
  const set = te.inclusionPromise?.signedEntryTimestamp;
  if (!set) { recusa("rekor: entrada sem inclusionPromise.signedEntryTimestamp"); }
  const segundos = Number(te.integratedTime);
  const canonico = JSON.stringify({ body: te.canonicalizedBody, integratedTime: segundos, logID: logId.toString("hex"), logIndex: Number(te.logIndex) });
  if (!verify("sha256", Buffer.from(canonico), chave, Buffer.from(set, "base64"))) { recusa("rekor: o SET não confere com a chave do Rekor da raiz"); }
  const t = new Date(segundos * 1000);
  if (!dentro(t, raiz.rekor.validoDe, raiz.rekor.validoAte)) { recusa(`rekor: integratedTime ${t.toISOString()} fora da validade da chave do Rekor`); }
  if (t > new Date(agora.getTime() + 300000)) { recusa(`rekor: integratedTime ${t.toISOString()} está no futuro`); }
  return t;
}

/** O corpo do log (dsse ou intoto) precisa trazer o hash do envelope do bundle; o intoto traz também o hash do payload. */
function conferirCorpo(te, env, payload) {
  const { kind, spec = {} } = JSON.parse(Buffer.from(te.canonicalizedBody, "base64"));
  const igual = (h, hex) => h?.algorithm === "sha256" && h.value === hex;
  const dsse = kind === "dsse";
  if (!dsse && kind !== "intoto") { recusa(`rekor: kind ${kind} da entrada não é dsse nem intoto`); }
  const assinaturas = env.signatures.map((s) => (s.keyid ? { keyid: s.keyid, sig: s.sig } : { sig: s.sig }));
  const hash = sha256(JSON.stringify({ payload: env.payload, payloadType: env.payloadType, signatures: assinaturas })).digest("hex");
  if (!igual(dsse ? spec.envelopeHash : spec.content?.hash, hash)) { recusa("rekor: o hash do envelope da entrada difere do envelope do bundle"); }
  if (!dsse && !igual(spec.content?.payloadHash, sha256(payload).digest("hex"))) { recusa("rekor: o hash do payload da entrada difere do payload do bundle"); }
}

/** As etapas de `verificarAtestado`, na ordem; cada falha lança uma recusa com o motivo. */
function conferir({ bundle, digestHex, politica, raiz, agora }) {
  const b = typeof bundle === "string" || Buffer.isBuffer(bundle) ? JSON.parse(bundle) : bundle;
  const extrair = Object.hasOwn(MEDIA, b?.mediaType) ? MEDIA[b.mediaType] : undefined;
  if (!extrair) { recusa(`bundle: mediaType desconhecido (${b?.mediaType})`); }
  const vm = b.verificationMaterial ?? {};
  const raw = extrair(vm);
  if (!raw) { recusa("bundle: sem certificado de folha (uma publicKey sozinha não prova identidade)"); }
  const te = vm.tlogEntries?.[0];
  if (!te) { recusa("bundle: sem tlogEntries"); }
  const der = Buffer.from(raw, "base64");
  const folha = new X509Certificate(der);

  const cadeias = cadeiasDaFolha(folha, raiz);
  if (!cadeias.length) { recusa("cadeia: o certificado da folha não encadeia a nenhuma CA da Fulcio da raiz"); }
  const ext = extensoes(der);
  conferirUsos(ext);

  const t = conferirRekor(te, raiz, agora);
  if (!cadeias.some(({ ca, certs }) => dentro(t, ca.validoDe, ca.validoAte) && certs.every((c) => dentro(t, c.validFrom, c.validTo)))) {
    recusa(`rekor: integratedTime ${t.toISOString()} fora da validade do certificado da folha ou da cadeia`);
  }

  const env = b.dsseEnvelope;
  const payload = Buffer.from(env.payload, "base64");
  conferirCorpo(te, env, payload);
  if (env.payloadType !== "application/vnd.in-toto+json") { recusa(`dsse: payloadType ${env.payloadType} não é in-toto`); }
  const pae = Buffer.concat([Buffer.from(`DSSEv1 ${env.payloadType.length} ${env.payloadType} ${payload.length} `), payload]);
  if (folha.publicKey.asymmetricKeyDetails?.namedCurve !== "prime256v1") { recusa("dsse: a chave do certificado não é ECDSA P-256"); }
  if (!env.signatures.some((s) => verify("sha256", pae, folha.publicKey, Buffer.from(s.sig, "base64")))) {
    recusa("dsse: a assinatura do envelope não confere com a chave do certificado");
  }

  const alg = { 64: "sha256", 128: "sha512" }[String(digestHex).length];
  if (!alg) { recusa("sujeito: digestHex precisa ter 64 (sha256) ou 128 (sha512) caracteres hexadecimais"); }
  const declaracao = JSON.parse(payload);
  if (declaracao._type !== "https://in-toto.io/Statement/v1" || declaracao.predicateType !== "https://slsa.dev/provenance/v1") {
    recusa(`sujeito: declaração ${declaracao._type} (${declaracao.predicateType}) não é in-toto v1 com SLSA v1`);
  }
  if (!declaracao.subject?.some((s) => (typeof s?.digest?.[alg] === "string" ? s.digest[alg] : "").toLowerCase() === digestHex.toLowerCase())) {
    recusa(`sujeito: nenhum subject da declaração tem ${alg} ${digestHex}`);
  }

  return { ok: true, identidade: identidadeDe(ext, politica), integradoEm: t, logIndex: Number(te.logIndex) };
}

/**
 * Verifica um bundle Sigstore (cadeia da Fulcio, SET do Rekor, assinatura DSSE, sujeito e identidade). Fail-closed:
 * nunca lança por entrada ruim. A validade dos certificados é medida contra o integratedTime do Rekor, não contra o
 * relógio; `agora` só recusa entrada de log datada no futuro. O sujeito é buscado no algoritmo que o tamanho de `digestHex` indica.
 *
 * @param {object} p
 * @param {object|string|Buffer} p.bundle bundle Sigstore v0.2 ou v0.3 (objeto ou JSON).
 * @param {string} p.digestHex sha256 (64) ou sha512 (128) do artefato, em hexadecimal.
 * @param {{ emissor: string, repositorio: string, workflow: string, refs: string[] }} p.politica identidade exigida (todos os campos obrigatórios).
 * @param {object} p.raiz raiz de confiança (formato de `kit/sigstore-raiz.mjs`).
 * @param {Date} [p.agora] relógio injetável.
 * @returns {{ ok: true, identidade: object, integradoEm: Date, logIndex: number } | { ok: false, reason: string }}
 */
export function verificarAtestado(entrada) {
  try {
    const { bundle, digestHex, politica, raiz, agora = new Date() } = entrada ?? {};
    if (!raiz?.fulcio || !raiz?.rekor) { recusa("configuração: raiz de confiança ausente ou incompleta"); }
    return conferir({ bundle, digestHex, politica, raiz, agora });
  } catch (e) {
    return { ok: false, reason: (e.recusa ? e.message : `atestado ilegível ou entrada inválida (${e.message})`).replace(/[\p{C}\u2028\u2029]/gu, "?") };
  }
}
