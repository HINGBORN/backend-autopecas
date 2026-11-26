const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const multer = require('multer');

const app = express();
app.use(cors());
app.use(express.json());

const upload = multer({ storage: multer.memoryStorage() });

mongoose.connect(process.env.MONGO_URI)
  .then(() => console.log("✅ Conectado ao MongoDB com sucesso!"))
  .catch((err) => console.log("❌ Erro ao conectar ao MongoDB:", err));

const pecaSchema = new mongoose.Schema({
  id: String,
  nome: String,
  marca: String,
  estoque: Number,
  preco: Number,
  localizacao: String,
  qrToken: String,
  dataCadastro: { type: Date, default: Date.now },
  imagemUrl: String,
  imagensUrls: [String]
});

const Peca = mongoose.model('Peca', pecaSchema);

// Schema de Histórico (Movimentações de Estoque, Orçamentos Pendentes e Histórico de Vendas)
const historicoSchema = new mongoose.Schema({
  tipo: { type: String, required: true }, // 'orcamento_pendente' | 'venda' | 'saida_estoque' | 'entrada_estoque'
  status: { type: String, default: 'concluido' }, // 'pendente' | 'aprovado' | 'cancelado' | 'concluido'
  data: { type: Date, default: Date.now },
  pecaId: String,
  codigoPeca: String,
  nomePeca: String,
  marca: String,
  quantidade: { type: Number, default: 1 },
  valorUnitario: { type: Number, default: 0 },
  valorTotal: { type: Number, default: 0 },
  motivo: String, // Ex: 'Venda Balcão', 'Venda Orçamento #1234', 'Devolução/Avaria', 'Ajuste'
  cliente: String,
  clienteFone: String,
  veiculo: String,
  vendedor: String,
  orcamentoNumero: String,
  dadosOrcamentoCabecalho: mongoose.Schema.Types.Mixed,
  itensVenda: [
    {
      tipo: String,
      origem: String,
      codigo: String,
      descricao: String,
      qtd: Number,
      precoUnit: Number,
      desconto: Number,
      total: Number
    }
  ]
});

const Historico = mongoose.model('Historico', historicoSchema);

const BACKEND_URL = process.env.RENDER_EXTERNAL_URL || 'https://autopecascanada.onrender.com';

