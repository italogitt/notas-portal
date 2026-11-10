import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { ARQUIVO_VIDA } from "./config.js";

// ---------- Sinal de vida semanal (vida.json) ----------
//
// Toda segunda-feira, na primeira execução bem-sucedida a partir das 8h
// (horário de Brasília), o monitor manda um resumo no Discord. Se o resumo
// não chegar, é sinal de que o monitor parou de rodar.

const DIA_DA_SEMANA = 1; // 0 = domingo, 1 = segunda-feira...
const HORA_MINIMA = 8;

const DIAS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function emBrasilia(data) {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
      weekday: "short",
    })
      .formatToParts(data)
      .map(({ type, value }) => [type, value]),
  );

  return {
    dia: `${partes.year}-${partes.month}-${partes.day}`,
    hora: Number(partes.hour),
    diaDaSemana: DIAS.indexOf(partes.weekday),
  };
}

export function diaEmBrasilia(data) {
  return emBrasilia(data).dia;
}

export function deveEnviarSinalDeVida(vida, agora = new Date()) {
  const { dia, hora, diaDaSemana } = emBrasilia(agora);

  return (
    diaDaSemana === DIA_DA_SEMANA &&
    hora >= HORA_MINIMA &&
    vida.ultimoSinal !== dia
  );
}

export function lerVida() {
  if (!existsSync(ARQUIVO_VIDA)) return {};

  try {
    return JSON.parse(readFileSync(ARQUIVO_VIDA, "utf8")) ?? {};
  } catch {
    return {};
  }
}

export function gravarVida(vida) {
  writeFileSync(ARQUIVO_VIDA, JSON.stringify(vida, null, 2));
}
