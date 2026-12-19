// test-revisao-independente.mjs — achados da revisão independente do diff main..develop: log do daemon vivo, .part único, extração que falha e chave em hex.
//
// O que precisa ser verdade:
//   • subir um motor cujo pid anunciado ainda vive NÃO trunca o boot.log (é o log do daemon vivo): a saída da subida entra no fim dele, e a razão da falha traz esse fim;
//   • dois `fetchArtifact` no mesmo destino não se corrompem (cada um grava o seu .part), e o `salvarSidecars` não usa o .part de nome fixo;
//     o `doctor --fix` ainda reconhece o .part com sufixo como sobra do `provision`;
//   • a extração que falha apaga o artefato e o staging, como a versão errada já fazia;
//   • a chave pública em hex vale sem distinguir maiúsculas de minúsculas: no pin do consumidor, na chave gravada (também a gravada em maiúsculas
//     por versão anterior) e nos sidecars; chave de fato diferente continua ABORT;
//   • o doctor compara a chave do registry com a gravada e com a embarcada do mesmo jeito (sem distinguir maiúsculas) e não avisa "aborta" à toa;
//   • a chave do registry (primeiro contato ou rotação) só é gravada em trust.json depois que a assinatura confere: um .sig inválido ou inacessível não deixa a chave errada para trás.
// Hermético: HOME e ENGINE_KIT_HOME isolados; o "daemon vivo" é o pid do próprio teste; nenhum daemon real é tocado.
//
//   node tests/test-revisao-independente.mjs
import "./_tmp.mjs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pausa } from "node:timers/promises";
import { RUNTIME } from "./_daemon-falso.mjs";

