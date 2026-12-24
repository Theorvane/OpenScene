import { isIP } from 'node:net';
import { publicGenerationAddress, publicHttpsTransport } from './reaGenerationDownload';

const transport = publicHttpsTransport('text/html, image/png, image/jpeg, image/webp');
const REDIRECT = new Set([301, 302, 303, 307, 308]);
const PUBLIC_PAGE_ERROR = 'Could not read the website. Use a publicly accessible HTTPS page.';
const METADATA = /<meta\b((?:"[^"]*"|'[^']*'|[^'">])*)>/giu;
const ATTRIBUTE = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gu;

function publicWebsiteUrl(value: string, base?: URL): URL {
  const url = URL.parse(value, base);
  if (!url || url.href.length > 2048 || url.protocol !== 'https:' || url.port || url.username || url.password ||
    !url.hostname.includes('.') || isIP(url.hostname) || /(?:^|\.)(?:localhost|local|internal|test|onion)$/iu.test(url.hostname.replace(/\.$/u, ''))) {
    throw new Error(PUBLIC_PAGE_ERROR);
  }
  url.hash = '';
  return url;
}

function readPublicResource(url: URL, formats: readonly string[], maxBytes: number, signal: AbortSignal) {
  const localSignal = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
  return (async () => {
    for (let redirects = 0; redirects <= 4; redirects += 1) {
      localSignal.throwIfAborted();
      const addresses = (await transport.resolve(url.hostname)).filter(address => isIP(address) === 4);
      localSignal.throwIfAborted();
      const address = addresses[0];
      if (!address || !addresses.every(publicGenerationAddress)) throw new Error(PUBLIC_PAGE_ERROR);
      const response = await transport.open(url, address, localSignal);
      try {
        if (response.remoteAddress !== address) throw new Error(PUBLIC_PAGE_ERROR);
        if (REDIRECT.has(response.status) && response.location) {
          url = publicWebsiteUrl(response.location, url);
          continue;
        }
        const type = response.mimeType.toLowerCase().split(';')[0]?.trim() ?? '';
        if (response.status !== 200 || !formats.includes(type) || (response.contentLength ?? 0) > maxBytes) throw new Error(PUBLIC_PAGE_ERROR);
        const parts: Uint8Array[] = [];
        let received = 0;
        for await (const chunk of response.body) {
          received += chunk.byteLength;
          if (received > maxBytes) throw new Error(PUBLIC_PAGE_ERROR);
          parts.push(chunk);
        }
        if (!received || (response.contentLength !== null && received !== response.contentLength)) throw new Error(PUBLIC_PAGE_ERROR);
        return { url, type, body: Buffer.concat(parts) };
      } finally {
        response.close();
      }
    }
    throw new Error(PUBLIC_PAGE_ERROR);
  })();
}

function cleanText(value: string, length: number): string {
  return value.replace(/<[^>]*>/gu, '').replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/giu, (entity, code: string) => {
    if (!code.startsWith('#')) return ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' } as Record<string, string>)[code.toLowerCase()] ?? entity;
    const point = code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '';
  }).replace(/\s+/gu, ' ').trim().slice(0, length);
}

export function readWebsiteMetadata(html: string, url: URL) {
  const metadata = new Map<string, string>();
  const head = html.split(/<\/head\s*>/iu, 1)[0] ?? '';
  for (const tag of head.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>/giu, '').matchAll(METADATA)) {
    const attrs = new Map([...tag[1]!.matchAll(ATTRIBUTE)].map((match) => [match[1]!.toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '']));
    const key = (attrs.get('property') ?? attrs.get('name'))?.toLowerCase();
    const value = attrs.get('content');
    if (key && value && !metadata.has(key)) metadata.set(key, value);
  }
  const title = cleanText(metadata.get('og:title') ?? head.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/iu)?.[1] ?? '', 100) || url.hostname;
  const description = cleanText(metadata.get('og:description') ?? metadata.get('description') ?? '', 140);
  const image = cleanText(metadata.get('og:image:secure_url') ?? metadata.get('og:image') ?? '', 2048);
  return { title, description, hostname: url.hostname, image };
}

type WebsiteProductionData = {
  title: string; description: string; hostname: string;
  cover?: { body: Buffer; type: string };
};

export async function readWebsiteForVideo(value: string, signal: AbortSignal): Promise<WebsiteProductionData> {
  try {
    const page = await readPublicResource(publicWebsiteUrl(value), ['text/html', 'application/xhtml+xml'], 1_500_000, signal);
    const { image, ...site } = readWebsiteMetadata(page.body.toString('utf8'), page.url);
    if (image) {
      try {
        const resource = await readPublicResource(publicWebsiteUrl(image, page.url), ['image/jpeg', 'image/png', 'image/webp'], 4_000_000, signal);
        const { body, type } = resource;
        const matches = type === 'image/png' ? body.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
          : type === 'image/jpeg' ? body.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
          : body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 12) === 'WEBP';
        if (matches) return { ...site, cover: { body, type } };
      } catch {
        signal.throwIfAborted();
      }
    }
    return site;
  } catch {
    signal.throwIfAborted();
    throw new Error(PUBLIC_PAGE_ERROR);
  }
}
