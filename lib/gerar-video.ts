import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

// Cria um vídeo vertical (9:16, 720x1280) a partir das fotos do produto: fundo desfocado,
// foto com zoom suave, nome, preço (só se existir) e chamada final. Sem música (sem direito
// autoral de terceiros). Roda no servidor com o ffmpeg que vem no pacote @ffmpeg-installer.

const W = 720;
const H = 1280;
const FPS = 25;
export const DURACAO_MIN = 10;
export const DURACAO_MAX = 60;

export type EntradaVideo = {
  imagens: string[]; // URLs das fotos do produto
  nome: string;
  preco?: string; // só entra no vídeo se confirmado pela loja
  desconto?: string; // idem
  duracao: number; // segundos
};

function caminhoFfmpeg(): string {
  const candidatos = [
    process.env.FFMPEG_PATH,
    path.join(process.cwd(), "node_modules/@ffmpeg-installer/linux-x64/ffmpeg"),
    path.join(process.cwd(), "node_modules/@ffmpeg-installer/darwin-arm64/ffmpeg"),
    path.join(process.cwd(), "node_modules/@ffmpeg-installer/darwin-x64/ffmpeg"),
  ].filter(Boolean) as string[];
  const achado = candidatos.find((c) => fs.existsSync(c));
  if (!achado) {
    throw new Error("O gerador de vídeo (ffmpeg) não está disponível neste servidor.");
  }
  try {
    fs.accessSync(achado, fs.constants.X_OK);
    return achado;
  } catch {
    // Sem permissão de execução: copia pra /tmp e libera
    const copia = path.join(os.tmpdir(), "ffmpeg-bin");
    if (!fs.existsSync(copia)) fs.copyFileSync(achado, copia);
    fs.chmodSync(copia, 0o755);
    return copia;
  }
}

function caminhoFonte(): string {
  const f = path.join(process.cwd(), "assets/fonts/DejaVuSans-Bold.ttf");
  if (!fs.existsSync(f)) throw new Error("Fonte do vídeo não encontrada no servidor.");
  return f;
}

function extensaoPorConteudo(b: Buffer): string {
  if (b[0] === 0x89 && b[1] === 0x50) return "png";
  if (b.slice(0, 4).toString() === "RIFF" && b.slice(8, 12).toString() === "WEBP") return "webp";
  return "jpg";
}

// drawtext não quebra linha sozinho
export function quebrarTexto(texto: string, max = 22, maxLinhas = 3): string {
  const palavras = texto.replace(/\s+/g, " ").trim().split(" ");
  const linhas: string[] = [];
  let atual = "";
  for (const p of palavras) {
    if ((atual + " " + p).trim().length > max && atual) {
      linhas.push(atual);
      atual = p;
    } else {
      atual = (atual + " " + p).trim();
    }
  }
  if (atual) linhas.push(atual);
  if (linhas.length > maxLinhas) {
    const cortado = linhas.slice(0, maxLinhas);
    cortado[maxLinhas - 1] = cortado[maxLinhas - 1].slice(0, Math.max(max - 1, 1)).trimEnd() + "…";
    return cortado.join("\n");
  }
  return linhas.join("\n");
}

async function baixarImagens(urls: string[], dir: string): Promise<string[]> {
  const arquivos: string[] = [];
  for (const url of urls.slice(0, 5)) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0 Safari/537.36" },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1000) continue;
      const arq = path.join(dir, `img${arquivos.length}.${extensaoPorConteudo(buf)}`);
      fs.writeFileSync(arq, buf);
      arquivos.push(arq);
    } catch {
      // ignora foto que não baixou
    }
  }
  return arquivos;
}

function texto(dir: string, nome: string, conteudo: string): string {
  const arq = path.join(dir, nome);
  fs.writeFileSync(arq, conteudo, "utf8");
  return arq;
}

