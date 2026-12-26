// test-fetch-replay-self-managed.mjs — o `fetch` de motor self-managed recusa o instalador assinado de OUTRA versão servido sob o nome da versão pedida.
//
// A assinatura Ed25519 prova quem publicou, não qual versão é: um instalador antigo, legitimamente assinado e com o sha256 certo, passaria. A versão sai dos bytes
// do próprio artefato (o que a assinatura cobre), sem executá-lo e sem lê-lo inteiro:
//   • `.zip` (vox-engine-installer.zip): o nome `<dist>-<versão>-<tags>.whl` no diretório central;
//   • `.exe` (cerne-setup-v{version}.exe): o `ProductVersion` do recurso de versão (.rsrc) do PE.
// O que precisa ser verdade:
//   • versão certa: o artefato conferido chega ao destino;
//   • versão antiga assinada sob a URL da nova, ou artefato sem versão legível: recusa dizendo as duas versões e nada é gravado, nem sobre o arquivo que já estava lá;
//   • o `.tgz` segue conferido como sempre e outros formatos seguem como vieram.
// Hermético: registry e downloads de memória, HOME e ENGINE_KIT_HOME isolados, nenhuma rede.
//
//   node tests/test-fetch-replay-self-managed.mjs
import "./_tmp.mjs";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { deflateRawSync } from "node:zlib";

const RUN = mkdtempSync(join(tmpdir(), "ft-replay-"));
mkdirSync(join(RUN, "kit-home"), { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: join(RUN, "kit-home") });
const { fetchCommand, versaoDivergente } = await import("../kit/fetch.mjs");
const { generateKeyPairHex, signBlob } = await import("../kit/index.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const owner = generateKeyPairHex();
globalThis.fetch = async () => { throw new Error("sem rede no teste"); };

const crc32 = (b) => { let c, crc = ~0; for (const x of b) { c = (crc ^ x) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; crc = (crc >>> 8) ^ c; } return ~crc >>> 0; };
/** zip real (deflate), com diretório central, como o que o publicador do vox-engine gera. */
const zip = (entradas) => {
  const locais = [], centrais = []; let off = 0;
  for (const [nome, dados] of entradas) {
    const n = Buffer.from(nome), z = deflateRawSync(dados), h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(crc32(dados), 14); h.writeUInt32LE(z.length, 18); h.writeUInt32LE(dados.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc32(dados), 16); c.writeUInt32LE(z.length, 20); c.writeUInt32LE(dados.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    locais.push(h, n, z); centrais.push(c, n); off += 30 + n.length + z.length;
  }
  const cd = Buffer.concat(centrais), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entradas.length, 8); e.writeUInt16LE(entradas.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...locais, cd, e]);
};
const instaladorZip = (v, { semWheel = false } = {}) => zip([["Instalar.cmd", Buffer.from("@echo off")], ["install.ps1", Buffer.from("# instala")], ...(semWheel ? [] : [[`vox_engine-${v}-py3-none-any.whl`, Buffer.from("PK-wheel-interno")]])]);

