/**
 * Bot Keep-Alive Local / PM2 / Node.js
 * Mantém o servidor https://autopecascanada.onrender.com sempre acordado
 * fazendo requisições a cada 10 minutos.
 */
const RENDER_URL = 'https://autopecascanada.onrender.com';
const INTERVALO_MS = 10 * 60 * 1000; // 10 minutos

async function enviarPing() {
  const agora = new Date().toLocaleString('pt-BR');
  try {
    const res = await fetch(`${RENDER_URL}/`);
    console.log(`[${agora}] ✅ Ping enviado com sucesso! Status: ${res.status}`);
  } catch (err) {
    console.error(`[${agora}] ❌ Falha ao pingar servidor:`, err.message);
  }
}

console.log(`🤖 Bot Keep-Alive iniciado para ${RENDER_URL} (a cada 10 min)`);
enviarPing();
setInterval(enviarPing, INTERVALO_MS);