export function montarArgs(opts: {
  imagens: string[];
  dir: string;
  fonte: string;
  nome: string;
  preco?: string;
  desconto?: string;
  duracao: number;
  saida: string;
}): string[] {
  const { imagens, dir, fonte, duracao } = opts;
  const n = Math.max(1, Math.min(imagens.length, Math.floor(duracao / 2.5)));
  const usadas = imagens.slice(0, n);
  const durCena = duracao / n;
  const frames = Math.round(durCena * FPS);
  const ctaDur = Math.min(4, Math.max(3, duracao * 0.2));
  const tituloFim = Math.min(5, duracao * 0.4);
  const precoIni = 1.5;
  const precoFim = duracao - ctaDur;

  const args: string[] = ["-y", "-hide_banner", "-loglevel", "error"];
  usadas.forEach((img) => args.push("-i", img));
  args.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100");

  const partes: string[] = [];
  usadas.forEach((_, i) => {
    partes.push(
      `[${i}:v]split=2[bs${i}][fs${i}]`,
      `[bs${i}]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},gblur=sigma=30[bg${i}]`,
      `[fs${i}]scale=660:620:force_original_aspect_ratio=decrease[fg${i}]`,
      `[bg${i}][fg${i}]overlay=(W-w)/2:560-h/2,scale=${W * 2}:${H * 2},` +
        `zoompan=z='min(zoom+0.0010,1.10)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${FPS},` +
        `setsar=1,format=yuv420p,fade=t=in:st=0:d=0.3,fade=t=out:st=${(durCena - 0.3).toFixed(2)}:d=0.3[v${i}]`
    );
  });
  partes.push(`${usadas.map((_, i) => `[v${i}]`).join("")}concat=n=${n}:v=1:a=0[base]`);

  const f = `fontfile='${fonte}'`;
  const fade = (ini: number | string, fim: number | string) =>
    `alpha='if(lt(t,${ini}+0.4),(t-${ini})/0.4,if(gt(t,${fim}-0.4),(${fim}-t)/0.4,1))':enable='between(t,${ini},${fim})'`;

  const tituloArq = texto(dir, "titulo.txt", quebrarTexto(opts.nome));
  const textos: string[] = [
    `drawtext=${f}:textfile='${tituloArq}':expansion=none:fontsize=42:fontcolor=white:borderw=3:bordercolor=black@0.85:line_spacing=10:x=(w-text_w)/2:y=70:${fade(0.2, tituloFim.toFixed(2))}`,
  ];

  if (opts.preco) {
    const rotuloArq = texto(dir, "rotulo.txt", "PREÇO INFORMADO");
    const precoArq = texto(dir, "preco.txt", opts.preco);
    textos.push(
      `drawtext=${f}:textfile='${rotuloArq}':expansion=none:fontsize=26:fontcolor=white:borderw=2:bordercolor=black@0.8:x=(w-text_w)/2:y=h-380:${fade(precoIni, precoFim.toFixed(2))}`,
      `drawtext=${f}:textfile='${precoArq}':expansion=none:fontsize=70:fontcolor=white:box=1:boxcolor=0xD62839@0.92:boxborderw=22:x=(w-text_w)/2:y=h-330:${fade(precoIni, precoFim.toFixed(2))}`
    );
    if (opts.desconto) {
      const descArq = texto(dir, "desconto.txt", opts.desconto);
      textos.push(
        `drawtext=${f}:textfile='${descArq}':expansion=none:fontsize=36:fontcolor=0x1B7F3A:box=1:boxcolor=white@0.95:boxborderw=12:x=(w-text_w)/2:y=h-200:${fade(precoIni, precoFim.toFixed(2))}`
      );
    }
  }

  const ctaArq = texto(dir, "cta.txt", "TOQUE NO LINK\nE CONFIRA OS DETALHES");
  const ctaIni = duracao - ctaDur;
  textos.push(
    `drawtext=${f}:textfile='${ctaArq}':expansion=none:fontsize=44:fontcolor=white:box=1:boxcolor=0x0B6E4F@0.92:boxborderw=22:line_spacing=10:x=(w-text_w)/2:y=h-380:${fade(ctaIni.toFixed(2), duracao)}`
  );

  const rodapeArq = texto(dir, "rodape.txt", "Preços e disponibilidade podem mudar");
  textos.push(
    `drawtext=${f}:textfile='${rodapeArq}':expansion=none:fontsize=24:fontcolor=white@0.9:borderw=2:bordercolor=black@0.8:x=(w-text_w)/2:y=h-70`
  );

  partes.push(`[base]${textos.join(",")}[out]`);

  args.push(
    "-filter_complex", partes.join(";"),
    "-map", "[out]", "-map", `${n}:a`,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", "-r", String(FPS),
    "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart",
    "-t", String(duracao),
    opts.saida
  );
  return args;
}

function rodar(bin: string, args: string[], limiteMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args);
    let erro = "";
    p.stderr.on("data", (d) => (erro = (erro + d.toString()).slice(-1500)));
    const timer = setTimeout(() => {
      p.kill("SIGKILL");
      reject(new Error("A geração do vídeo demorou demais. Tente com menos tempo de duração."));
    }, limiteMs);
    p.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    p.on("close", (codigo) => {
      clearTimeout(timer);
      codigo === 0 ? resolve() : reject(new Error(`ffmpeg falhou: ${erro.trim().split("\n").slice(-3).join(" | ")}`));
    });
  });
}

// Devolve o caminho do MP4 pronto. Quem chamar deve apagar a pasta (dir) depois.
export async function gerarVideoDoProduto(e: EntradaVideo): Promise<{ arquivo: string; dir: string }> {
  const duracao = Math.min(DURACAO_MAX, Math.max(DURACAO_MIN, Math.round(e.duracao || 15)));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "video-"));
  try {
    const imagens = await baixarImagens(e.imagens, dir);
    if (imagens.length === 0) throw new Error("Não consegui baixar nenhuma foto do produto.");

    const saida = path.join(dir, "saida.mp4");
    const args = montarArgs({
      imagens,
      dir,
      fonte: caminhoFonte(),
      nome: e.nome,
      preco: e.preco,
      desconto: e.desconto,
      duracao,
      saida,
    });
    await rodar(caminhoFfmpeg(), args, 50000);
    return { arquivo: saida, dir };
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}