/** VS_VERSIONINFO mínimo, na forma do que o Inno Setup grava: `FileVersion` vazio e `ProductVersion` preenchido e completado com espaços, em UTF-16LE. */
const recursoDeVersao = (v) => {
  const par = (chave, valor) => { const k = Buffer.from(`${chave}\0`, "utf16le"), val = Buffer.from(`${valor}\0`, "utf16le"), pad = (4 - ((6 + k.length) % 4)) % 4, h = Buffer.alloc(6); h.writeUInt16LE(6 + k.length + pad + val.length, 0); h.writeUInt16LE(val.length / 2, 2); h.writeUInt16LE(1, 4); const t = Buffer.concat([h, k, Buffer.alloc(pad), val]); return Buffer.concat([t, Buffer.alloc((4 - (t.length % 4)) % 4)]); };
  return Buffer.concat([par("CompanyName", "Cerne"), par("FileVersion", ""), par("ProductName", "Cerne"), ...(v == null ? [] : [par("ProductVersion", v.padEnd(v.length + 40))])]);
};
/** PE32 mínimo (.text + .rsrc) com o recurso de versão no .rsrc e `corpo` de bytes depois, como o instalador cujos dados vêm após o stub. */
const instaladorExe = (v, { corpo = 4096, rsrc = ".rsrc" } = {}) => {
  const recurso = recursoDeVersao(v), rs = Math.ceil((recurso.length + 64) / 512) * 512, b = Buffer.alloc(0x400 + rs + corpo);
  b.write("MZ", 0); b.writeUInt32LE(0x80, 0x3c); b.write("PE\0\0", 0x80, "latin1");
  b.writeUInt16LE(0x14c, 0x84); b.writeUInt16LE(2, 0x86); b.writeUInt16LE(0xe0, 0x94); b.writeUInt16LE(0x10b, 0x98);
  const sec = (i, nome, va, vs, rawSize, raw) => { const o = 0x80 + 24 + 0xe0 + i * 40; b.write(nome, o, "latin1"); b.writeUInt32LE(vs, o + 8); b.writeUInt32LE(va, o + 12); b.writeUInt32LE(rawSize, o + 16); b.writeUInt32LE(raw, o + 20); };
  sec(0, ".text", 0x1000, 0x200, 0x200, 0x200); sec(1, rsrc, 0x2000, rs, rs, 0x400);
  recurso.copy(b, 0x400 + 32);
  return b;
};

const mapa = {};
const url = (nome, v, asset) => `https://github.com/x/y/releases/download/${nome}-v${v}/${asset}`;
const servir = (nome, v, asset, bytes) => {
  const u = url(nome, v, asset);
  Object.assign(mapa, { [u]: bytes, [`${u}.sha256`]: Buffer.from(`${sha256(bytes)}  ${asset}\n`), [`${u}.sig`]: signBlob(bytes, owner.privateKeyHex) });
};
const fetcher = async (u) => { if (!(u in mapa)) { throw Object.assign(new Error("HTTP 404"), { status: 404 }); } return mapa[u]; };
const manifestDe = (nome, version, asset) => ({
  engines: [{ name: nome, version, kind: "cli", status: "self-managed", summary: "x", home: join(RUN, "homes", nome),
    install: { type: "github-release", repo: "x/y", tag: `${nome}-v{version}`, asset, checksum: "{asset}.sha256", signature: "{asset}.sig", publicKey: owner.publicKeyHex, signatureAlgorithm: "ed25519-sha256-raw", signatureRequired: true, extractTo: "bin", entry: "bin/x" } }],
});
let seq = 0;
const pasta = () => join(RUN, `dest-${++seq}`);
const lista = (d) => readdirSync(d).sort();
const baixa = (nome, version, asset, d, extra = {}) => { const m = manifestDe(nome, version, asset); return fetchCommand(nome, { bundled: m, manifest: m, fetcher, destDir: d, ...extra }); };

