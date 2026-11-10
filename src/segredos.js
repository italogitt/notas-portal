// ---------- Segurança: esconder dados sensíveis das mensagens ----------

// Valores obtidos durante a execução (token, cookies).
const segredosRegistrados = new Set();

export function registrarSegredo(valor) {
  segredosRegistrados.add(valor);
}

export function ocultarSegredos(texto) {
  const segredos = [
    process.env.PORTAL_PASSWORD,
    process.env.PORTAL_USER,
    process.env.DISCORD_WEBHOOK_URL,
    ...segredosRegistrados,
  ];

  let resultado = String(texto);

  // Do mais longo para o mais curto: se um segredo contém outro, some inteiro.
  segredos.sort((a, b) => (b?.length ?? 0) - (a?.length ?? 0));

  for (const segredo of segredos) {
    if (segredo && segredo.length >= 4) {
      resultado = resultado.replaceAll(segredo, "[oculto]");
    }
  }

  return resultado;
}
