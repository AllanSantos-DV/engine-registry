// test-maxversion-volta.mjs — a volta automática devolve o teto anti-rollback à versão que voltou.
//
// O que precisa ser verdade:
//   • instalar grava a maior versão vista; depois da volta (via rollback), a maior vista é a versão para a qual o motor voltou;
//   • com isso uma correção de número menor que a versão que não subiu é aceita, e uma versão menor que a que voltou continua recusada;
//   • troca que não é volta (ensure, auto-update, version) nunca baixa a maior vista.
// Hermético: HOME e ENGINE_KIT_HOME isolados, só trust.json e history.jsonl de um diretório temporário.
//
//   node tests/test-maxversion-volta.mjs
import "./_tmp.mjs";
import { mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ee-maxv-"));
const KIT_HOME = join(RUN, "kit-home");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: KIT_HOME });
const { noteVersion, recordSwap, rollbackReason, readTrust, cmpVer } = await import("../kit/trust.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const maxDe = (m) => readTrust()[m]?.maxVersion;

noteVersion("mv-volta", "1.0.0");
noteVersion("mv-volta", "1.1.0");
recordSwap("mv-volta", "1.0.0", "1.1.0", "auto-update");
check("noteVersion grava a maior vista", maxDe("mv-volta") === "1.1.0", String(maxDe("mv-volta")));

recordSwap("mv-volta", "1.1.0", "1.0.0", "rollback");
check("depois da volta, a maior vista é a versão para a qual voltou", maxDe("mv-volta") === "1.0.0", String(maxDe("mv-volta")));
check("correção de número menor que a que não subiu é aceita", !rollbackReason("mv-volta", "1.0.5"));
check("versão menor que a que voltou continua recusada", Boolean(rollbackReason("mv-volta", "0.9.0")));

noteVersion("mv-outra", "2.0.0");
recordSwap("mv-outra", "2.0.0", "1.0.0", "version");
check("troca por --version não baixa a maior vista (downgrade explícito)", maxDe("mv-outra") === "2.0.0", String(maxDe("mv-outra")));
recordSwap("mv-outra", null, "2.0.0", "ensure");
check("ensure não mexe na maior vista", maxDe("mv-outra") === "2.0.0");

noteVersion("mv-janela", "1.5.0");
recordSwap("mv-janela", null, "1.5.0", "ensure");
recordSwap("mv-janela", "1.5.0", "1.2.0", "version");
noteVersion("mv-janela", "1.6.0");
recordSwap("mv-janela", "1.2.0", "1.6.0", "auto-update");
recordSwap("mv-janela", "1.6.0", "1.2.0", "rollback");
check("depois de um downgrade explícito e de uma volta, a maior vista é a versão instalada", maxDe("mv-janela") === "1.2.0", String(maxDe("mv-janela")));
check("abaixo da versão instalada continua recusada", Boolean(rollbackReason("mv-janela", "1.1.0")));
check("acima da instalada é aceita (é subida, não rollback)", !rollbackReason("mv-janela", "1.4.0"));

noteVersion("mv-ilegivel", "2.0.0");
recordSwap("mv-ilegivel", "2.0.0", null, "rollback");
check("volta para uma anterior de versão ilegível não apaga a maior vista", maxDe("mv-ilegivel") === "2.0.0", String(maxDe("mv-ilegivel")));
check("e a versão menor continua recusada", Boolean(rollbackReason("mv-ilegivel", "1.0.0")));

noteVersion("mv-pre", "2.0.0-rc.1");
check("a versão final depois do pré-release dela não é rollback", !rollbackReason("mv-pre", "2.0.0"), rollbackReason("mv-pre", "2.0.0"));
noteVersion("mv-final", "2.0.0");
check("o pré-release depois da versão final é rollback", Boolean(rollbackReason("mv-final", "2.0.0-rc.1")));
check("pré-releases ordenam por número e build metadata não conta", cmpVer("2.0.0-rc.2", "2.0.0-rc.10") < 0 && cmpVer("1.10.0", "1.9.0") > 0 && cmpVer("1.0.0+a", "1.0.0+b") === 0);

console.log(failures ? `\n== ${failures} FALHA(S) ==` : "\n== TUDO VERDE ==");
process.exit(failures ? 1 : 0);
