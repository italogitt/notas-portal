import { TIMEOUT } from "../config.js";
import { FalhaDiscord } from "../erros.js";

export async function enviarDiscord(texto) {
  const url = process.env.DISCORD_WEBHOOK_URL;

  if (!url) {
    throw new FalhaDiscord("DISCORD_WEBHOOK_URL não definida no .env");
  }

  let response;

  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: texto,
        allowed_mentions: { parse: [] },
      }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch (erro) {
    const motivo =
      erro.name === "TimeoutError" ? "tempo esgotado" : (erro.cause?.code ?? erro.message);
    throw new FalhaDiscord(`Não foi possível falar com o Discord (${motivo}).`);
  }

  if (!response.ok) {
    throw new FalhaDiscord(`O Discord recusou a mensagem. Status: ${response.status}`);
  }
}