function formatarMoedaBRL(valor) {
  const numero = parseFloat(String(valor || 0).replace(',', '.'));
  if (isNaN(numero)) return 'R$ 0,00';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(numero);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

async function buscarPecaPorIdentificador(identificador) {
  let peca = null;
  if (mongoose.Types.ObjectId.isValid(identificador)) {
    peca = await Peca.findById(identificador);
  }
  if (!peca) {
    peca = await Peca.findOne({
      $or: [
        { id: identificador },
        { qrToken: identificador }
      ]
    });
  }
  return peca;
}

async function uploadParaImgBB(fileBuffer) {
  const base64Image = fileBuffer.toString('base64');
  const formData = new URLSearchParams();
  formData.append('key', process.env.IMGBB_API_KEY);
  formData.append('image', base64Image);

  try {
    const response = await fetch('https://api.imgbb.com/1/upload', {
      method: 'POST',
      body: formData
    });
    const data = await response.json();
    return data.success ? data.data.url : null;
  } catch (error) {
    console.error("Erro no upload do ImgBB:", error);
    return null;
  }
}

app.get('/', (req, res) => res.json({
  message: "Servidor da Auto Peças Canadá está funcionando!",
  status: "online",
  timestamp: new Date().toISOString()
}));

app.get('/ping', (req, res) => res.status(200).json({
  status: "alive",
  timestamp: new Date().toISOString()
}));

// =========================================================================
// ROTA /p/:identificador - ESTILO SHOPEE / MERCADO LIVRE
// 1. Quando o WhatsApp lê o link, entrega a 1ª foto anexada na peça (og:image),
//    o Título com Nome + Marca e a Descrição com Preço igualzinho ao card da Shopee!
// 2. Quando o cliente clica no card do WhatsApp, abre a página completa do produto
//    direto aqui mesmo (sem erro e sem precisar redirecionar)!
// =========================================================================
app.get('/p/:identificador', async (req, res) => {
  try {
    const { identificador } = req.params;
    const peca = await buscarPecaPorIdentificador(identificador);

    if (!peca) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(404).send(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Peça não encontrada - Canada Auto Peças</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; background:#f5f5f5; display:flex; align-items:center; justify-content:center; height:100vh; margin:0; }
    .box { background:#fff; padding:32px; border-radius:12px; text-align:center; max-width:400px; box-shadow:0 4px 20px rgba(0,0,0,0.08); }
    h2 { color:#e74c3c; margin-bottom:10px; }
    p { color:#555; }
  </style>
</head>
<body>
  <div class="box">
    <h2>Peça não encontrada</h2>
    <p>O código <strong>#${escapeHtml(identificador)}</strong> pode já ter sido vendido ou não está mais disponível no estoque.</p>
  </div>
</body>
</html>`);
    }

    const nomePeca = peca.nome || 'Peça Automotiva';
    const marcaPeca = peca.marca || 'Multimarcas';
    const codigoPeca = peca.id || identificador;
    const precoFormatado = formatarMoedaBRL(peca.preco);
    const qtdEstoque = parseInt(peca.estoque ?? 1);

    const fotos = (peca.imagensUrls && peca.imagensUrls.length > 0)
      ? peca.imagensUrls
      : (peca.imagemUrl ? [peca.imagemUrl] : []);

    // Puxa sempre a PRIMEIRA FOTO anexada na peça para o Preview do WhatsApp
    const fotoPreview = fotos.length > 0
      ? fotos[0]
      : 'https://hingborn.github.io/autope-as-canada/images/favicon.jpg';

    const linkAnuncio = `${BACKEND_URL}/p/${encodeURIComponent(codigoPeca)}`;
    const ogTitle = `${nomePeca} (${marcaPeca}) - ${precoFormatado}`;
    const ogDesc = `Compre ${nomePeca} • Marca: ${marcaPeca} • Cód: #${codigoPeca} por ${precoFormatado} na Canada Auto Peças!`;

    const msgWhatsInteresse = `Olá! Vi este anúncio na *Canada Auto Peças* e tenho interesse:\n\n` +
      `🔧 *${nomePeca}*\n` +
      `💰 *Valor:* ${precoFormatado}\n` +
      `🏷️ *Código:* #${codigoPeca}\n` +
      `🚗 *Marca:* ${marcaPeca}\n\n` +
      `${linkAnuncio}`;

    const linkWhatsInteresse = `https://api.whatsapp.com/send?text=${encodeURIComponent(msgWhatsInteresse)}`;
    const fotosJson = JSON.stringify(fotos.length > 0 ? fotos : [fotoPreview]);

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(ogTitle)} | Canada Auto Peças</title>

  <!-- META TAGS OPEN GRAPH (GERA O CARD COM FOTO GRANDE ESTILO SHOPEE NO WHATSAPP) -->
  <meta property="og:type" content="product" />
  <meta property="og:site_name" content="Canada Auto Peças" />
  <meta property="og:title" content="${escapeHtml(ogTitle)}" />
  <meta property="og:description" content="${escapeHtml(ogDesc)}" />
  <meta property="og:image" content="${escapeHtml(fotoPreview)}" />
  <meta property="og:image:secure_url" content="${escapeHtml(fotoPreview)}" />
  <meta property="og:image:width" content="800" />
  <meta property="og:image:height" content="800" />
  <meta property="og:url" content="${escapeHtml(linkAnuncio)}" />

  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(ogTitle)}" />
  <meta name="twitter:description" content="${escapeHtml(ogDesc)}" />
  <meta name="twitter:image" content="${escapeHtml(fotoPreview)}" />

  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.2/css/all.min.css">
  <style>
    :root {
      --ml-yellow: #FFE600;
      --ml-blue: #3483FA;
      --ml-green: #00A650;
      --shopee-orange: #EE4D2D;
      --bg-gray: #EDEDED;
    }
    * { margin:0; padding:0; box-sizing:border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; }
    body { background: var(--bg-gray); color:#333; padding-bottom: 85px; }
    .ml-header { background: var(--ml-yellow); padding: 12px 16px; position: sticky; top:0; z-index:100; box-shadow: 0 2px 6px rgba(0,0,0,0.08); }
    .ml-header-inner { max-width: 1140px; margin:0 auto; display:flex; align-items:center; justify-content:space-between; }
    .ml-brand { display:flex; align-items:center; gap:10px; text-decoration:none; color:#111; }
    .ml-brand-icon { background:#111; color:var(--ml-yellow); width:40px; height:40px; border-radius:8px; display:flex; align-items:center; justify-content:center; font-size:1.2rem; font-weight:900; }
    .ml-brand-text h1 { font-size: 1.1rem; font-weight: 800; color:#111; }
    .ml-brand-text span { font-size: 0.75rem; color:#333; font-weight:600; display:flex; align-items:center; gap:4px; }
    .ml-brand-text span i { color: var(--ml-blue); }
    .ml-badge-top { background:#111; color:var(--ml-yellow); padding:6px 12px; border-radius:20px; font-size:0.76rem; font-weight:700; display:flex; align-items:center; gap:6px; }
    .ml-container { max-width: 1140px; margin: 18px auto; padding: 0 12px; }
    .ml-card { background:#fff; border-radius:8px; box-shadow: 0 1px 4px rgba(0,0,0,0.1); overflow:hidden; }
    .ml-grid { display:grid; grid-template-columns: 72px 1fr 370px; gap:24px; padding:24px; }
    @media (max-width: 920px) {
      .ml-grid { grid-template-columns: 1fr; padding:14px; gap:16px; }
      .ml-thumbs-vert { display:none !important; }
    }
    .ml-thumbs-vert { display:flex; flex-direction:column; gap:10px; }
    .ml-thumb { width:62px; height:62px; border-radius:6px; border:2px solid #e0e0e0; overflow:hidden; cursor:pointer; padding:2px; }
    .ml-thumb.active, .ml-thumb:hover { border-color: var(--ml-blue); }
    .ml-thumb img { width:100%; height:100%; object-fit:cover; border-radius:4px; }
    .ml-photo-box { position:relative; width:100%; height:430px; background:#fafafa; border-radius:8px; border:1px solid #eee; display:flex; align-items:center; justify-content:center; overflow:hidden; }
    @media (max-width: 600px) { .ml-photo-box { height: 330px; } }
    .ml-photo-box img { width:100%; height:100%; object-fit:contain; }
    .photo-counter { position:absolute; top:12px; left:12px; background:rgba(0,0,0,0.65); color:#fff; padding:4px 12px; border-radius:20px; font-size:0.8rem; font-weight:700; }
    .ml-thumbs-horiz { display:none; gap:8px; margin-top:10px; overflow-x:auto; }
    @media (max-width: 920px) { .ml-thumbs-horiz { display:flex; } }
    .ml-buy-box { border:1px solid #e5e5e5; border-radius:8px; padding:20px; display:flex; flex-direction:column; gap:14px; }
    .ml-cond { font-size:0.82rem; color:#666; display:flex; justify-content:space-between; align-items:center; }
    .cod-pill { background:#e8f4fd; color:var(--ml-blue); font-weight:700; padding:3px 9px; border-radius:4px; font-size:0.78rem; }
    .ml-title { font-size:1.38rem; font-weight:700; color:#111; line-height:1.25; }
    .ml-stars { color:#FFB800; font-size:0.85rem; display:flex; align-items:center; gap:5px; }
    .ml-stars span { color:#666; }
    .ml-price { font-size:2.2rem; font-weight:400; color:#111; }
    .ml-pix-tag { color:var(--ml-green); font-size:0.92rem; font-weight:700; display:flex; align-items:center; gap:5px; margin-top:4px; }
    .ml-perks { border-top:1px solid #f0f0f0; border-bottom:1px solid #f0f0f0; padding:12px 0; display:flex; flex-direction:column; gap:10px; font-size:0.88rem; }
    .ml-perk { display:flex; gap:10px; align-items:flex-start; }
    .ml-perk i { color:var(--ml-green); font-size:1.05rem; margin-top:2px; }
    .ml-perk strong { color:var(--ml-green); display:block; }
    .btn-whats { background:#25D366; color:#fff; text-decoration:none; padding:14px; border-radius:6px; font-size:1rem; font-weight:700; display:flex; align-items:center; justify-content:center; gap:8px; box-shadow: 0 4px 12px rgba(37,211,102,0.25); }
    .btn-copy { background:rgba(52,131,250,0.12); color:var(--ml-blue); border:none; padding:12px; border-radius:6px; font-size:0.95rem; font-weight:700; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:8px; }
    .ml-specs { padding:24px; border-top:1px solid #ebebeb; }
    .ml-specs h3 { font-size:1.2rem; margin-bottom:14px; color:#111; }
    .ml-table { width:100%; max-width:700px; border-collapse:collapse; border:1px solid #e5e5e5; border-radius:6px; overflow:hidden; }
    .ml-table tr:nth-child(odd) { background:#f5f5f5; }
    .ml-table th, .ml-table td { padding:12px 16px; text-align:left; font-size:0.92rem; }
    .ml-table th { width:40%; color:#333; }
    .sticky-bar { display:none; position:fixed; bottom:0; left:0; right:0; background:#fff; border-top:1px solid #ddd; padding:10px 14px; z-index:999; align-items:center; justify-content:space-between; box-shadow:0 -2px 10px rgba(0,0,0,0.08); }
    @media (max-width: 768px) { .sticky-bar { display:flex; } }
  </style>
</head>
<body>
  <header class="ml-header">
    <div class="ml-header-inner">
      <div class="ml-brand">
        <div class="ml-brand-icon"><i class="fa-solid fa-car-side"></i></div>
        <div class="ml-brand-text">
          <h1>CANADA AUTO PEÇAS</h1>
          <span><i class="fa-solid fa-circle-check"></i> Loja Oficial Verificada</span>
        </div>
      </div>
      <div class="ml-badge-top"><i class="fa-solid fa-shield-halved"></i> Compra Garantida</div>
    </div>
  </header>

  <main class="ml-container">
    <div class="ml-card">
      <div class="ml-grid">
        <div id="thumbsVert" class="ml-thumbs-vert"></div>
        <div>
          <div class="ml-photo-box">
            <span id="photoCounter" class="photo-counter">1 / 1</span>
            <img id="mainImg" src="${escapeHtml(fotoPreview)}" alt="${escapeHtml(nomePeca)}">
          </div>
          <div id="thumbsHoriz" class="ml-thumbs-horiz"></div>
        </div>
        <div class="ml-buy-box">
          <div class="ml-cond">
            <span>Peça Revisada | Original</span>
            <span class="cod-pill">Cód. #${escapeHtml(codigoPeca)}</span>
          </div>
          <h1 class="ml-title">${escapeHtml(nomePeca)}</h1>
          <div class="ml-stars">
            <strong>5.0</strong>
            <i class="fa-solid fa-star"></i><i class="fa-solid fa-star"></i><i class="fa-solid fa-star"></i><i class="fa-solid fa-star"></i><i class="fa-solid fa-star"></i>
            <span>(Qualidade Verificada)</span>
          </div>
          <div>
            <div class="ml-price">${escapeHtml(precoFormatado)}</div>
            <div class="ml-pix-tag"><i class="fa-brands fa-pix"></i> Disponível para retirada ou envio imediato</div>
          </div>
          <div class="ml-perks">
            <div class="ml-perk">
              <i class="fa-solid fa-truck-fast"></i>
              <div>
                <strong>Pronta Entrega na Canada Auto Peças</strong>
                <span style="color:#666;">Marca: ${escapeHtml(marcaPeca)}</span>
              </div>
            </div>
            <div class="ml-perk">
              <i class="fa-solid fa-camera"></i>
              <div>
                <strong>Fotos reais da peça em estoque</strong>
                <span style="color:#666;">Procedência e garantia da loja</span>
              </div>
            </div>
          </div>
          <div style="font-weight:700; color:${qtdEstoque > 0 ? '#00a650' : '#e67e22'};">
            <i class="fa-solid fa-circle-check"></i> ${qtdEstoque > 0 ? 'Disponível em estoque' : 'Disponibilidade sob consulta'}
          </div>
          <a href="${escapeHtml(linkWhatsInteresse)}" target="_blank" class="btn-whats">
            <i class="fa-brands fa-whatsapp" style="font-size:1.25rem;"></i> Comprar / Negociar no WhatsApp
          </a>
          <button id="btnShare" class="btn-copy">
            <i class="fa-solid fa-share-nodes"></i> Compartilhar Anúncio
          </button>
        </div>
      </div>

      <div class="ml-specs">
        <h3>Características do produto</h3>
        <table class="ml-table">
          <tbody>
            <tr><th>Nome da Peça</th><td>${escapeHtml(nomePeca)}</td></tr>
            <tr><th>Marca / Montadora</th><td>${escapeHtml(marcaPeca)}</td></tr>
            <tr><th>Código de Referência</th><td>#${escapeHtml(codigoPeca)}</td></tr>
            <tr><th>Vendido por</th><td><strong>Canada Auto Peças</strong></td></tr>
          </tbody>
        </table>
      </div>
    </div>
  </main>

  <div class="sticky-bar">
    <div>
      <span style="font-size:0.75rem; color:#666; display:block;">Valor à vista</span>
      <strong style="font-size:1.25rem; color:#111;">${escapeHtml(precoFormatado)}</strong>
    </div>
    <a href="${escapeHtml(linkWhatsInteresse)}" target="_blank" class="btn-whats" style="padding:11px 18px; font-size:0.92rem;">
      <i class="fa-brands fa-whatsapp"></i> Chamar no WhatsApp
    </a>
  </div>

  <script>
    const fotos = ${fotosJson};
    const mainImg = document.getElementById('mainImg');
    const counter = document.getElementById('photoCounter');
    const vert = document.getElementById('thumbsVert');
    const horiz = document.getElementById('thumbsHoriz');
    counter.textContent = '1 / ' + fotos.length;

    fotos.forEach((url, idx) => {
      const makeThumb = () => {
        const d = document.createElement('div');
        d.className = 'ml-thumb ' + (idx === 0 ? 'active' : '');
        d.innerHTML = '<img src="' + url + '">';
        d.onclick = () => {
          mainImg.src = url;
          counter.textContent = (idx + 1) + ' / ' + fotos.length;
          document.querySelectorAll('.ml-thumb').forEach(el => el.classList.remove('active'));
          if (vert.children[idx]) vert.children[idx].classList.add('active');
          if (horiz.children[idx]) horiz.children[idx].classList.add('active');
        };
        return d;
      };
      vert.appendChild(makeThumb());
      horiz.appendChild(makeThumb());
    });

    document.getElementById('btnShare').onclick = async () => {
      const shareText = 'Confira ${escapeHtml(nomePeca)} (${escapeHtml(marcaPeca)}) por ${escapeHtml(precoFormatado)}. Encontre na Canada Auto Peças agora!\\n${escapeHtml(linkAnuncio)}';
      if (navigator.share) {
        try { await navigator.share({ title: '${escapeHtml(ogTitle)}', text: shareText, url: '${escapeHtml(linkAnuncio)}' }); return; } catch(e) {}
      }
      await navigator.clipboard.writeText(shareText);
      alert('Anúncio copiado com sucesso!');
    };
  </script>
</body>
</html>`);
  } catch (error) {
    res.status(500).send("Erro ao carregar anúncio da peça.");
  }
});

// Listar todas as peças
app.get('/pecas', async (req, res) => {
  try {
    const pecas = await Peca.find();
    res.json(pecas);
  } catch (error) {
    res.status(500).json({ message: "Erro ao buscar peças." });
  }
});

// Buscar uma peça específica por _id do Mongo, código (id) ou qrToken
app.get('/pecas/:identificador', async (req, res) => {
  try {
    const peca = await buscarPecaPorIdentificador(req.params.identificador);
    if (!peca) {
      return res.status(404).json({ message: "Peça não encontrada." });
    }
    res.json(peca);
  } catch (error) {
    res.status(500).json({ message: "Erro ao buscar detalhes da peça." });
  }
});

// Criar nova peça com geração automática de token único para o QR Code
app.post('/pecas', upload.array('imagens', 4), async (req, res) => {
  try {
    let urlsDasFotos = [];
    if (req.files && req.files.length > 0) {
      for (const file of req.files) {
        const url = await uploadParaImgBB(file.buffer);
        if (url) urlsDasFotos.push(url);
      }
    }

    const codigoLimpo = String(req.body.id || '').trim();
    const randomSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
    const qrToken = `APC-${codigoLimpo || 'PECA'}-${Date.now().toString(36).toUpperCase()}-${randomSuffix}`;

    const novaPeca = new Peca({
      ...req.body,
      qrToken: req.body.qrToken || qrToken,
      imagemUrl: urlsDasFotos[0] || '', // Define a 1ª foto como Foto de Preview principal
      imagensUrls: urlsDasFotos
    });

    await novaPeca.save();
    res.status(201).json(novaPeca);

  } catch (error) {
    res.status(500).json({ message: "Erro ao salvar nova peça." });
  }
});

// Atualizar peça existente
app.put('/pecas/:_id', upload.array('imagens', 4), async (req, res) => {
  try {
    let dadosAtualizados = { ...req.body };

    if (req.body.imagensUrlsMantidas) {
      try {
        dadosAtualizados.imagensUrls = JSON.parse(req.body.imagensUrlsMantidas);
      } catch (e) {
        dadosAtualizados.imagensUrls = [];
      }
    } else if (!req.files || req.files.length === 0) {
      delete dadosAtualizados.imagensUrls;
    }

    if (req.files && req.files.length > 0) {
      let urlsDasFotosNovas = [];
      for (const file of req.files) {
        const url = await uploadParaImgBB(file.buffer);
        if (url) urlsDasFotosNovas.push(url);
      }
      const jaMantidas = dadosAtualizados.imagensUrls || [];
      dadosAtualizados.imagensUrls = [...jaMantidas, ...urlsDasFotosNovas];
    }

    // Sempre sincroniza imagemUrl com a 1ª foto da lista para servir de Preview
    if (Array.isArray(dadosAtualizados.imagensUrls)) {
      dadosAtualizados.imagemUrl = dadosAtualizados.imagensUrls[0] || '';
    }

    const pecaAtualizada = await Peca.findByIdAndUpdate(req.params._id, dadosAtualizados, { new: true });
    res.json(pecaAtualizada);
  } catch (error) {
    res.status(500).json({ message: "Erro ao atualizar peça." });
  }
});

// Limpar TODO o banco de dados de peças
app.delete('/pecas/limpar-tudo', async (req, res) => {
  try {
    const resultado = await Peca.deleteMany({});
    res.json({
      message: "Banco de dados limpo com sucesso! Todas as peças foram removidas.",
      deletados: resultado.deletedCount
    });
  } catch (error) {
    res.status(500).json({ message: "Erro ao limpar o banco de dados." });
  }
});

app.delete('/pecas', async (req, res) => {
  try {
    const resultado = await Peca.deleteMany({});
    res.json({
      message: "Todas as peças foram removidas com sucesso.",
      deletados: resultado.deletedCount
    });
  } catch (error) {
    res.status(500).json({ message: "Erro ao limpar as peças." });
  }
});

// Deletar uma peça específica
app.delete('/pecas/:_id', async (req, res) => {
  try {
    const pecaRemovida = await Peca.findByIdAndDelete(req.params._id);
    if (pecaRemovida) {
      await Historico.create({
        tipo: 'saida_estoque',
        pecaId: String(pecaRemovida._id),
        codigoPeca: pecaRemovida.id || '-',
        nomePeca: pecaRemovida.nome || 'Peça Excluída',
        marca: pecaRemovida.marca || '',
        quantidade: pecaRemovida.estoque || 1,
        valorUnitario: pecaRemovida.preco || 0,
        valorTotal: (pecaRemovida.preco || 0) * (pecaRemovida.estoque || 1),
        motivo: 'Exclusão de cadastro do estoque'
      }).catch(() => {});
    }
    res.json({ message: "Peça deletada com sucesso." });
  } catch (error) {
    res.status(500).json({ message: "Erro ao deletar peça." });
  }
});

// =========================================================================
// ROTAS DE HISTÓRICO (HISTÓRICO DE ESTOQUE & HISTÓRICO DE VENDAS)
// =========================================================================
app.get('/historico', async (req, res) => {
  try {
    const registros = await Historico.find().sort({ data: -1 }).limit(500);
    res.json(registros);
  } catch (error) {
    res.status(500).json({ message: "Erro ao buscar histórico." });
  }
});

// Registrar venda ou saída manual de estoque (com baixa automática opcional no estoque da peça)
app.post('/historico', async (req, res) => {
  try {
    const {
      tipo,
      pecaId,
      codigoPeca,
      nomePeca,
      marca,
      quantidade,
      valorUnitario,
      valorTotal,
      motivo,
      cliente,
      vendedor,
      orcamentoNumero,
      itensVenda,
      baixarEstoque
    } = req.body;

    const qtdNum = Math.max(1, Number(quantidade) || 1);

    // Se for saída/venda de uma peça específica e pedir baixa no estoque:
    if (baixarEstoque !== false && (pecaId || codigoPeca)) {
      let pecaAlvo = null;
      if (pecaId && mongoose.Types.ObjectId.isValid(pecaId)) {
        pecaAlvo = await Peca.findById(pecaId);
      }
      if (!pecaAlvo && codigoPeca) {
        pecaAlvo = await Peca.findOne({ id: String(codigoPeca) });
      }
      if (pecaAlvo) {
        pecaAlvo.estoque = Math.max(0, (Number(pecaAlvo.estoque) || 0) - qtdNum);
        await pecaAlvo.save();
      }
    }

    // Se for uma venda de orçamento com vários itens, dá baixa em cada item do estoque e cria também o registro de saída
    if (Array.isArray(itensVenda) && itensVenda.length > 0 && baixarEstoque !== false) {
      for (const item of itensVenda) {
        if (item.codigo && item.codigo !== 'AVULSO' && item.codigo !== '-') {
          const pecaItem = await Peca.findOne({ id: String(item.codigo).replace('#', '').trim() });
          if (pecaItem) {
            const qtdItem = Math.max(1, Number(item.qtd) || 1);
            pecaItem.estoque = Math.max(0, (Number(pecaItem.estoque) || 0) - qtdItem);
            await pecaItem.save();

            await Historico.create({
              tipo: 'saida_estoque',
              pecaId: String(pecaItem._id),
              codigoPeca: pecaItem.id,
              nomePeca: pecaItem.nome,
              marca: pecaItem.marca,
              quantidade: qtdItem,
              valorUnitario: Number(item.precoUnit) || pecaItem.preco || 0,
              valorTotal: Number(item.total) || ((Number(item.precoUnit) || 0) * qtdItem),
              motivo: `Saída por Venda (Orçamento Nº ${orcamentoNumero || '-'})`,
              cliente: cliente || 'Consumidor',
              vendedor: vendedor || 'Admin'
            });
          }
        }
      }
    }

    const novoRegistro = new Historico({
      tipo: tipo || 'venda',
      status: req.body.status || (tipo === 'orcamento_pendente' ? 'pendente' : 'concluido'),
      pecaId,
      codigoPeca,
      nomePeca,
      marca,
      quantidade: qtdNum,
      valorUnitario: Number(valorUnitario) || 0,
      valorTotal: Number(valorTotal) || ((Number(valorUnitario) || 0) * qtdNum),
      motivo: motivo || (tipo === 'venda' ? 'Venda realizada' : (tipo === 'orcamento_pendente' ? 'Aguardando confirmação do cliente' : 'Saída de estoque')),
      cliente: cliente || 'Consumidor',
      clienteFone: req.body.clienteFone || '',
      veiculo: req.body.veiculo || '',
      vendedor: vendedor || 'Admin',
      orcamentoNumero,
      dadosOrcamentoCabecalho: req.body.dadosOrcamentoCabecalho || {},
      itensVenda: Array.isArray(itensVenda) ? itensVenda : []
    });

    await novoRegistro.save();
    res.status(201).json(novoRegistro);
  } catch (error) {
    res.status(500).json({ message: "Erro ao registrar no histórico." });
  }
});

// Aprovar um Orçamento Pendente ("Deu certo a compra!"): transforma em Venda e dá baixa automática no estoque
app.put('/historico/:_id/aprovar', async (req, res) => {
  try {
    const reg = await Historico.findById(req.params._id);
    if (!reg) {
      return res.status(404).json({ message: "Orçamento não encontrado." });
    }

    if (reg.tipo === 'venda' && reg.status === 'aprovado') {
      return res.json(reg);
    }

    // Dá baixa automática nas peças cadastradas do estoque e cria registro de saída de cada peça
    if (Array.isArray(reg.itensVenda) && reg.itensVenda.length > 0) {
      for (const item of reg.itensVenda) {
        if (item.codigo && item.codigo !== 'AVULSO' && item.codigo !== '-' && item.tipo !== 'servico') {
          const pecaItem = await Peca.findOne({ id: String(item.codigo).replace('#', '').trim() });
          if (pecaItem) {
            const qtdItem = Math.max(1, Number(item.qtd) || 1);
            pecaItem.estoque = Math.max(0, (Number(pecaItem.estoque) || 0) - qtdItem);
            await pecaItem.save();

            await Historico.create({
              tipo: 'saida_estoque',
              status: 'concluido',
              pecaId: String(pecaItem._id),
              codigoPeca: pecaItem.id,
              nomePeca: pecaItem.nome,
              marca: pecaItem.marca,
              quantidade: qtdItem,
              valorUnitario: Number(item.precoUnit) || pecaItem.preco || 0,
              valorTotal: Number(item.total) || ((Number(item.precoUnit) || 0) * qtdItem),
              motivo: `Saída por Venda Aprovada (Orçamento Nº ${reg.orcamentoNumero || '-'})`,
              cliente: reg.cliente || 'Consumidor',
              vendedor: reg.vendedor || 'Admin',
              orcamentoNumero: reg.orcamentoNumero
            });
          }
        }
      }
    }

    reg.tipo = 'venda';
    reg.status = 'aprovado';
    reg.data = new Date();
    reg.motivo = `Venda Aprovada — Orçamento Nº ${reg.orcamentoNumero || '-'}`;
    await reg.save();

    res.json(reg);
  } catch (error) {
    res.status(500).json({ message: "Erro ao aprovar orçamento pendente." });
  }
});

app.delete('/historico/:_id', async (req, res) => {
  try {
    await Historico.findByIdAndDelete(req.params._id);
    res.json({ message: "Registro removido do histórico." });
  } catch (error) {
    res.status(500).json({ message: "Erro ao remover registro." });
  }
});

setInterval(() => {
  fetch(`${BACKEND_URL}/ping`).catch(() => {});
}, 10 * 60 * 1000);

const PORTA = process.env.PORT || 3001;
app.listen(PORTA, () => {
  console.log(`🚀 Servidor backend rodando na porta ${PORTA}`);
});
