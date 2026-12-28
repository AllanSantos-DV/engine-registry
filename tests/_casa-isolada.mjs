// tests/_casa-isolada.mjs — importado depois de _tmp.mjs, antes de qualquer módulo do kit: o HOME, o LOCALAPPDATA e o
// ENGINE_KIT_HOME do teste (e dos filhos que herdam o ambiente) caem numa pasta da rodada, nunca nas pastas reais do dono.
import "./_tmp.mjs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const casa = mkdtempSync(join(tmpdir(), "casa-"));
Object.assign(process.env, { HOME: casa, USERPROFILE: casa, APPDATA: casa, LOCALAPPDATA: casa, TEMP: casa, TMP: casa, TMPDIR: casa, ENGINE_KIT_HOME: join(casa, "kit-home"), ENGINE_KIT_NO_NOTIFY: "1" });
