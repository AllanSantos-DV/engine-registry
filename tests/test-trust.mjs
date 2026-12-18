// test-trust.mjs — prova a RAIZ DE CONFIANÇA local (kit/trust.mjs).
//
// Cenário que motivou: a `publicKey` vinha do mesmo manifest que o kit baixa. Quem controla o
// repo troca artefato + assinatura + chave, e o fail-closed aprova — a tranca com a chave
// pendurada na porta. Aqui o kit passa a lembrar a chave e recusar a troca.
// O pin do consumidor (`trustedKeys`) que não é chave hex de 64 caracteres é recusado, nunca ignorado.
import "./_tmp.mjs";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const KIT = pathToFileURL(join(import.meta.dirname, "..", "kit", "trust.mjs")).href;
const K5 = "e5".repeat(32);
let fail = 0;
const check = (name, cond, detail = "") => {
  console.log(`  ${cond ? "OK  " : "FALHOU"} ${name}${cond ? "" : ` — ${detail}`}`);
  if (!cond) fail++;
};

/** Roda `checkTrust` num HOME de kit isolado (ENGINE_KIT_HOME), como um processo novo faria. */
function trust(home, args) {
  const code =
    `import { checkTrust, trustPath } from ${JSON.stringify(KIT)};` +
    `const r = checkTrust(${args});` +
    `process.stdout.write(JSON.stringify({ ...r, path: trustPath() }));`;
  const p = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, ENGINE_KIT_HOME: home },
  });
  try { return JSON.parse(p.stdout); } catch { return { ok: false, reason: `saída inesperada: ${p.stdout}${p.stderr}` }; }
}

console.log("== raiz de confiança (trust root) ==");
const home = mkdtempSync(join(tmpdir(), "trust-"));

// 1. Primeiro contato: grava a chave (TOFU) e deixa passar.
const primeiro = trust(home, `"mcp-gateway", "aaaa1111"`);
check("1ª vez grava a chave (TOFU) e aprova", primeiro.ok === true && primeiro.tofu === true, JSON.stringify(primeiro));
check("gravou o arquivo de confiança", existsSync(join(home, "trust.json")), join(home, "trust.json"));

// 2. Mesma chave depois: aprova sem TOFU (não fica re-gravando).
const mesma = trust(home, `"mcp-gateway", "aaaa1111"`);
check("mesma chave aprova sem re-gravar", mesma.ok === true && mesma.tofu === false, JSON.stringify(mesma));

// 3. O ATAQUE: registry comprometido devolve outra chave (com .sig que casa com ela).
const trocada = trust(home, `"mcp-gateway", "bbbb2222"`);
check("chave TROCADA pelo registry = ABORT", trocada.ok === false && /MUDOU/.test(trocada.reason ?? ""), JSON.stringify(trocada));

// 4. Motor diferente não é contaminado pela confiança do vizinho.
const outro = trust(home, `"embed-house", "cccc3333"`);
check("outro motor tem confiança independente", outro.ok === true && outro.tofu === true, JSON.stringify(outro));

// 5. Pin explícito do consumidor: registry divergente = ABORT já no 1º contato (sem TOFU).
const virgem = mkdtempSync(join(tmpdir(), "trust-pin-"));
const pinRuim = trust(virgem, `"vox-engine", "dddd4444", { trustedKeys: { "vox-engine": "${K5}" } }`);
check("pin do consumidor vence o registry (divergiu = ABORT)", pinRuim.ok === false && /FIXADA/.test(pinRuim.reason ?? ""), JSON.stringify(pinRuim));
check("ABORT por pin NÃO grava confiança", !existsSync(join(virgem, "trust.json")) || !JSON.parse(readFileSync(join(virgem, "trust.json"), "utf8"))["vox-engine"], "gravou mesmo abortando");

// 6. Pin batendo com o registry: aprova e registra a origem como "pinned".
const pinBom = trust(virgem, `"vox-engine", "${K5}", { trustedKeys: { "vox-engine": "${K5}" } }`);
check("pin coincidente aprova", pinBom.ok === true, JSON.stringify(pinBom));
check("origem registrada como 'pinned'", JSON.parse(readFileSync(join(virgem, "trust.json"), "utf8"))["vox-engine"]?.source === "pinned", readFileSync(join(virgem, "trust.json"), "utf8"));

// 6b. Pin que não é chave hex de 64: recusa explícita, nunca ignorado em silêncio (que cairia no TOFU).
const K = "ab".repeat(32), invalido = mkdtempSync(join(tmpdir(), "trust-pin-ruim-"));
for (const [nome, pin] of [["vazio", '""'], ["objeto", "{}"], ["número", "123"], ["curto", '"eeee5555"'], ["não hex", `"${"zz".repeat(32)}"`], ["nulo", "null"]]) {
  const r = trust(invalido, `"vox-engine", "${K}", { trustedKeys: { "vox-engine": ${pin} } }`);
  check(`pin ${nome} = recusa "pin inválido", sem gravar`, r.ok === false && /pin inválido/.test(r.reason ?? "") && !existsSync(join(invalido, "trust.json")), JSON.stringify(r));
}
const semPin = trust(invalido, `"vox-engine", "${K}", { trustedKeys: { "vox-engine": undefined } }`);
check("pin undefined vale como ausente", semPin.ok === true && semPin.tofu === true, JSON.stringify(semPin));
const pinMaiusculo = trust(invalido, `"vox-engine", "${K}", { trustedKeys: { "vox-engine": "${K.toUpperCase()}" } }`);
check("pin hex em maiúsculas vale (sem distinguir caixa)", pinMaiusculo.ok === true, JSON.stringify(pinMaiusculo));

// 7. Arquivo de confiança ilegível falha fechado: voltar ao TOFU regravaria o arquivo só com esta
//    entrada e apagaria as chaves de primeiro contato e os pins dos outros motores.
const corrompido = mkdtempSync(join(tmpdir(), "trust-corr-"));
mkdirSync(corrompido, { recursive: true });
writeFileSync(join(corrompido, "trust.json"), "{ isto nao e json");
const corr = trust(corrompido, `"mcp-gateway", "aaaa1111"`);
check("trust.json ilegível → recusa explicando", corr.ok === false && /ilegível/.test(corr.reason), JSON.stringify(corr));
check("trust.json ilegível fica intacto", readFileSync(join(corrompido, "trust.json"), "utf8") === "{ isto nao e json");

for (const d of [home, virgem, corrompido, invalido]) rmSync(d, { recursive: true, force: true });
console.log(fail ? `\n${fail} FALHA(S)` : "\nTUDO VERDE");
process.exit(fail ? 1 : 0);