for (const [rotulo, nome, asset, gera, semVersao] of [
  ["zip do vox-engine", "rp-vox", "vox-engine-installer.zip", instaladorZip, () => instaladorZip("9.9.9", { semWheel: true })],
  ["exe do cerne", "rp-cerne", "cerne-setup-v{version}.exe", instaladorExe, () => instaladorExe(null)],
]) {
  console.log(`\n== ${rotulo} ==`);
  const real = (v) => asset.replace("{version}", v);
  servir(nome, "2.0.0", real("2.0.0"), gera("2.0.0"));
  servir(nome, "1.0.0", real("1.0.0"), gera("1.0.0"));

  const certo = pasta(); mkdirSync(certo);
  const ok = await baixa(nome, "2.0.0", asset, certo);
  check("versão certa: o artefato conferido chega ao destino", ok.ok === true && readFileSync(join(certo, real("2.0.0"))).equals(gera("2.0.0")) && lista(certo).length === 1, JSON.stringify([ok, lista(certo)]));

  const velho = pasta(); mkdirSync(velho); writeFileSync(join(velho, real("2.0.0")), "DO-USUARIO");
  const replay = { ...mapa };
  for (const sufixo of ["", ".sha256", ".sig"]) { mapa[url(nome, "2.0.0", real("2.0.0")) + sufixo] = replay[url(nome, "1.0.0", real("1.0.0")) + sufixo]; }
  const r = await baixa(nome, "2.0.0", asset, velho);
  check("assinado e com sha256 certo, mas da versão antiga sob a URL da nova: recusa dizendo as duas versões", r.ok === false && /v1\.0\.0/.test(r.reason) && /v2\.0\.0/.test(r.reason), JSON.stringify(r));
  check("o arquivo do usuário fica intacto e a pasta não ganha sobra", readFileSync(join(velho, real("2.0.0")), "utf8") === "DO-USUARIO" && lista(velho).length === 1, lista(velho).join());
  const vazio = pasta(); mkdirSync(vazio);
  await baixa(nome, "2.0.0", asset, vazio);
  check("em pasta vazia nada é gravado", lista(vazio).length === 0, lista(vazio).join());
  const direto = await versaoDivergente(join(velho, real("2.0.0")), { name: nome, version: "2.0.0" }).catch((e) => e.message);
  check("o arquivo do usuário (que não é instalador) também não passa por versão certa", typeof direto === "string", String(direto));

  servir(nome, "2.0.0", real("2.0.0"), semVersao());
  const sem = pasta(); mkdirSync(sem);
  const rs = await baixa(nome, "2.0.0", asset, sem);
  check("sem versão legível no artefato: recusa fechada, nada gravado", rs.ok === false && /ilegível|ausente/.test(rs.reason) && lista(sem).length === 0, JSON.stringify([rs, lista(sem)]));
}

console.log("\n== leitura direta do artefato ==");
{
  const d = pasta(); mkdirSync(d);
  const f = (n, b) => { writeFileSync(join(d, n), b); return join(d, n); };
  const m = { name: "rp-x", version: "3.4.5" };
  check("zip na versão pedida confere", (await versaoDivergente(f("a.zip", instaladorZip("3.4.5")), m)) === null);
  check("zip de outra versão recusa", /v3\.4\.4/.test(await versaoDivergente(f("b.zip", instaladorZip("3.4.4")), m) ?? ""));
  check("zip truncado (sem diretório central) recusa", typeof (await versaoDivergente(f("c.zip", instaladorZip("3.4.5").subarray(0, 40)), m).catch((e) => e.message)) === "string");
  check("exe na versão pedida confere", (await versaoDivergente(f("a.exe", instaladorExe("3.4.5")), m)) === null);
  check("exe de outra versão recusa", /v3\.4\.4/.test(await versaoDivergente(f("b.exe", instaladorExe("3.4.4")), m) ?? ""));
  check("exe sem seção .rsrc recusa", typeof (await versaoDivergente(f("c.exe", instaladorExe("3.4.5", { rsrc: ".data" })), m).catch((e) => e.message)) === "string");
  check("arquivo .exe que não é PE recusa", typeof (await versaoDivergente(f("d.exe", Buffer.from("isto não é um executável")), m).catch((e) => e.message)) === "string");
  check("exe grande (24 MiB de dados depois do stub) confere", (await versaoDivergente(f("e.exe", instaladorExe("3.4.5", { corpo: 24 * 2 ** 20 })), m)) === null);
  check("outros formatos (.msi) seguem como vieram", (await versaoDivergente(f("a.msi", Buffer.from("x")), m)) === null);
  check("versão do descritor que não é semver recusa também no zip", /não é semver/.test(await versaoDivergente(f("f.zip", instaladorZip("3.4.5")), { name: "rp-x", version: "3.4" }) ?? ""));
}

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