const RUN = mkdtempSync(join(tmpdir(), "ee-revisao-"));
const KIT_HOME = join(RUN, "kit-home");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, APPDATA: join(RUN, "appdata"), LOCALAPPDATA: join(RUN, "local-app-data"), ENGINE_KIT_HOME: KIT_HOME });
const { lifecycle } = await import("../kit/lifecycle.mjs");
const { ensureHome } = await import("../kit/client.mjs");
const { fetchArtifact, provision, tarBinary } = await import("../kit/provision.mjs");
const { salvarSidecars } = await import("../kit/fetch.mjs");
const { leftovers, diagnoseEngines } = await import("../kit/diagnose.mjs");
const { checkTrust, readTrust, updateEntry, rotationBlob, embeddedEngine } = await import("../kit/trust.mjs");
const { generateKeyPairHex, signBlob } = await import("../kit/index.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${String(detail).slice(0, 300)}` : ""}`); };
const le = (p) => (existsSync(p) ? readFileSync(p, "utf8") : null);
const lista = (d) => (existsSync(d) ? readdirSync(d).sort() : []);
const sha = (b) => createHash("sha256").update(b).digest("hex");

const src = join(RUN, "pacote-src");
mkdirSync(src, { recursive: true });
writeFileSync(join(src, "package.json"), JSON.stringify({ name: "x", version: "1.0.0" }));
writeFileSync(join(src, "m.mjs"), "");
execFileSync(tarBinary(), ["-czf", `${src}.tgz`, "-C", src, "."], { stdio: "ignore", windowsHide: true });
const tgz = readFileSync(`${src}.tgz`);
const servir = (url) => (url.endsWith(".sha256") ? Buffer.from(`${sha(tgz)}  a.tgz\n`) : tgz);

console.log("== o boot.log do daemon vivo não é truncado ==");
{
  const montar = (nome, pid) => {
    const homeDir = join(RUN, "homes", nome);
    mkdirSync(join(homeDir, "bin"), { recursive: true }); mkdirSync(join(homeDir, "run"), { recursive: true });
    writeFileSync(join(homeDir, "bin", "m.mjs"), "console.log('novo-boot'); process.exit(1);");
    writeFileSync(join(homeDir, "run", "daemon.json"), JSON.stringify({ port: 1, pid }));
    const bootLog = join(homeDir, "run", "boot.log");
    writeFileSync(bootLog, "LINHA-DO-DAEMON-VIVO\n");
    return { engine: { name: nome, kind: "daemon", homeDir, runtime: RUNTIME, install: { entry: "bin/m.mjs" } }, entry: join(homeDir, "bin", "m.mjs"), bootLog };
  };
  const vivo = montar("log-vivo", process.pid);
  const r1 = await lifecycle(vivo.engine, vivo.entry, { healthCheck: async () => null, bootTimeoutMs: 8000 });
  const l1 = le(vivo.bootLog) ?? "";
  check("pid anunciado vivo: a saída do filho entra no log (o motor foi lançado)", /novo-boot/.test(l1) && r1.available === false, JSON.stringify(r1));
  check("pid anunciado vivo: a linha do daemon vivo continua no log, antes da saída nova", /^LINHA-DO-DAEMON-VIVO\r?\nnovo-boot/.test(l1), l1);
  check("a razão traz o fim do log, que é a saída desta subida", /novo-boot/.test(r1.reason), r1.reason);
}

console.log("\n== .part único por download ==");
{
  const corpo = Buffer.from(Array.from({ length: 512 * 1024 }, (_, i) => (i * 7) % 251));
  const engine = { name: "dois-fetch", version: "1.0.0", kind: "cli", homeDir: join(RUN, "homes", "dois-fetch"), assetName: "dois.tgz", assetUrl: "https://example.invalid/dois.tgz", checksumUrl: "https://example.invalid/dois.tgz.sha256", signatureUrl: "https://example.invalid/dois.tgz.sig", install: { entry: "bin/m.mjs" } };
  async function* trechos() { for (let i = 0; i < corpo.length; i += 64 * 1024) { await pausa(40); yield corpo.subarray(i, i + 64 * 1024); } }
  const fetcher = async (url) => (url.endsWith(".sha256") ? Buffer.from(`${sha(corpo)}  dois.tgz\n`) : trechos());
  const dir = join(RUN, "destino-dois");
  const [a, b] = await Promise.all([fetchArtifact(engine, { destDir: dir, fetcher }), pausa(120).then(() => fetchArtifact(engine, { destDir: dir, fetcher }))]);
  check("dois fetchArtifact no mesmo destino terminam ok", a.ok === true && b.ok === true, JSON.stringify([a, b]));
  check("o arquivo final tem os bytes do artefato e a pasta não guarda .part", le(join(dir, "dois.tgz")) !== null && readFileSync(join(dir, "dois.tgz")).equals(corpo) && JSON.stringify(lista(dir)) === JSON.stringify(["dois.tgz"]), lista(dir).join(", "));

  const par = generateKeyPairHex();
  const artefato = join(RUN, "destino-sidecars", "motor.tgz");
  mkdirSync(join(RUN, "destino-sidecars"), { recursive: true });
  writeFileSync(artefato, tgz);
  mkdirSync(`${artefato}.sha256.part`); mkdirSync(`${artefato}.sig.part`);
  const s = await salvarSidecars(artefato, { sha256: Buffer.from(`${sha(tgz)}  motor.tgz\n`), sig: signBlob(tgz, par.privateKeyHex), publicKey: par.publicKeyHex });
  check("salvarSidecars grava mesmo com o .part de nome fixo ocupado por outro escritor", s.ok === true && existsSync(`${artefato}.sha256`) && existsSync(`${artefato}.sig`), JSON.stringify(s));
  check("o .part do outro escritor não foi tocado", existsSync(`${artefato}.sha256.part`) && existsSync(`${artefato}.sig.part`));
  const maius = await salvarSidecars(artefato, { sha256: Buffer.from(`${sha(tgz).toUpperCase()}  motor.tgz\n`), sig: signBlob(tgz, par.privateKeyHex), publicKey: par.publicKeyHex.toUpperCase() });
  check("sha256 do sidecar e chave em maiúsculas conferem", maius.ok === true, JSON.stringify(maius));

  const motor = { homeDir: join(RUN, "homes", "sobras"), assetName: "motor.tgz", install: {} };
  mkdirSync(motor.homeDir, { recursive: true });
  const uuid = "0b9d1f3e-5a42-4c7e-9a10-6d2f8c3b7e55";
  for (const n of ["motor.tgz", "motor.tgz.part", "motor.tgz.1a2b3c4d.part", `motor.tgz.${uuid}.part`, `outro.tgz.${uuid}.part`, "motor.tgz.sig"]) { writeFileSync(join(motor.homeDir, n), "x"); }
  const sobras = leftovers(motor).left.map((p) => p.split(/[\\/]/).pop()).sort();
  check("o doctor reconhece só o .part com uuid do próprio artefato como sobra", JSON.stringify(sobras) === JSON.stringify([`motor.tgz.${uuid}.part`]), sobras.join(", "));
}

console.log("\n== extração que falha limpa o artefato e o staging ==");
{
  const tar = join(RUN, "tar-falso.mjs");
  writeFileSync(tar, `if (process.argv.includes("--version")) { process.exit(0); }\nconsole.error("tar: boom"); process.exit(2);`);
  const homeDir = join(RUN, "homes", "extrai-falha");
  const engine = { name: "extrai-falha", version: "1.0.0", kind: "cli", homeDir, assetName: "extrai-falha.tgz", assetUrl: "https://example.invalid/extrai-falha.tgz", checksumUrl: "https://example.invalid/extrai-falha.tgz.sha256", signatureUrl: "https://example.invalid/extrai-falha.tgz.sig", install: { entry: "bin/m.mjs", extractTo: "bin" } };
  const r = await provision(engine, { fetcher: async (u) => servir(u), tar: [process.execPath, tar] });
  check("a razão traz o stderr do tar, com o prefixo do motor", r.ok === false && /^extrai-falha: extração \(tar\) falhou/.test(r.reason) && /boom/.test(r.reason), JSON.stringify(r));
  check("nem o staging nem o artefato ficaram no home", lista(homeDir).every((n) => !/^stage-|\.tgz$/.test(n)), lista(homeDir).join(", "));
}

console.log("\n== chave em hex sem distinguir maiúsculas ==");
{
  const K = "ab".repeat(32), KU = K.toUpperCase(), OUTRA = "cd".repeat(32);
  const r1 = checkTrust("s3-pin-min", KU, { trustedKeys: { "s3-pin-min": K } });
  check("pin em minúsculas, registry em maiúsculas: aceita", r1.ok === true, JSON.stringify(r1));
  const r2 = checkTrust("s3-pin-mai", K, { trustedKeys: { "s3-pin-mai": KU } });
  check("pin em maiúsculas, registry em minúsculas: aceita", r2.ok === true, JSON.stringify(r2));
  check("a chave gravada fica em minúsculas", readTrust()["s3-pin-min"]?.publicKey === K, JSON.stringify(readTrust()["s3-pin-min"]));
  checkTrust("s3-gravada", K);
  const r3 = checkTrust("s3-gravada", KU);
  check("gravada em minúsculas, registry em maiúsculas: mesma chave, sem TOFU", r3.ok === true && r3.tofu === false, JSON.stringify(r3));
  updateEntry("s3-legado", () => ({ publicKey: KU }));
  const r4 = checkTrust("s3-legado", K);
  check("gravada em maiúsculas por versão anterior, registry em minúsculas: mesma chave", r4.ok === true && r4.tofu === false, JSON.stringify(r4));
  checkTrust("s3-troca", K);
  const r5 = checkTrust("s3-troca", OUTRA.toUpperCase());
  check("chave diferente (em maiúsculas) continua ABORT", r5.ok === false && /MUDOU/.test(r5.reason), JSON.stringify(r5));
  const r6 = checkTrust("s3-pin-outra", KU, { trustedKeys: { "s3-pin-outra": OUTRA } });
  check("pin diferente continua ABORT", r6.ok === false && /FIXADA/.test(r6.reason), JSON.stringify(r6));
}

console.log("\n== o doctor compara a chave sem distinguir maiúsculas ==");
{
  const K = "ef".repeat(32), OUTRA = "12".repeat(32);
  const motorDe = (nome, publicKey) => ({ name: nome, version: "1.0.0", kind: "cli", home: `~/.${nome}`, install: { type: "github-release", repo: "d/r", tag: "v{version}", asset: `${nome}.tgz`, checksum: "{asset}.sha256", entry: "bin/m.mjs", extractTo: "bin", publicKey } });
  const avisos = async (e) => { const d = await diagnoseEngines({ manifest: { engines: [e] }, local: true }); return d.ok ? d.rows[0].warns.filter((w) => /chave do registry/.test(w)).join(" | ") : d.reason; };
  updateEntry("doc-gravada", () => ({ publicKey: K }));
  check("gravada em minúsculas e do registry em maiúsculas: sem aviso de que o ensure aborta", (await avisos(motorDe("doc-gravada", K.toUpperCase()))) === "");
  updateEntry("doc-legado", () => ({ publicKey: K.toUpperCase() }));
  check("gravada em maiúsculas e do registry em minúsculas: sem aviso", (await avisos(motorDe("doc-legado", K))) === "");
  check("chave de fato diferente da gravada continua avisando", /gravada em trust\.json/.test(await avisos(motorDe("doc-gravada", OUTRA))));
  const emb = embeddedEngine("client-harness"), chave = emb.install.publicKey;
  const comoEmbarcado = (k) => avisos({ ...emb, install: { ...emb.install, publicKey: k } });
  check("chave do registry em maiúsculas igual à embarcada: sem aviso do primeiro contato", (await comoEmbarcado(chave.toUpperCase())) === "");
  check("chave do registry diferente da embarcada continua avisando", /chave embarcada/.test(await comoEmbarcado(OUTRA)));
}

console.log("\n== a chave só é gravada depois que a assinatura confere ==");
{
  const bom = generateKeyPairHex(), falso = generateKeyPairHex(), novo = generateKeyPairHex();
  const motor = (nome, par, extra = {}) => ({ name: nome, version: "1.0.0", kind: "cli", homeDir: join(RUN, "homes", nome), assetName: `${nome}.tgz`, assetUrl: "https://example.invalid/x.tgz", checksumUrl: "https://example.invalid/x.tgz.sha256", signatureUrl: "https://example.invalid/x.tgz.sig", install: { entry: "bin/m.mjs", publicKey: par.publicKeyHex, ...extra } });
  const assinadoPor = (par) => async (url) => (url.endsWith(".sig") ? signBlob(tgz, par.privateKeyHex) : servir(url));
  const semSig = async (url) => { if (url.endsWith(".sig")) { throw Object.assign(new Error("HTTP 404"), { status: 404 }); } return servir(url); };
  const destino = join(RUN, "destino-tofu");

  const ruim = await fetchArtifact(motor("tofu-sig", falso), { destDir: destino, fetcher: assinadoPor(bom) });
  check("registry próprio sem pin com .sig que não confere: recusa pela assinatura", ruim.ok === false && /assinatura/i.test(ruim.reason), JSON.stringify(ruim));
  check("trust.json não recebeu a chave do registry", readTrust()["tofu-sig"] === undefined, JSON.stringify(readTrust()["tofu-sig"]));
  const sem = await fetchArtifact(motor("tofu-sig", falso), { destDir: destino, fetcher: semSig });
  check(".sig inacessível: recusa e a chave também não é gravada", sem.ok === false && /\.sig inacessível/.test(sem.reason) && readTrust()["tofu-sig"] === undefined, JSON.stringify(sem));
  const certo = await fetchArtifact(motor("tofu-sig", bom), { destDir: destino, fetcher: assinadoPor(bom) });
  check("a instalação legítima que vem depois passa e grava a chave (TOFU)", certo.ok === true && certo.signed === true && readTrust()["tofu-sig"]?.publicKey === bom.publicKeyHex && readTrust()["tofu-sig"]?.source === "tofu", JSON.stringify([certo, readTrust()["tofu-sig"]]));
  const logs = [];
  await fetchArtifact(motor("tofu-sig-log", bom), { destDir: destino, fetcher: assinadoPor(bom), log: (m) => logs.push(m) });
  check("o log do primeiro contato continua dizendo que a chave foi gravada", logs.some((l) => /chave pública gravada na 1ª vez \(TOFU\)/.test(l)), logs.join(" | "));

  checkTrust("rot-sig", bom.publicKeyHex);
  const rotation = { from: bom.publicKeyHex, signature: signBlob(rotationBlob("rot-sig", novo.publicKeyHex), bom.privateKeyHex).toString("hex") };
  const rotRuim = await fetchArtifact(motor("rot-sig", novo, { rotation }), { destDir: destino, fetcher: assinadoPor(falso) });
  check("rotação com .sig que não confere: recusa e a chave gravada continua a anterior", rotRuim.ok === false && readTrust()["rot-sig"]?.publicKey === bom.publicKeyHex && !readTrust()["rot-sig"]?.rotatedFrom, JSON.stringify([rotRuim, readTrust()["rot-sig"]]));
  const rotOk = await fetchArtifact(motor("rot-sig", novo, { rotation }), { destDir: destino, fetcher: assinadoPor(novo) });
  check("rotação legítima com .sig que confere grava a chave nova", rotOk.ok === true && readTrust()["rot-sig"]?.publicKey === novo.publicKeyHex && readTrust()["rot-sig"]?.rotatedFrom === bom.publicKeyHex, JSON.stringify([rotOk, readTrust()["rot-sig"]]));

  const pin = await fetchArtifact(motor("pin-sig", falso), { destDir: destino, fetcher: assinadoPor(falso), trustedKeys: { "pin-sig": bom.publicKeyHex } });
  check("chave fixada pelo consumidor diferente da do registry segue ABORT", pin.ok === false && /FIXADA/.test(pin.reason) && readTrust()["pin-sig"] === undefined, JSON.stringify(pin));
}

process.exit(failures ? 1 : 0);
